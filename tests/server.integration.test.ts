import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createOnegleServer } from '../server/index.ts';
import { startKeepAlive } from '../server/keepalive.ts';

test('Express + Socket.io serves static pages, security headers, config, and matches 2 peers', async () => {
  const onegle = createOnegleServer();
  await new Promise<void>((resolve) => onegle.server.listen(0, '127.0.0.1', resolve));
  const { port } = onegle.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Landing page, legal pages, SEO, keep-alive, and vendor assets
    const [homeRes, termsRes, robotsRes, sitemapRes, pingRes, healthzRes, configRes] =
      await Promise.all([
        fetch(`${baseUrl}/`),
        fetch(`${baseUrl}/terms.html`),
        fetch(`${baseUrl}/robots.txt`),
        fetch(`${baseUrl}/sitemap.xml`),
        fetch(`${baseUrl}/ping`),
        fetch(`${baseUrl}/healthz`),
        fetch(`${baseUrl}/api/config`),
      ]);

    assert.equal(homeRes.status, 200);
    assert.ok(homeRes.headers.get('content-security-policy'));
    assert.equal(homeRes.headers.get('x-powered-by'), null);
    assert.equal(termsRes.status, 200);
    assert.equal(robotsRes.status, 200);
    assert.equal(sitemapRes.status, 200);
    assert.equal(pingRes.status, 200);
    assert.equal(await pingRes.text(), 'pong');
    assert.equal(healthzRes.status, 200);

    const ka = startKeepAlive({ targetUrl: `${baseUrl}/ping`, enabled: false });
    assert.equal(await ka.pingOnce(), true);
    assert.equal(ka.getStats().lastStatus, 200);
    ka.stop();

    const cfg = (await configRes.json()) as { iceServers: Array<{ urls: string }> };
    assert.ok(cfg.iceServers.some((s) => String(s.urls).includes('stun.l.google.com')));
    assert.ok(cfg.iceServers.some((s) => String(s.urls).includes('openrelay.metered.ca')));

    // 2. Socket.io matchmaking & chat between 2 clients
    const c1 = ioClient(baseUrl, { transports: ['websocket'] });
    const c2 = ioClient(baseUrl, { transports: ['websocket'] });

    await Promise.all([
      new Promise<void>((r) => c1.once('connect', r)),
      new Promise<void>((r) => c2.once('connect', r)),
    ]);

    const m1 = new Promise<{ sharedInterests: string[] }>((r) => c1.once('matched', r));
    const m2 = new Promise<{ sharedInterests: string[] }>((r) => c2.once('matched', r));

    c1.emit('join', {
      mode: 'video',
      interests: ['coding'],
      country: 'US',
      targetCountry: 'ALL',
      safetyVerified: true,
      ageConfirmed: true,
    });
    c2.emit('join', {
      mode: 'video',
      interests: ['coding'],
      country: 'JP',
      targetCountry: 'US',
      safetyVerified: true,
      ageConfirmed: true,
    });

    const [match1, match2] = await Promise.all([m1, m2]);
    assert.deepEqual(match1.sharedInterests, ['coding']);
    assert.deepEqual(match2.sharedInterests, ['coding']);

    const chatReceived = new Promise<{ text: string }>((r) => c2.once('chat', r));
    c1.emit('chat', { text: 'Hello from Socket.io!' });
    const msg = await chatReceived;
    assert.equal(msg.text, 'Hello from Socket.io!');

    c1.disconnect();
    c2.disconnect();
  } finally {
    await onegle.close();
  }
});
