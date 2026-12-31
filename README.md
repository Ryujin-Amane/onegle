# Onegle — Next-Gen Safe Random Video Chat

Onegle is a 100% free-to-run, peer-to-peer random video chat web app built with **Node.js, Express, Socket.io, WebRTC, Three.js, GSAP, and client-side NSFWJS**.

## Key Features
- **Pure P2P Video (DTLS-SRTP):** Zero video touches the server. Uses Google STUN + free `openrelay.metered.ca` TURN fallback.
- **3D Interactive Landing Page:** Three.js glowing particle globe with orbiting country flags (`🇺🇸 🇧🇷 🇯🇵 🇩🇪 🇮🇳`) and GSAP animations + lightweight mobile fallback.
- **On-Device NSFWJS Safety Gate:** TensorFlow.js + `nsfwjs` scans camera feeds locally in the browser before and during calls, auto-blurring and pausing if 18+ content is detected.
- **Legal & Abuse Protection:** 18+ age gate, dedicated Terms / Privacy / Community Guidelines pages, reCAPTCHA v3 support, Helmet.js security headers, `express-rate-limit`, and hashed-IP report cooldowns.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Run the automated test suite:

```bash
npm test
```

## Deploy to Render (Free Tier, Single Web Service)

1. Push this repository to GitHub.
2. In Render, click **New + -> Web Service** and connect your repository.
3. Configure:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
4. Optional Environment Variables:
   - `NODE_ENV=production` (enforces HTTPS redirect behind Render's proxy)
   - `IP_HASH_SALT=<random-secret-string>`
   - `RECAPTCHA_SITE_KEY=<your-recaptcha-v3-site-key>`
   - `RECAPTCHA_SECRET_KEY=<your-recaptcha-v3-secret-key>`
   - `ALLOWED_ORIGINS=https://your-app.onrender.com`
