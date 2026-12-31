# Onegle — Next-Gen Safe Random Video Chat

Onegle is a 100% free-to-run, peer-to-peer random video chat web app built with **Node.js, Express, Socket.io, WebRTC, Three.js, GSAP, and on-device NSFWJS**.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Run tests with `npm test`.

## Deploy to Render (Free Tier via Dockerfile — Zero Manual Commands)

1. Push/connect `Ryujin-Amane/onegle` in Render (**New + -> Web Service** or **Blueprint**).
2. Render automatically detects `render.yaml` + `Dockerfile` (no build/start commands needed).
3. Optional Environment Variables:
   - `RECAPTCHA_SITE_KEY` & `RECAPTCHA_SECRET_KEY` (for reCAPTCHA v3 bot protection)
   - `ALLOWED_ORIGINS=https://your-app.onrender.com`

## Keeping Render Free Tier Awake 24/7

Render's free tier spins down after 15 minutes of inactivity. Onegle includes **both internal and external** keep-alive mechanisms:

1. **Internal Self-Pinger (`server/keepalive.ts`):** Automatically pings `RENDER_EXTERNAL_URL/ping` (or `KEEPALIVE_URL`) every 9 minutes.
2. **External GitHub Actions Pinger (`.github/workflows/keepalive.yml`):** Pings your app every 10 minutes from outside Render.
   - To activate: in your GitHub repo go to **Settings -> Secrets and variables -> Actions -> Variables** and add `ONEGLE_URL` = `https://your-app.onrender.com`.
3. **External Uptime Monitors (Free):** You can also point [UptimeRobot](https://uptimerobot.com) or [Cron-job.org](https://cron-job.org) at `https://your-app.onrender.com/ping` or `/healthz` every 5–10 minutes.

## Do You Need a Database?

- **Right now: No.** Real-time video/audio flows peer-to-peer (browser-to-browser), and a single in-memory Node.js server can handle thousands of concurrent text/matchmaking sessions with sub-millisecond latency and zero stored chat logs.
- **Later (at high scale):** If you outgrow a single instance (5,000+ concurrent users across multiple servers), add **Redis** for shared matchmaking/Socket.io state, and optionally **Postgres** if you want persistent ban lists or analytics.
