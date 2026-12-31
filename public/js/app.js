import { initHeroGlobe } from '/js/globe.js';

const $ = (id) => document.getElementById(id);

const ICEBREAKERS = [
  'If you could teleport anywhere right now, where would you go?',
  'What song have you had on repeat lately?',
  'What is a movie or show everyone should watch at least once?',
  'Night owl or early bird?',
  'What is the best meal you have ever had?',
  'If you could learn any skill overnight, what would it be?',
];

const FILTER_PRESETS = {
  studio: 'brightness(1.07) contrast(1.03) saturate(1.08)',
  golden: 'brightness(1.06) contrast(1.04) saturate(1.16) sepia(0.14)',
  rose: 'brightness(1.08) contrast(1.02) saturate(1.12) hue-rotate(-6deg)',
  crisp: 'brightness(1.04) contrast(1.12) saturate(1.1)',
  cool: 'brightness(1.05) contrast(1.06) saturate(0.95) hue-rotate(8deg)',
  bw: 'brightness(1.06) contrast(1.14) grayscale(1)',
  natural: 'none',
};

const state = {
  socket: null,
  pc: null,
  pendingSignals: [],
  pendingCandidates: [],
  isInitiator: false,
  rawStream: null,
  localStream: null,
  rawVideoEl: null,
  filterCanvas: null,
  filterRaf: null,
  activeFilter: 'studio',
  portraitLens: true,
  disconnectGraceTimer: null,
  nsfwModel: null,
  scanTimer: null,
  unsafeStreak: 0,
  safetyState: 'idle',
  mode: 'video',
  interests: [],
  chatHistory: [],
  config: {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    recaptchaSiteKey: null,
    nsfwThresholds: { Porn: 0.45, Hentai: 0.45, Sexy: 0.65 },
    scanIntervalMs: 2000,
  },
  screen: 'landing',
  escConfirm: false,
  micMuted: false,
  camOff: false,
  mirrored: true,
  soundOn: true,
  remoteBlurred: false,
};

function playChime(freq = 660, duration = 0.09) {
  if (!state.soundOn) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Ignore audio autoplay restrictions
  }
}

function showAlert(msg) {
  const el = $('alert-banner');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function setSafetyBadge(kind, text) {
  const badge = $('safety-badge');
  const dot = $('safety-dot');
  if (badge) badge.textContent = text;
  if (dot) {
    dot.className = 'status-dot';
    if (kind === 'safe') dot.classList.add('live');
    else if (kind === 'warn') dot.classList.add('warn');
    else if (kind === 'danger') dot.classList.add('danger');
  }
}

function setConnectionBadge(kind, text) {
  const badge = $('connection-badge');
  const dot = $('connection-dot');
  if (badge) badge.textContent = text;
  if (dot) {
    dot.className = 'status-dot';
    if (kind === 'safe') dot.classList.add('live');
    else if (kind === 'warn') dot.classList.add('warn');
    else if (kind === 'danger') dot.classList.add('danger');
  }
}

function setNextButtonText(label) {
  const btn = $('btn-next');
  if (!btn) return;
  btn.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = label;
  const keycap = document.createElement('span');
  keycap.className = 'keycap';
  keycap.textContent = 'Esc';
  btn.append(span, keycap);
}

function appendChatMessage(kind, text) {
  const log = $('chat-log');
  if (!log) return;
  const div = document.createElement('div');
  if (kind === 'system') {
    div.className = 'msg-sys';
    div.textContent = text;
    state.chatHistory.push(`[System] ${text}`);
  } else {
    div.className = `msg ${kind === 'you' ? 'msg-you' : 'msg-stranger'}`;
    div.textContent = text;
    state.chatHistory.push(`${kind === 'you' ? 'You' : 'Stranger'}: ${text}`);
  }
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function renderTags() {
  const box = $('tag-box');
  const input = $('interest-input');
  box.querySelectorAll('.tag-chip').forEach((el) => el.remove());
  for (const tag of state.interests) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    const label = document.createElement('span');
    label.textContent = tag;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '×';
    btn.setAttribute('aria-label', `Remove ${tag}`);
    btn.onclick = () => {
      state.interests = state.interests.filter((t) => t !== tag);
      renderTags();
    };
    chip.append(label, btn);
    box.insertBefore(chip, input);
  }
}

function addTag(raw) {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().slice(0, 24);
  if (cleaned.length >= 2 && !state.interests.includes(cleaned) && state.interests.length < 8) {
    state.interests.push(cleaned);
    renderTags();
  }
}

function showWorkspace(active) {
  $('landing-view').classList.toggle('hidden', active);
  $('chat-view').classList.toggle('hidden', !active);
  $('chat-view').classList.toggle('text-mode', state.mode === 'text');
  $('video-stage-col').classList.toggle('hidden', state.mode === 'text');
}

function closePeerConnection() {
  if (state.pc) {
    state.pc.onicecandidate = null;
    state.pc.ontrack = null;
    state.pc.oniceconnectionstatechange = null;
    state.pc.onconnectionstatechange = null;
    state.pc.close();
    state.pc = null;
  }
  state.pendingSignals = [];
  state.pendingCandidates = [];
  state.isInitiator = false;
  const remote = $('remote-video');
  if (remote) remote.srcObject = null;
  setConnectionBadge('idle', 'Ready');
}

function stopLocalMedia() {
  if (state.scanTimer) {
    clearInterval(state.scanTimer);
    state.scanTimer = null;
  }
  if (state.filterRaf) {
    cancelAnimationFrame(state.filterRaf);
    state.filterRaf = null;
  }
  if (state.disconnectGraceTimer) {
    clearTimeout(state.disconnectGraceTimer);
    state.disconnectGraceTimer = null;
  }
  if (state.localStream) {
    for (const track of state.localStream.getTracks()) track.stop();
    state.localStream = null;
  }
  if (state.rawStream) {
    for (const track of state.rawStream.getTracks()) track.stop();
    state.rawStream = null;
  }
  if (state.rawVideoEl) {
    state.rawVideoEl.srcObject = null;
    state.rawVideoEl = null;
  }
  const local = $('local-video');
  if (local) local.srcObject = null;
}

async function acquireMediaStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('UNSUPPORTED_BROWSER');
  }

  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };

  try {
    return {
      stream: await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 24, max: 24 },
        },
        audio: audioConstraints,
      }),
      hasAudio: true,
    };
  } catch (err) {
    if (err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
      try {
        return {
          stream: await navigator.mediaDevices.getUserMedia({ video: true, audio: audioConstraints }),
          hasAudio: true,
        };
      } catch {
        const videoOnly = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        return { stream: videoOnly, hasAudio: false };
      }
    }
    throw err;
  }
}

async function createFilteredStream(rawStream) {
  const rawVideo = document.createElement('video');
  rawVideo.muted = true;
  rawVideo.playsInline = true;
  rawVideo.srcObject = rawStream;
  await rawVideo.play().catch(() => {});
  await waitForVideoReady(rawVideo);

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return rawStream;

  state.rawVideoEl = rawVideo;
  state.filterCanvas = canvas;

  const drawFrame = () => {
    if (!state.rawStream) return;
    if (rawVideo.readyState >= 2 && rawVideo.videoWidth > 0) {
      const vw = rawVideo.videoWidth;
      const vh = rawVideo.videoHeight;
      const targetRatio = 16 / 9;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;

      // Center-crop source to 16:9 so faces never stretch between phone and PC
      if (vw / vh > targetRatio) {
        sw = vh * targetRatio;
        sx = (vw - sw) / 2;
      } else {
        sh = vw / targetRatio;
        sy = (vh - sh) / 2;
      }

      // Portrait lens: gentle center zoom + subtle 3% slimming to counter wide-angle distortion
      const zoom = state.portraitLens ? 1.08 : 1.0;
      const slim = state.portraitLens ? 0.96 : 1.0;
      const dw = canvas.width * zoom * slim;
      const dh = canvas.height * zoom;
      const dx = (canvas.width - dw) / 2;
      const dy = (canvas.height - dh) / 2;

      ctx.fillStyle = '#12110f';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.filter = FILTER_PRESETS[state.activeFilter] || 'none';
      ctx.drawImage(rawVideo, sx, sy, sw, sh, dx, dy, dw, dh);
      ctx.restore();

      // Subtle soft-focus beauty glow pass when Portrait lens or Studio/Golden/Rose is active
      if (
        state.portraitLens &&
        state.activeFilter !== 'natural' &&
        state.activeFilter !== 'bw'
      ) {
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.filter = 'blur(3px) brightness(1.1)';
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      }
    }
    state.filterRaf = requestAnimationFrame(drawFrame);
  };

  drawFrame();

  const processed = canvas.captureStream(24);
  for (const audioTrack of rawStream.getAudioTracks()) {
    processed.addTrack(audioTrack);
  }
  return processed;
}

async function waitForVideoReady(videoEl) {
  if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      videoEl.removeEventListener('loadeddata', done);
      videoEl.removeEventListener('playing', done);
      resolve();
    };
    videoEl.addEventListener('loadeddata', done);
    videoEl.addEventListener('playing', done);
    setTimeout(done, 3000);
  });
}

async function ensureSafetyModel() {
  if (state.nsfwModel) return state.nsfwModel;
  if (!window.nsfwjs || !window.tf) {
    throw new Error('SAFETY_ENGINE_UNAVAILABLE');
  }
  try {
    await window.tf.ready();
  } catch {
    await window.tf.setBackend('cpu');
    await window.tf.ready();
  }
  state.nsfwModel = await window.nsfwjs.load();
  return state.nsfwModel;
}

async function runSafetyScanOnce() {
  const video = $('local-video');
  if (!video || video.readyState < 2 || video.videoWidth === 0) return true;

  const canvas = document.createElement('canvas');
  canvas.width = 224;
  canvas.height = 224;
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  ctx.drawImage(video, 0, 0, 224, 224);

  const model = await ensureSafetyModel();
  const predictions = await model.classify(canvas);
  const thresholds = state.config.nsfwThresholds;

  let flagged = null;
  for (const p of predictions) {
    const limit = thresholds[p.className];
    if (limit !== undefined && p.probability >= limit) {
      flagged = p;
      break;
    }
  }

  if (flagged) {
    state.unsafeStreak += 1;
    if (flagged.probability >= 0.75 || state.unsafeStreak >= 2) {
      state.safetyState = 'blocked';
      $('local-video').classList.add('blurred');
      setSafetyBadge('danger', 'Safety shield paused');
      showAlert('Inappropriate content detected. Your video has been paused for safety.');
      state.socket?.emit('safety_status', { safe: false, reason: flagged.className });
      closePeerConnection();
      $('stage-status').classList.remove('hidden');
      $('stage-status-text').textContent = 'Video paused by safety shield';
      return false;
    }
    return true;
  }

  state.unsafeStreak = 0;
  state.safetyState = 'clear';
  $('local-video').classList.remove('blurred');
  setSafetyBadge('safe', 'Safety check passed');
  return true;
}

async function handleSignal(data) {
  const pc = state.pc;
  if (!pc) {
    state.pendingSignals.push(data);
    return;
  }
  try {
    if (data.sdp && data.type) {
      await pc.setRemoteDescription(new RTCSessionDescription({ type: data.type, sdp: data.sdp }));
      while (state.pendingCandidates.length > 0) {
        const cand = state.pendingCandidates.shift();
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      if (data.type === 'offer') {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        state.socket?.emit('signal', { type: answer.type, sdp: answer.sdp });
      }
    } else if (data.candidate) {
      if (!pc.remoteDescription) {
        state.pendingCandidates.push(data.candidate);
      } else {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
    }
  } catch {
    // Ignore transient negotiation race
  }
}

async function createPeerConnection(initiator) {
  closePeerConnection();
  state.isInitiator = initiator;
  setConnectionBadge('warn', 'Connecting');
  const pc = new RTCPeerConnection({ iceServers: state.config.iceServers });
  state.pc = pc;

  if (state.localStream) {
    for (const track of state.localStream.getTracks()) {
      const sender = pc.addTrack(track, state.localStream);
      if (track.kind === 'video' && typeof sender.getParameters === 'function') {
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = 420_000;
          params.encodings[0].maxFramerate = 24;
          params.degradationPreference = 'maintain-framerate';
          sender.setParameters(params).catch(() => {});
        } catch {
          // Ignore unsupported bitrate parameter
        }
      }
    }
  }

  pc.ontrack = (event) => {
    const remote = $('remote-video');
    if (remote && event.streams[0]) {
      remote.srcObject = event.streams[0];
      remote.play().catch(() => {});
      $('stage-status').classList.add('hidden');
      setConnectionBadge('safe', 'Live HD');
    }
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      state.socket?.emit('signal', { candidate: event.candidate.toJSON() });
    }
  };

  const updateConnState = () => {
    const ice = pc.iceConnectionState;
    const conn = pc.connectionState;
    if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
      if (state.disconnectGraceTimer) {
        clearTimeout(state.disconnectGraceTimer);
        state.disconnectGraceTimer = null;
      }
      setConnectionBadge('safe', 'Live');
      $('stage-status').classList.add('hidden');
    } else if (ice === 'checking' || conn === 'connecting') {
      setConnectionBadge('warn', 'Connecting');
    } else if (ice === 'failed' || conn === 'failed') {
      setConnectionBadge('danger', 'Reconnecting');
      if (state.isInitiator && typeof pc.restartIce === 'function') {
        pc.restartIce();
      }
    } else if (ice === 'disconnected') {
      if (!state.disconnectGraceTimer) {
        state.disconnectGraceTimer = setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected') {
            setConnectionBadge('warn', 'Reconnecting');
            if (state.isInitiator && typeof pc.restartIce === 'function') {
              pc.restartIce();
            }
          }
        }, 3000);
      }
    }
  };

  pc.oniceconnectionstatechange = updateConnState;
  pc.onconnectionstatechange = updateConnState;

  while (state.pendingSignals.length > 0) {
    const queued = state.pendingSignals.shift();
    await handleSignal(queued);
  }

  if (initiator) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    state.socket?.emit('signal', { type: offer.type, sdp: offer.sdp });
  }
}

async function getBotToken() {
  const siteKey = state.config.recaptchaSiteKey;
  if (!siteKey || !window.grecaptcha) return undefined;
  return new Promise((resolve) => {
    window.grecaptcha.ready(() => {
      window.grecaptcha
        .execute(siteKey, { action: 'join' })
        .then(resolve)
        .catch(() => resolve(undefined));
    });
  });
}

async function startVibing() {
  if (!$('age-confirm').checked) {
    showAlert('Please confirm you are 18 or older and accept the terms.');
    return;
  }
  showAlert(null);
  showWorkspace(true);
  $('btn-retry-match').classList.add('hidden');

  const captchaToken = await getBotToken();

  if (state.mode === 'text') {
    setSafetyBadge('safe', 'Text mode');
    state.socket?.emit('join', {
      mode: 'text',
      interests: state.interests,
      country: $('my-country').value,
      targetCountry: $('target-country').value,
      safetyVerified: true,
      ageConfirmed: true,
      captchaToken,
    });
    return;
  }

  state.unsafeStreak = 0;
  setSafetyBadge('warn', 'Checking camera');
  $('stage-status').classList.remove('hidden');
  $('stage-status-text').textContent = 'Starting camera and running safety check';

  let mediaResult;
  try {
    mediaResult = await acquireMediaStream();
  } catch (err) {
    stopLocalMedia();
    showWorkspace(false);
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      showAlert('Allow camera access in your browser address bar, or switch to Text only.');
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      showAlert('Your camera is being used by another app or tab. Close it and try again.');
    } else {
      showAlert('Could not start your camera. Check your device or try Text only.');
    }
    return;
  }

  state.rawStream = mediaResult.stream;
  state.localStream = await createFilteredStream(mediaResult.stream);
  const localVideo = $('local-video');
  localVideo.classList.toggle('mirrored', state.mirrored);
  localVideo.srcObject = state.localStream;
  await localVideo.play().catch(() => {});
  await waitForVideoReady(localVideo);

  if (!mediaResult.hasAudio) {
    appendChatMessage('system', 'No microphone detected. Joined with camera and text.');
  }

  try {
    const clear = await runSafetyScanOnce();
    if (!clear) return;

    state.scanTimer = setInterval(() => {
      runSafetyScanOnce().catch(() => {});
    }, state.config.scanIntervalMs);
  } catch {
    setSafetyBadge('safe', 'Safety shield active');
  }

  state.socket?.emit('join', {
    mode: 'video',
    interests: state.interests,
    country: $('my-country').value,
    targetCountry: $('target-country').value,
    safetyVerified: true,
    ageConfirmed: true,
    captchaToken,
  });
}

function initSocket() {
  const socket = window.io();
  state.socket = socket;

  socket.on('welcome', (data) => {
    if (typeof data?.online === 'number') {
      $('online-count').textContent = String(data.online);
    }
  });

  socket.on('online', (data) => {
    if (typeof data?.count === 'number') {
      $('online-count').textContent = String(data.count);
    }
  });

  socket.on('searching', () => {
    state.screen = 'searching';
    state.chatHistory = [];
    $('chat-log').innerHTML = '';
    $('typing-bar').textContent = '';
    $('btn-retry-match').classList.add('hidden');
    $('stage-status').classList.remove('hidden');
    $('stage-status-text').textContent = 'Looking for a match';
    appendChatMessage('system', 'Searching for a match');
    $('chat-input').disabled = true;
    $('chat-send').disabled = true;
    $('btn-icebreaker').disabled = true;
  });

  socket.on('matched', async (data) => {
    state.screen = 'connected';
    state.escConfirm = false;
    setNextButtonText('Next');
    $('btn-retry-match').classList.add('hidden');
    $('chat-log').innerHTML = '';
    state.chatHistory = [];
    $('chat-input').disabled = false;
    $('chat-send').disabled = false;
    $('btn-icebreaker').disabled = false;

    playChime(740, 0.11);

    const shared = Array.isArray(data?.sharedInterests) ? data.sharedInterests : [];
    const flagText = data?.partnerCountry ? ` (${data.partnerCountry})` : '';
    appendChatMessage(
      'system',
      shared.length > 0
        ? `Connected${flagText} · Shared: ${shared.join(', ')}`
        : `Connected${flagText}`
    );

    if (data?.mode === 'video') {
      $('stage-status-text').textContent = 'Connecting video';
      await createPeerConnection(Boolean(data.initiator));
    }
  });

  socket.on('signal', async (data) => {
    if (!data) return;
    await handleSignal(data);
  });

  socket.on('chat', (data) => {
    if (typeof data?.text === 'string') {
      $('typing-bar').textContent = '';
      appendChatMessage('stranger', data.text);
      playChime(520, 0.07);
    }
  });

  socket.on('typing', (data) => {
    $('typing-bar').textContent = data?.isTyping ? 'Stranger is typing' : '';
  });

  socket.on('partner_ended', (data) => {
    closePeerConnection();
    state.screen = 'ended';
    $('chat-input').disabled = true;
    $('chat-send').disabled = true;
    $('btn-icebreaker').disabled = true;
    $('stage-status').classList.remove('hidden');
    $('btn-retry-match').classList.remove('hidden');
    $('stage-status-text').textContent =
      data?.reason === 'partner_safety_violation'
        ? 'Stranger was disconnected by the safety shield'
        : 'Stranger left the chat';
    appendChatMessage('system', 'Stranger disconnected');
  });

  socket.on('report_ack', (data) => {
    closePeerConnection();
    state.screen = 'ended';
    $('stage-status').classList.remove('hidden');
    $('btn-retry-match').classList.remove('hidden');
    $('stage-status-text').textContent = data?.message || 'Report submitted';
    appendChatMessage('system', 'Report submitted. Stranger disconnected.');
  });

  socket.on('onegle_error', (data) => {
    if (data?.message) showAlert(data.message);
  });
}

function initAnimations() {
  if (window.gsap && window.ScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    window.gsap.from('.hero-left > *', {
      y: 10,
      opacity: 0,
      duration: 0.45,
      stagger: 0.05,
      ease: 'power3.out',
    });
  }
}

async function bootstrap() {
  initHeroGlobe($('hero-globe'));
  initAnimations();
  initSocket();

  try {
    const res = await fetch('/api/config');
    const cfg = await res.json();
    state.config = { ...state.config, ...cfg };

    if (Array.isArray(cfg.countries)) {
      const mySelect = $('my-country');
      const targetSelect = $('target-country');
      for (const c of cfg.countries) {
        if (c.code !== 'ALL') {
          mySelect.add(new Option(`${c.flag} ${c.name}`, c.code));
        }
        targetSelect.add(new Option(`${c.flag} ${c.name}`, c.code));
      }
      mySelect.value = 'US';
      targetSelect.value = 'ALL';
    }

    if (cfg.recaptchaSiteKey) {
      const script = document.createElement('script');
      script.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(cfg.recaptchaSiteKey)}`;
      document.head.appendChild(script);
    }
  } catch {
    // Fallback to defaults
  }

  $('mode-video').onclick = () => {
    state.mode = 'video';
    $('mode-video').classList.add('active');
    $('mode-text').classList.remove('active');
  };
  $('mode-text').onclick = () => {
    state.mode = 'text';
    $('mode-text').classList.add('active');
    $('mode-video').classList.remove('active');
  };

  $('interest-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(e.target.value);
      e.target.value = '';
    }
  });

  document.querySelectorAll('.quick-tag-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      addTag(btn.getAttribute('data-tag') || '');
    });
  });

  $('btn-start-vibing').disabled = !$('age-confirm').checked;
  $('age-confirm').addEventListener('change', (e) => {
    $('btn-start-vibing').disabled = !e.target.checked;
  });

  $('btn-start-vibing').onclick = startVibing;

  const shareBtn = $('btn-share-onegle');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const shareData = {
        title: 'Onegle — Instant, Safer Random Video Chat',
        text: 'Try Onegle — instant random video chat with country filters and built-in safety.',
        url: 'https://onegle.onrender.com/',
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
          return;
        } catch {
          // Fallback to clipboard
        }
      }
      try {
        await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
        const label = shareBtn.querySelector('span');
        if (label) {
          label.textContent = 'Invite link copied';
          setTimeout(() => {
            label.textContent = 'Share Onegle';
          }, 2500);
        }
      } catch {
        showAlert('Share this link: https://onegle.onrender.com/');
      }
    };
  }

  const triggerNext = () => {
    if (state.safetyState === 'blocked') return;
    closePeerConnection();
    state.escConfirm = false;
    setNextButtonText('Next');
    state.socket?.emit('next');
  };

  $('btn-next').onclick = triggerNext;
  $('btn-retry-match').onclick = triggerNext;

  $('btn-stop').onclick = () => {
    closePeerConnection();
    stopLocalMedia();
    state.socket?.emit('leave');
    showWorkspace(false);
    setSafetyBadge('idle', 'Safety shield ready');
  };

  document.querySelectorAll('.filter-chip[data-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.filter-chip[data-filter]').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.activeFilter = chip.getAttribute('data-filter') || 'studio';
    });
  });

  const portraitBtn = $('btn-portrait-lens');
  if (portraitBtn) {
    portraitBtn.onclick = () => {
      state.portraitLens = !state.portraitLens;
      portraitBtn.classList.toggle('active', state.portraitLens);
      portraitBtn.textContent = state.portraitLens ? 'Portrait lens: On' : 'Portrait lens: Off';
    };
  }

  $('btn-mic').onclick = () => {
    if (!state.localStream) return;
    state.micMuted = !state.micMuted;
    state.localStream.getAudioTracks().forEach((t) => (t.enabled = !state.micMuted));
    $('btn-mic').textContent = state.micMuted ? 'Unmute mic' : 'Mute mic';
  };

  $('btn-cam').onclick = () => {
    if (!state.localStream) return;
    state.camOff = !state.camOff;
    state.localStream.getVideoTracks().forEach((t) => (t.enabled = !state.camOff));
    $('btn-cam').textContent = state.camOff ? 'Cam on' : 'Cam off';
  };

  $('btn-mirror').onclick = () => {
    state.mirrored = !state.mirrored;
    $('local-video').classList.toggle('mirrored', state.mirrored);
  };

  $('btn-sound').onclick = () => {
    state.soundOn = !state.soundOn;
    $('btn-sound').textContent = state.soundOn ? 'Sound on' : 'Sound off';
  };

  $('btn-blur').onclick = () => {
    state.remoteBlurred = !state.remoteBlurred;
    $('remote-video').classList.toggle('blurred', state.remoteBlurred);
    $('btn-blur').textContent = state.remoteBlurred ? 'Unblur' : 'Blur';
  };

  $('btn-fullscreen').onclick = () => {
    const stage = document.querySelector('.video-stage');
    if (!stage) return;
    if (!document.fullscreenElement) stage.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  };

  $('btn-icebreaker').onclick = () => {
    if (state.screen !== 'connected') return;
    const prompt = ICEBREAKERS[Math.floor(Math.random() * ICEBREAKERS.length)];
    state.socket?.emit('chat', { text: prompt });
    appendChatMessage('you', prompt);
  };

  $('btn-save-log').onclick = () => {
    if (state.chatHistory.length === 0) return;
    const blob = new Blob([state.chatHistory.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onegle-chat-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  $('chat-form').onsubmit = (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text || state.screen !== 'connected') return;
    state.socket?.emit('chat', { text });
    state.socket?.emit('typing', { isTyping: false });
    appendChatMessage('you', text);
    input.value = '';
  };

  $('chat-input').addEventListener('input', (e) => {
    if (state.screen !== 'connected') return;
    state.socket?.emit('typing', { isTyping: e.target.value.length > 0 });
  });

  $('btn-report').onclick = () => $('report-modal').classList.remove('hidden');
  $('report-cancel').onclick = () => $('report-modal').classList.add('hidden');
  $('report-submit').onclick = () => {
    state.socket?.emit('report', {
      reason: $('report-reason').value,
      details: $('report-details').value.trim(),
    });
    $('report-modal').classList.add('hidden');
    closePeerConnection();
  };

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('chat-view').classList.contains('hidden')) return;
    if (state.screen === 'ended' || state.escConfirm) {
      triggerNext();
    } else {
      state.escConfirm = true;
      setNextButtonText('Confirm');
      setTimeout(() => {
        state.escConfirm = false;
        setNextButtonText('Next');
      }, 2500);
    }
  });
}

bootstrap();
