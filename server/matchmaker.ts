import { randomUUID } from 'node:crypto';
import {
  containsProhibitedContent,
  normalizeCountry,
  normalizeInterests,
  sanitizeText,
} from './security.ts';

export type ChatMode = 'video' | 'text';

export interface PeerTransport {
  emit(event: string, payload?: unknown): void;
  disconnect(close?: boolean): void;
}

export interface PeerSession {
  id: string;
  ipHash: string;
  transport: PeerTransport;
  mode: ChatMode | null;
  country: string;
  targetCountry: string;
  interests: string[];
  safetyVerified: boolean;
  ageConfirmed: boolean;
  partnerId: string | null;
  queuedAt: number | null;
  lastPartnerId: string | null;
}

export interface ReportRecord {
  id: string;
  reporterId: string;
  reportedId: string;
  reportedIpHash: string;
  reason: string;
  details: string;
  createdAt: number;
}

const INTEREST_FALLBACK_MS = 4000;
const REPORT_BAN_THRESHOLD = 3;
const BAN_DURATION_MS = 15 * 60 * 1000;

export class Matchmaker {
  private readonly peers = new Map<string, PeerSession>();
  private readonly queue = new Set<string>();
  private readonly ipHashReports = new Map<string, number[]>();
  private readonly bannedIpHashes = new Map<string, number>();
  private readonly reports: ReportRecord[] = [];
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;

  constructor(enableFallbackTimer = true) {
    if (enableFallbackTimer) {
      this.fallbackTimer = setInterval(() => this.matchFallbackPeers(), 1000);
      this.fallbackTimer.unref?.();
    }
  }

  destroy(): void {
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  registerPeer(transport: PeerTransport, ipHash: string): PeerSession {
    const session: PeerSession = {
      id: randomUUID(),
      ipHash,
      transport,
      mode: null,
      country: 'US',
      targetCountry: 'ALL',
      interests: [],
      safetyVerified: false,
      ageConfirmed: false,
      partnerId: null,
      queuedAt: null,
      lastPartnerId: null,
    };
    this.peers.set(session.id, session);
    transport.emit('welcome', { id: session.id, online: this.peers.size });
    this.broadcastOnlineCount();
    return session;
  }

  removePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.unpair(peer, 'partner_disconnected');
    this.queue.delete(peerId);
    this.peers.delete(peerId);
    this.broadcastOnlineCount();
  }

  isIpHashBanned(ipHash: string, now = Date.now()): boolean {
    const until = this.bannedIpHashes.get(ipHash);
    if (!until) return false;
    if (now >= until) {
      this.bannedIpHashes.delete(ipHash);
      return false;
    }
    return true;
  }

  getOnlineCount(): number {
    return this.peers.size;
  }

  getQueueSize(): number {
    return this.queue.size;
  }

  getReports(): readonly ReportRecord[] {
    return this.reports;
  }

  joinQueue(
    peerId: string,
    payload: {
      mode: ChatMode;
      interests: string[];
      country: string;
      targetCountry: string;
      safetyVerified: boolean;
      ageConfirmed: boolean;
    }
  ): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;

    if (this.isIpHashBanned(peer.ipHash)) {
      peer.transport.emit('onegle_error', {
        code: 'TEMP_BANNED',
        message: 'Your session is temporarily suspended due to safety reports.',
      });
      peer.transport.disconnect(true);
      return;
    }

    if (!payload.ageConfirmed) {
      peer.transport.emit('onegle_error', {
        code: 'AGE_REQUIRED',
        message: 'You must confirm you are 18+ and accept the Terms of Service.',
      });
      return;
    }

    if (payload.mode === 'video' && !payload.safetyVerified) {
      peer.transport.emit('onegle_error', {
        code: 'SAFETY_REQUIRED',
        message: 'On-device NSFWJS safety check must pass before entering video matchmaking.',
      });
      return;
    }

    this.unpair(peer, 'partner_left');
    peer.mode = payload.mode;
    peer.country = normalizeCountry(payload.country, 'US');
    peer.targetCountry = normalizeCountry(payload.targetCountry, 'ALL');
    peer.interests = normalizeInterests(payload.interests);
    peer.safetyVerified = payload.safetyVerified;
    peer.ageConfirmed = payload.ageConfirmed;
    this.enqueueAndMatch(peer);
  }

  updateSafetyStatus(peerId: string, safe: boolean): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.safetyVerified = safe;

    if (!safe && peer.mode === 'video') {
      this.queue.delete(peer.id);
      peer.queuedAt = null;
      this.unpair(peer, 'partner_safety_violation');
      peer.transport.emit('safety_blocked', {
        message: '18+ visual content detected by NSFWJS. Video feed blurred & paused.',
      });
    }
  }

  relaySignal(peerId: string, data: unknown): void {
    const peer = this.peers.get(peerId);
    if (!peer?.partnerId) return;
    const partner = this.peers.get(peer.partnerId);
    partner?.transport.emit('signal', data);
  }

  relayChat(peerId: string, rawText: string): void {
    const peer = this.peers.get(peerId);
    if (!peer?.partnerId) return;
    const partner = this.peers.get(peer.partnerId);
    if (!partner) return;

    const sanitized = sanitizeText(rawText);
    if (!sanitized) return;
    if (containsProhibitedContent(sanitized)) {
      peer.transport.emit('onegle_error', {
        code: 'PROHIBITED_CONTENT',
        message: 'Message blocked by safety filter.',
      });
      return;
    }

    partner.transport.emit('chat', { text: sanitized, timestamp: Date.now() });
  }

  relayTyping(peerId: string, isTyping: boolean): void {
    const peer = this.peers.get(peerId);
    if (!peer?.partnerId) return;
    const partner = this.peers.get(peer.partnerId);
    partner?.transport.emit('typing', { isTyping });
  }

  nextMatch(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer || !peer.mode || !peer.ageConfirmed) return;
    if (peer.mode === 'video' && !peer.safetyVerified) {
      peer.transport.emit('onegle_error', {
        code: 'SAFETY_REQUIRED',
        message: 'NSFWJS safety check must pass before matching.',
      });
      return;
    }
    this.unpair(peer, 'partner_skipped');
    this.enqueueAndMatch(peer);
  }

  leaveChat(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.queue.delete(peer.id);
    peer.queuedAt = null;
    this.unpair(peer, 'partner_left');
    peer.transport.emit('idle');
  }

  reportPartner(peerId: string, reason: string, details = ''): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    const reportedId = peer.partnerId ?? peer.lastPartnerId;
    if (!reportedId) return;

    const reported = this.peers.get(reportedId);
    const reportedIpHash = reported?.ipHash ?? 'unknown';

    this.reports.push({
      id: randomUUID(),
      reporterId: peer.id,
      reportedId,
      reportedIpHash,
      reason,
      details: sanitizeText(details, 300),
      createdAt: Date.now(),
    });

    if (reportedIpHash !== 'unknown') {
      const now = Date.now();
      const cutoff = now - BAN_DURATION_MS;
      const recent = (this.ipHashReports.get(reportedIpHash) ?? []).filter((t) => t > cutoff);
      recent.push(now);
      this.ipHashReports.set(reportedIpHash, recent);
      if (recent.length >= REPORT_BAN_THRESHOLD) {
        this.bannedIpHashes.set(reportedIpHash, now + BAN_DURATION_MS);
        if (reported) {
          reported.transport.emit('onegle_error', {
            code: 'TEMP_BANNED',
            message: 'Your session has been suspended due to multiple safety reports.',
          });
          reported.transport.disconnect(true);
        }
      }
    }

    this.unpair(peer, 'partner_reported');
    peer.transport.emit('report_ack', {
      message: 'Report submitted and stranger disconnected.',
    });
  }

  matchFallbackPeers(now = Date.now()): void {
    for (const peerId of Array.from(this.queue)) {
      const peer = this.peers.get(peerId);
      if (!peer || !peer.queuedAt) {
        this.queue.delete(peerId);
        continue;
      }
      if (now - peer.queuedAt >= INTEREST_FALLBACK_MS) {
        this.tryMatch(peer, true, now);
      }
    }
  }

  private enqueueAndMatch(peer: PeerSession): void {
    peer.queuedAt = Date.now();
    this.queue.add(peer.id);
    peer.transport.emit('searching', { mode: peer.mode, interests: peer.interests });
    this.tryMatch(peer, peer.interests.length === 0, peer.queuedAt);
  }

  private isCountryCompatible(a: PeerSession, b: PeerSession): boolean {
    const aWantsB = a.targetCountry === 'ALL' || a.targetCountry === b.country;
    const bWantsA = b.targetCountry === 'ALL' || b.targetCountry === a.country;
    return aWantsB && bWantsA;
  }

  private tryMatch(peer: PeerSession, allowFallback: boolean, now = Date.now()): boolean {
    if (!this.queue.has(peer.id) || peer.partnerId) return false;

    let bestCandidate: PeerSession | null = null;
    let bestShared: string[] = [];

    for (const candidateId of this.queue) {
      if (candidateId === peer.id) continue;
      const candidate = this.peers.get(candidateId);
      if (!candidate || candidate.partnerId || candidate.mode !== peer.mode) continue;
      if (candidate.mode === 'video' && !candidate.safetyVerified) continue;
      if (!this.isCountryCompatible(peer, candidate)) continue;

      const shared = peer.interests.filter((tag) => candidate.interests.includes(tag));
      if (shared.length > bestShared.length) {
        bestCandidate = candidate;
        bestShared = shared;
      } else if (!bestCandidate && allowFallback) {
        const candidateWaited =
          candidate.interests.length === 0 ||
          (candidate.queuedAt !== null && now - candidate.queuedAt >= INTEREST_FALLBACK_MS);
        if (candidateWaited) {
          bestCandidate = candidate;
        }
      }
    }

    if (!bestCandidate) return false;

    this.queue.delete(peer.id);
    this.queue.delete(bestCandidate.id);
    peer.queuedAt = null;
    bestCandidate.queuedAt = null;

    peer.partnerId = bestCandidate.id;
    bestCandidate.partnerId = peer.id;
    peer.lastPartnerId = bestCandidate.id;
    bestCandidate.lastPartnerId = peer.id;

    peer.transport.emit('matched', {
      initiator: true,
      mode: peer.mode,
      sharedInterests: bestShared,
      partnerCountry: bestCandidate.country,
    });
    bestCandidate.transport.emit('matched', {
      initiator: false,
      mode: bestCandidate.mode,
      sharedInterests: bestShared,
      partnerCountry: peer.country,
    });
    return true;
  }

  private unpair(peer: PeerSession, reason: string): void {
    if (!peer.partnerId) return;
    const partner = this.peers.get(peer.partnerId);
    peer.partnerId = null;
    if (partner) {
      partner.partnerId = null;
      partner.transport.emit('partner_ended', { reason });
    }
  }

  private broadcastOnlineCount(): void {
    const count = this.peers.size;
    for (const peer of this.peers.values()) {
      peer.transport.emit('online', { count });
    }
  }
}
