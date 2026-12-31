import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

export const MAX_CHAT_LENGTH = 500;
export const MAX_INTERESTS = 8;
export const MAX_INTEREST_LENGTH = 24;
export const MAX_SOCKET_PAYLOAD_BYTES = 16 * 1024;

const EPHEMERAL_SALT = randomBytes(16).toString('hex');
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const PROHIBITED_PATTERNS: RegExp[] = [
  /\b(csam|cp\s+link|child\s*porn|underage\s*nude)\b/i,
  /\b(kill\s+yourself|kys)\b/i,
];

export const COUNTRIES = [
  { code: 'ALL', name: 'Global (Any)', flag: '🌍' },
  { code: 'US', name: 'United States', flag: '🇺🇸' },
  { code: 'BR', name: 'Brazil', flag: '🇧🇷' },
  { code: 'JP', name: 'Japan', flag: '🇯🇵' },
  { code: 'DE', name: 'Germany', flag: '🇩🇪' },
  { code: 'IN', name: 'India', flag: '🇮🇳' },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧' },
  { code: 'CA', name: 'Canada', flag: '🇨🇦' },
  { code: 'FR', name: 'France', flag: '🇫🇷' },
  { code: 'KR', name: 'South Korea', flag: '🇰🇷' },
  { code: 'AU', name: 'Australia', flag: '🇦🇺' },
  { code: 'ES', name: 'Spain', flag: '🇪🇸' },
  { code: 'MX', name: 'Mexico', flag: '🇲🇽' },
] as const;

const VALID_COUNTRY_CODES = new Set<string>(COUNTRIES.map((c) => c.code));

export function hashIp(ip: string): string {
  const salt = process.env.IP_HASH_SALT || EPHEMERAL_SALT;
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24);
}

export function sanitizeText(input: string, maxLength = MAX_CHAT_LENGTH): string {
  return input
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLength);
}

export function normalizeCountry(code: string | undefined, fallback = 'ALL'): string {
  const upper = (code ?? fallback).toUpperCase().trim();
  return VALID_COUNTRY_CODES.has(upper) ? upper : fallback;
}

export function normalizeInterests(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const cleaned = raw
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .slice(0, MAX_INTEREST_LENGTH);
    if (cleaned.length >= 2 && !seen.has(cleaned) && !containsProhibitedContent(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
      if (result.length >= MAX_INTERESTS) break;
    }
  }
  return result;
}

export function containsProhibitedContent(text: string): boolean {
  return PROHIBITED_PATTERNS.some((pattern) => pattern.test(text));
}

export const joinSchema = z.object({
  mode: z.enum(['video', 'text']).default('video'),
  interests: z.array(z.string().max(40)).max(MAX_INTERESTS).default([]),
  country: z.string().max(5).default('US'),
  targetCountry: z.string().max(5).default('ALL'),
  safetyVerified: z.boolean(),
  ageConfirmed: z.boolean(),
  captchaToken: z.string().max(4096).optional(),
});

export const safetyStatusSchema = z.object({
  safe: z.boolean(),
  reason: z.string().max(120).optional(),
});

export const signalSchema = z
  .object({
    type: z.enum(['offer', 'answer', 'pranswer', 'rollback']).optional(),
    sdp: z.string().max(12000).optional(),
    candidate: z
      .object({
        candidate: z.string().max(1024),
        sdpMid: z.string().max(64).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(32).nullable().optional(),
        usernameFragment: z.string().max(128).nullable().optional(),
      })
      .nullable()
      .optional(),
  })
  .refine((val) => val.sdp !== undefined || val.candidate !== undefined, {
    message: 'Signal must contain sdp or candidate',
  });

export const chatSchema = z.object({
  text: z.string().min(1).max(MAX_CHAT_LENGTH),
});

export const typingSchema = z.object({
  isTyping: z.boolean(),
});

export const reportSchema = z.object({
  reason: z.enum(['nsfw', 'harassment', 'underage', 'spam', 'other']),
  details: z.string().max(300).optional(),
});

export async function verifyRecaptchaV3(
  token: string | undefined,
  remoteIp: string
): Promise<{ ok: boolean; score?: number }> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    return { ok: true };
  }
  if (!token) {
    return { ok: false };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      remoteip: remoteIp,
    });
    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as { success?: boolean; score?: number };
    const score = typeof data.score === 'number' ? data.score : 0;
    return { ok: Boolean(data.success) && score >= 0.4, score };
  } catch {
    return { ok: false };
  }
}

export function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
  const allowedEnv = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  if (!origin) {
    return process.env.REQUIRE_ORIGIN !== 'true';
  }
  if (allowedEnv.includes(origin)) {
    return true;
  }

  try {
    const parsed = new URL(origin);
    if (host && parsed.host === host) return true;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
  } catch {
    return false;
  }

  return false;
}

export class SlidingWindowLimiter {
  private readonly timestamps = new Map<string, number[]>();
  private readonly maxEvents: number;
  private readonly windowMs: number;

  constructor(maxEvents: number, windowMs: number) {
    this.maxEvents = maxEvents;
    this.windowMs = windowMs;
  }

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const list = (this.timestamps.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length >= this.maxEvents) {
      this.timestamps.set(key, list);
      return false;
    }
    list.push(now);
    this.timestamps.set(key, list);
    return true;
  }

  clear(key: string): void {
    this.timestamps.delete(key);
  }
}
