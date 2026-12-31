import assert from 'node:assert/strict';
import test from 'node:test';
import { Matchmaker, type PeerTransport } from '../server/matchmaker.ts';

class MockTransport implements PeerTransport {
  events: Array<{ event: string; payload: unknown }> = [];
  disconnected = false;

  emit(event: string, payload?: unknown): void {
    this.events.push({ event, payload });
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

test('video matchmaking enforces ageConfirmed and NSFWJS safetyVerified', () => {
  const mm = new Matchmaker(false);
  const t = new MockTransport();
  const peer = mm.registerPeer(t, 'hash_1');

  mm.joinQueue(peer.id, {
    mode: 'video',
    interests: [],
    country: 'US',
    targetCountry: 'ALL',
    safetyVerified: false,
    ageConfirmed: true,
  });

  assert.equal(mm.getQueueSize(), 0);
  assert.equal((t.events.at(-1)?.payload as { code: string }).code, 'SAFETY_REQUIRED');
  mm.destroy();
});

test('country filter and shared-interest matching pair compatible peers', () => {
  const mm = new Matchmaker(false);
  const tUs = new MockTransport();
  const tJp = new MockTransport();
  const tDe = new MockTransport();

  const us = mm.registerPeer(tUs, 'hash_us');
  const jp = mm.registerPeer(tJp, 'hash_jp');
  const de = mm.registerPeer(tDe, 'hash_de');

  mm.joinQueue(us.id, {
    mode: 'video',
    interests: ['anime'],
    country: 'US',
    targetCountry: 'JP',
    safetyVerified: true,
    ageConfirmed: true,
  });
  mm.joinQueue(de.id, {
    mode: 'video',
    interests: ['anime'],
    country: 'DE',
    targetCountry: 'ALL',
    safetyVerified: true,
    ageConfirmed: true,
  });

  // US wants JP only, so DE shouldn't match US
  assert.equal(mm.getQueueSize(), 2);

  mm.joinQueue(jp.id, {
    mode: 'video',
    interests: ['anime'],
    country: 'JP',
    targetCountry: 'ALL',
    safetyVerified: true,
    ageConfirmed: true,
  });

  const matchedUs = tUs.events.find((e) => e.event === 'matched');
  const matchedJp = tJp.events.find((e) => e.event === 'matched');
  assert.ok(matchedUs);
  assert.ok(matchedJp);
  assert.deepEqual((matchedUs.payload as { sharedInterests: string[] }).sharedInterests, ['anime']);

  mm.updateSafetyStatus(us.id, false);
  assert.equal(tUs.events.at(-1)?.event, 'safety_blocked');
  assert.equal(tJp.events.at(-1)?.event, 'partner_ended');
  mm.destroy();
});

test('3 reports on hashed IP trigger temporary suspension', () => {
  const mm = new Matchmaker(false);
  const badHash = 'bad_ip_hash_123';

  for (let i = 0; i < 3; i++) {
    const tr = new MockTransport();
    const tb = new MockTransport();
    const r = mm.registerPeer(tr, `rep_${i}`);
    const b = mm.registerPeer(tb, badHash);

    mm.joinQueue(r.id, {
      mode: 'text',
      interests: [],
      country: 'US',
      targetCountry: 'ALL',
      safetyVerified: true,
      ageConfirmed: true,
    });
    mm.joinQueue(b.id, {
      mode: 'text',
      interests: [],
      country: 'US',
      targetCountry: 'ALL',
      safetyVerified: true,
      ageConfirmed: true,
    });
    mm.reportPartner(r.id, 'nsfw', 'test');
  }

  assert.equal(mm.isIpHashBanned(badHash), true);
  mm.destroy();
});
