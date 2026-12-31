# Onegle Launch & Marketing Kit

## 1. Product Hunt Description

**Tagline:** Next-gen random video chat with 3D vibes and on-device AI safety.

**Description:**
Omegle shut down because moderation and safety were afterthoughts. **Onegle** brings back spontaneous global conversations—built safely from day one.
- **Pure P2P WebRTC:** Video is encrypted (DTLS-SRTP) and never touches our servers.
- **On-Device NSFWJS Shield:** TensorFlow.js screens camera feeds locally in your browser before and during calls—no video frames are ever uploaded.
- **Smart Matching:** Filter by country flags, match on shared interest tags, or go global.
- **100% Free Stack:** Node.js, Socket.io, Three.js, GSAP, and WebRTC running on a single free-tier service.

---

## 2. Five Launch Tweets

1. Omegle died because safety was an afterthought. Today I'm launching **Onegle** — random P2P video chat with an interactive 3D globe and on-device NSFWJS screening that runs 100% in your browser. Zero video stored. Try it free 👇
2. Built a random video chat app where **zero video touches the server** AND **AI safety runs locally on your GPU** via TensorFlow.js + NSFWJS. Pure WebRTC + Socket.io + Three.js.
3. Features I wish Omegle had:
   - 🌍 Country flag filters
   - ⚡ Interest tag matching
   - 🛡️ On-device NSFWJS auto-blur
   - ⌨️ Double-ESC instant skip
   Built all of it into Onegle.
4. You don't need a massive cloud bill to ship real-time video. Onegle runs on a single free Node.js + Socket.io server with P2P WebRTC + free STUN/TURN.
5. Just shipped Onegle's 3D hero: a Three.js particle globe with orbiting country flags that react to your cursor, backed by GSAP scroll animations.

---

## 3. Three Reddit Posts

### r/SideProject
**Title:** I built Onegle — a safer, 3D-powered Omegle alternative that runs 100% free (WebRTC + Socket.io + NSFWJS)
**Body:**
I wanted to see if you could rebuild spontaneous random video chat while fixing the exact safety and privacy issues that killed Omegle.
- **Zero video on the server:** Pure P2P WebRTC (DTLS-SRTP) with Google STUN + OpenRelay TURN.
- **Client-side AI safety:** `nsfwjs` + TensorFlow.js runs inside the user's browser to verify the camera feed before matchmaking and auto-blur if anything 18+ appears.
- **No database:** Ephemeral in-memory Socket.io matchmaking with interest tags, country filters, and hashed-IP report cooldowns.
- **3D UI:** Three.js particle globe + GSAP animations.
Would love your feedback!

### r/webdev
**Title:** Showoff: Pure P2P WebRTC video chat with Three.js 3D globe + in-browser NSFWJS moderation (no build step, single Express service)
**Body:**
Built **Onegle** using Express, Socket.io, Vanilla JS, Three.js, GSAP, and `nsfwjs`.
Interesting technical bits:
- Serving Three.js, GSAP, TFJS, and NSFWJS directly from `node_modules` via Express static routes so strict Helmet CSP works without external script CDNs.
- In-memory Socket.io matchmaker that pairs by country compatibility + shared interest tags, with a 4s fallback.
- Hashed-IP (SHA-256) report strikes so raw IPs are never persisted.
Happy to answer questions about WebRTC ICE/TURN or TFJS performance!

### r/internetisbeautiful
**Title:** Onegle — Spin a 3D globe of country flags and instantly video chat with strangers who share your interests
**Body:**
A clean, dark-mode random video & text chat experience where you can filter by country flag, match on interests, and talk P2P with on-device NSFWJS safety screening built into the browser.

---

## 4. Short Launch Blog Post

### Why We Built Onegle: Spontaneous Video Chat, Done Safely

Random video chat used to be one of the most magical corners of the internet—until lack of moderation, bots, and safety failures ruined it.

With **Onegle**, we started from two principles:
1. **Privacy by architecture:** Video and audio flow peer-to-peer over encrypted WebRTC (`DTLS-SRTP`). We don't store video, accounts, or chat logs.
2. **Safety on the edge:** Using TensorFlow.js and `nsfwjs`, Onegle screens camera feeds *directly inside your browser* before connecting you to a stranger—so moderation happens without uploading private video frames to a third-party server.

Combined with an interactive Three.js 3D globe, country flag filters, interest-tag matching, and hashed-IP abuse protection, Onegle proves that real-time social apps can be both visually unforgettable and safe by default.
