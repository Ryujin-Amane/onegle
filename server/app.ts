import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import path from 'node:path';
import type { Matchmaker } from './matchmaker.ts';
import { COUNTRIES } from './security.ts';

export function createApp(matchmaker: Matchmaker): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Enforce HTTPS on Render / production behind reverse proxy
  app.use((req, res, next) => {
    if (
      process.env.NODE_ENV === 'production' &&
      req.headers['x-forwarded-proto'] === 'http'
    ) {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            "'unsafe-eval'",
            "'wasm-unsafe-eval'",
            'https://www.google.com',
            'https://www.gstatic.com',
          ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          frameSrc: ["'self'", 'https://www.google.com'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https://www.google.com'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
    })
  );

  app.use(express.json({ limit: '16kb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  const pageLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  app.use('/api', apiLimiter);
  app.use(pageLimiter);

  app.get('/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send('pong');
  });

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true, uptime: Math.floor(process.uptime()) });
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      online: matchmaker.getOnlineCount(),
      queue: matchmaker.getQueueSize(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.get('/api/config', (_req, res) => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      // Free OpenRelay TURN fallback (metered.ca)
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443?transport=tcp',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ];

    if (process.env.TURN_URL) {
      iceServers.push({
        urls: process.env.TURN_URL,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      });
    }

    res.json({
      iceServers,
      recaptchaSiteKey: process.env.RECAPTCHA_SITE_KEY || null,
      countries: COUNTRIES,
      nsfwThresholds: {
        Porn: 0.45,
        Hentai: 0.45,
        Sexy: 0.65,
      },
      scanIntervalMs: 2000,
    });
  });

  // Serve browser-ready vendor libraries locally from node_modules
  const nm = path.resolve(process.cwd(), 'node_modules');
  app.use('/vendor/three', express.static(path.join(nm, 'three', 'build')));
  app.use('/vendor/gsap', express.static(path.join(nm, 'gsap', 'dist')));
  app.use('/vendor/tfjs', express.static(path.join(nm, '@tensorflow', 'tfjs', 'dist')));
  app.use('/vendor/nsfwjs', express.static(path.join(nm, 'nsfwjs', 'dist', 'browser')));

  // Serve static frontend files
  const publicDir = path.resolve(process.cwd(), 'public');
  app.use(express.static(publicDir, { index: 'index.html' }));

  app.get(/^(?!\/api|\/socket\.io|\/vendor).*/, (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}
