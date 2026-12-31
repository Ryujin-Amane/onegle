export interface KeepAliveOptions {
  targetUrl?: string;
  intervalMs?: number;
  enabled?: boolean;
}

export interface KeepAliveController {
  stop: () => void;
  pingOnce: () => Promise<boolean>;
  getStats: () => {
    enabled: boolean;
    targetUrl: string | null;
    totalPings: number;
    failures: number;
    lastPingAt: number | null;
    lastStatus: number | null;
  };
}

export function startKeepAlive(options: KeepAliveOptions = {}): KeepAliveController {
  const rawUrl =
    options.targetUrl ??
    process.env.KEEPALIVE_URL ??
    (process.env.RENDER_EXTERNAL_URL
      ? `${process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '')}/ping`
      : undefined);

  const enabled = options.enabled ?? Boolean(rawUrl && process.env.DISABLE_KEEPALIVE !== 'true');
  const intervalMs = Math.max(
    60_000,
    options.intervalMs ?? Number(process.env.KEEPALIVE_INTERVAL_MS ?? 9 * 60 * 1000)
  );

  let totalPings = 0;
  let failures = 0;
  let lastPingAt: number | null = null;
  let lastStatus: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const pingOnce = async (): Promise<boolean> => {
    if (!rawUrl) return false;
    totalPings += 1;
    lastPingAt = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(rawUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'Onegle-KeepAlive/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      lastStatus = res.status;
      if (!res.ok) failures += 1;
      return res.ok;
    } catch {
      failures += 1;
      lastStatus = 0;
      return false;
    }
  };

  if (enabled && rawUrl) {
    timer = setInterval(() => {
      void pingOnce();
    }, intervalMs);
    timer.unref?.();
  }

  return {
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    pingOnce,
    getStats: () => ({
      enabled,
      targetUrl: rawUrl ?? null,
      totalPings,
      failures,
      lastPingAt,
      lastStatus,
    }),
  };
}
