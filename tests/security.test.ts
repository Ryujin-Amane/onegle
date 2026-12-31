import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chatSchema,
  containsProhibitedContent,
  hashIp,
  isAllowedOrigin,
  joinSchema,
  normalizeCountry,
  normalizeInterests,
  sanitizeText,
  signalSchema,
  SlidingWindowLimiter,
} from '../server/security.ts';

test('hashIp produces deterministic one-way hashes without exposing raw IP', () => {
  const h1 = hashIp('203.0.113.42');
  const h2 = hashIp('203.0.113.42');
  const h3 = hashIp('203.0.113.43');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.includes('203.0.113'), false);
});

test('sanitizeText and normalizeInterests clean inputs safely', () => {
  assert.equal(sanitizeText('  hi\u0000<script>  ', 50), 'hi<script>');
  assert.deepEqual(normalizeInterests(['Coding!', 'MUSIC', 'coding', 'a']), ['coding', 'music']);
  assert.equal(normalizeCountry('jp'), 'JP');
  assert.equal(normalizeCountry('invalid'), 'ALL');
  assert.equal(containsProhibitedContent('CSAM link'), true);
});

test('Zod schemas validate join, chat, and WebRTC signals', () => {
  assert.equal(
    joinSchema.safeParse({
      mode: 'video',
      interests: ['music'],
      country: 'US',
      targetCountry: 'ALL',
      safetyVerified: true,
      ageConfirmed: true,
    }).success,
    true
  );
  assert.equal(chatSchema.safeParse({ text: 'a'.repeat(501) }).success, false);
  assert.equal(signalSchema.safeParse({}).success, false);
});

test('isAllowedOrigin and SlidingWindowLimiter enforce security boundaries', () => {
  assert.equal(isAllowedOrigin('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isAllowedOrigin('https://evil.example', 'onegle.onrender.com'), false);

  const limiter = new SlidingWindowLimiter(2, 1000);
  assert.equal(limiter.allow('p1', 100), true);
  assert.equal(limiter.allow('p1', 200), true);
  assert.equal(limiter.allow('p1', 300), false);
});
