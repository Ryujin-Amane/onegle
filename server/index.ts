import http from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createApp } from './app.ts';
import { startKeepAlive } from './keepalive.ts';
import { Matchmaker } from './matchmaker.ts';
import {
  chatSchema,
  hashIp,
  isAllowedOrigin,
  joinSchema,
  MAX_SOCKET_PAYLOAD_BYTES,
  reportSchema,
  safetyStatusSchema,
  signalSchema,
  SlidingWindowLimiter,
  typingSchema,
  verifyRecaptchaV3,
} from './security.ts';

const MAX_CONNECTIONS_PER_IP = 6;

export interface OnegleServer {
  server: http.Server;
  io: SocketIOServer;
  matchmaker: Matchmaker;
  close: () => Promise<void>;
}

function getClientIp(headers: http.IncomingHttpHeaders, fallback?: string): string {
  const forwarded = headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return fallback ?? 'unknown';
}

export function createOnegleServer(): OnegleServer {
  const matchmaker = new Matchmaker(true);
  const app = createApp(matchmaker);
  const server = http.createServer(app);

  const io = new SocketIOServer(server, {
    maxHttpBufferSize: MAX_SOCKET_PAYLOAD_BYTES,
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin, undefined)) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed'));
        }
      },
      credentials: false,
    },
  });

  const ipHashConnCounts = new Map<string, number>();
  const eventLimiter = new SlidingWindowLimiter(45, 5000);

  io.use((socket, next) => {
    const origin = socket.handshake.headers.origin;
    const host = socket.handshake.headers.host;
    if (!isAllowedOrigin(origin, host)) {
      return next(new Error('Forbidden origin'));
    }

    const rawIp = getClientIp(socket.handshake.headers, socket.handshake.address);
    const ipHash = hashIp(rawIp);

    if (matchmaker.isIpHashBanned(ipHash)) {
      return next(new Error('Temporarily suspended'));
    }

    const count = ipHashConnCounts.get(ipHash) ?? 0;
    if (count >= MAX_CONNECTIONS_PER_IP) {
      return next(new Error('Too many connections'));
    }

    socket.data.rawIp = rawIp;
    socket.data.ipHash = ipHash;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const ipHash = String(socket.data.ipHash ?? 'unknown');
    const rawIp = String(socket.data.rawIp ?? 'unknown');
    ipHashConnCounts.set(ipHash, (ipHashConnCounts.get(ipHash) ?? 0) + 1);

    const session = matchmaker.registerPeer(
      {
        emit: (event, payload) => socket.emit(event, payload),
        disconnect: (close) => socket.disconnect(close),
      },
      ipHash
    );

    const guard = () => {
      if (!eventLimiter.allow(session.id)) {
        socket.emit('onegle_error', {
          code: 'RATE_LIMITED',
          message: 'Too many events. Please slow down.',
        });
        return false;
      }
      return true;
    };

    socket.on('join', async (rawPayload) => {
      if (!guard()) return;
      const parsed = joinSchema.safeParse(rawPayload);
      if (!parsed.success) {
        socket.emit('onegle_error', { code: 'INVALID_PAYLOAD', message: 'Invalid join request.' });
        return;
      }

      const captcha = await verifyRecaptchaV3(parsed.data.captchaToken, rawIp);
      if (!captcha.ok) {
        socket.emit('onegle_error', {
          code: 'CAPTCHA_FAILED',
          message: 'Bot verification failed. Please refresh and try again.',
        });
        return;
      }

      matchmaker.joinQueue(session.id, parsed.data);
    });

    socket.on('safety_status', (rawPayload) => {
      if (!guard()) return;
      const parsed = safetyStatusSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      matchmaker.updateSafetyStatus(session.id, parsed.data.safe);
    });

    socket.on('signal', (rawPayload) => {
      if (!guard()) return;
      const parsed = signalSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      matchmaker.relaySignal(session.id, parsed.data);
    });

    socket.on('chat', (rawPayload) => {
      if (!guard()) return;
      const parsed = chatSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      matchmaker.relayChat(session.id, parsed.data.text);
    });

    socket.on('typing', (rawPayload) => {
      if (!guard()) return;
      const parsed = typingSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      matchmaker.relayTyping(session.id, parsed.data.isTyping);
    });

    socket.on('next', () => {
      if (!guard()) return;
      matchmaker.nextMatch(session.id);
    });

    socket.on('leave', () => {
      if (!guard()) return;
      matchmaker.leaveChat(session.id);
    });

    socket.on('report', (rawPayload) => {
      if (!guard()) return;
      const parsed = reportSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      matchmaker.reportPartner(session.id, parsed.data.reason, parsed.data.details);
    });

    socket.on('disconnect', () => {
      matchmaker.removePeer(session.id);
      eventLimiter.clear(session.id);
      const nextCount = (ipHashConnCounts.get(ipHash) ?? 1) - 1;
      if (nextCount <= 0) ipHashConnCounts.delete(ipHash);
      else ipHashConnCounts.set(ipHash, nextCount);
    });
  });

  return {
    server,
    io,
    matchmaker,
    close: async () => {
      matchmaker.destroy();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  };
}

  const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const { server, close } = createOnegleServer();
  const keepAlive = startKeepAlive();

  server.listen(port, () => {
    console.log(`Onegle server listening on http://localhost:${port}`);
  });

  const shutdown = async () => {
    keepAlive.stop();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
