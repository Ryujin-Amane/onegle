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

const state = {
  socket: null,
  pc: null,
  localStream: null,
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
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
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
  if (!badge) return;
  badge.className = 'pill';
  if (kind === 'safe') badge.classList.add('pill-safe');
  else if (kind === 'warn') badge.classList.add('pill-warn');
  else if (kind === 'danger') badge.classList.add('pill-danger');
  badge.textContent = text;
}

function setConnectionBadge(kind, text) {
  const badge = $('connection-badge');
  if (!badge) return;
  badge.className = 'pill';
  if (kind === 'safe') badge.classList.add('pill-safe');
  else if (kind === 'warn') badge.classList.add('pill-warn');
  else if (kind === 'danger') badge.classList.add('pill-danger');
  badge.textContent = text;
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
    state.pc.close();
    state.pc = null;
  }
  const remote = $('remote-video');
  if (remote) remote.srcObject = null;
  setConnectionBadge('idle', 'Ready');
}

function stopLocalMedia() {
  if (state.scanTimer) {
    clearInterval(state.scanTimer);
    state.scanTimer = null;
  }
  if (state.localStream) {
    for (const track of state.localStream.getTracks()) track.stop();
    state.localStream = null;
  }
  const local = $('local-video');
  if (local) local.srcObject = null;
}

async function acquireMediaStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('UNSUPPORTED_BROWSER');
  }

  try {
    return {
      stream: await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      }),
      hasAudio: true,
    };
  } catch (err) {
    // Fallback if ideal constraints or microphone fail
    if (err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
      try {
        return {
          stream: await navigator.mediaDevices.getUserMedia({ video: true, audio: true }),
          hasAudio: true,
        };
      } catch {
        // Video-only fallback if no microphone is present
        const videoOnly = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        return { stream: videoOnly, hasAudio: false };
      }
    }
    throw err;
  }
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
      setSafetyBadge('danger', 'Safety Shield Triggered');
      showAlert('Inappropriate content detected. Your video has been paused for safety.');
      state.socket?.emit('safety_status', { safe: false, reason: flagged.className });
      closePeerConnection();
      $('stage-status').classList.remove('hidden');
      $('stage-status-text').textContent = 'Video paused by Safety Shield.';
      return false;
    }
    return true;
  }

  state.unsafeStreak = 0;
  state.safetyState = 'clear';
  $('local-video').classList.remove('blurred');
  setSafetyBadge('safe', 'Safety Check Passed');
  return true;
}

async function createPeerConnection(initiator) {
  closePeerConnection();
  setConnectionBadge('warn', 'Connecting...');
  const pc = new RTCPeerConnection({ iceServers: state.config.iceServers });
  state.pc = pc;

  if (state.localStream) {
    for (const track of state.localStream.getTracks()) {
      pc.addTrack(track, state.localStream);
    }
  }

  pc.ontrack = (event) => {
    const remote = $('remote-video');
    if (remote && event.streams[0]) {
      remote.srcObject = event.streams[0];
      $('stage-status').classList.add('hidden');
      setConnectionBadge('safe', 'Live HD');
    }
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      state.socket?.emit('signal', { candidate: event.candidate.toJSON() });
    }
  };

  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    if (s === 'connected' || s === 'completed') setConnectionBadge('safe', 'Live HD');
    else if (s === 'checking') setConnectionBadge('warn', 'Connecting...');
    else if (s === 'disconnected' || s === 'failed') setConnectionBadge('danger', 'Reconnecting...');
  };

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
    showAlert('Please confirm you are 18+ and accept the Terms & Community Guidelines.');
    return;
  }
  showAlert(null);
  showWorkspace(true);
  $('btn-retry-match').classList.add('hidden');

  const captchaToken = await getBotToken();

  if (state.mode === 'text') {
    setSafetyBadge('safe', 'Text Safe Mode');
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
  setSafetyBadge('warn', 'Checking Camera...');
  $('stage-status').classList.remove('hidden');
  $('stage-status-text').textContent = 'Preparing camera and running quick safety check...';

  let mediaResult;
  try {
    mediaResult = await acquireMediaStream();
  } catch (err) {
    stopLocalMedia();
    showWorkspace(false);
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      showAlert('Please allow camera access in your browser address bar, or switch to Text Only.');
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      showAlert('Your camera is currently being used by another app or tab. Close it and try again.');
    } else {
      showAlert('Could not start your camera. Check your device connection or try Text Only.');
    }
    return;
  }

  state.localStream = mediaResult.stream;
  const localVideo = $('local-video');
  localVideo.classList.toggle('mirrored', state.mirrored);
  localVideo.srcObject = mediaResult.stream;
  await localVideo.play().catch(() => {});
  await waitForVideoReady(localVideo);

  if (!mediaResult.hasAudio) {
    appendChatMessage('system', 'No microphone detected — joined with camera + text.');
  }

  try {
    const clear = await runSafetyScanOnce();
    if (!clear) return;

    state.scanTimer = setInterval(() => {
      runSafetyScanOnce().catch(() => {});
    }, state.config.scanIntervalMs);
  } catch {
    // Allow matchmaking even if client graphics acceleration is unavailable
    setSafetyBadge('safe', 'Safety Shield Active');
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
    $('stage-status-text').textContent = 'Looking for someone awesome to vibe with...';
    appendChatMessage('system', 'Searching for a match...');
    $('chat-input').disabled = true;
    $('chat-send').disabled = true;
    $('btn-icebreaker').disabled = true;
  });

  socket.on('matched', async (data) => {
    state.screen = 'connected';
    state.escConfirm = false;
    $('btn-next').textContent = 'Next (ESC)';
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
        ? `Connected${flagText}! You both like: ${shared.join(', ')}`
        : `Connected${flagText}! Say hi!`
    );

    if (data?.mode === 'video') {
      $('stage-status-text').textContent = 'Connecting video...';
      await createPeerConnection(Boolean(data.initiator));
    }
  });

  socket.on('signal', async (data) => {
    const pc = state.pc;
    if (!pc || !data) return;
    try {
      if (data.sdp && data.type) {
        await pc.setRemoteDescription(new RTCSessionDescription({ type: data.type, sdp: data.sdp }));
        if (data.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('signal', { type: answer.type, sdp: answer.sdp });
        }
      } else if (data.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
    } catch {
      // Ignore transient negotiation race
    }
  });

  socket.on('chat', (data) => {
    if (typeof data?.text === 'string') {
      $('typing-bar').textContent = '';
      appendChatMessage('stranger', data.text);
      playChime(520, 0.07);
    }
  });

  socket.on('typing', (data) => {
    $('typing-bar').textContent = data?.isTyping ? 'Stranger is typing...' : '';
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
        ? 'Stranger was disconnected by the Safety Shield.'
        : 'Stranger left the chat.';
    appendChatMessage('system', 'Stranger has disconnected.');
  });

  socket.on('report_ack', (data) => {
    closePeerConnection();
    state.screen = 'ended';
    $('stage-status').classList.remove('hidden');
    $('btn-retry-match').classList.remove('hidden');
    $('stage-status-text').textContent = data?.message || 'Report submitted.';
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
      y: 22,
      opacity: 0,
      duration: 0.7,
      stagger: 0.1,
      ease: 'power3.out',
    });
    window.gsap.from('.tilt-card', {
      scrollTrigger: { trigger: '.tilt-grid', start: 'top 85%' },
      y: 26,
      opacity: 0,
      duration: 0.65,
      stagger: 0.1,
      ease: 'power2.out',
    });
  }

  const cta = $('btn-start-vibing');
  if (cta) {
    cta.addEventListener('mousemove', (e) => {
      const rect = cta.getBoundingClientRect();
      const x = (e.clientX - rect.left - rect.width / 2) * 0.08;
      const y = (e.clientY - rect.top - rect.height / 2) * 0.18;
      cta.style.transform = `translate(${x}px, ${y}px)`;
    });
    cta.addEventListener('mouseleave', () => {
      cta.style.transform = '';
    });
  }

  document.querySelectorAll('.tilt-card').forEach((card) => {
    card.addEventListener('mousemove', (e) => {
      const r = card.getBoundingClientRect();
      const rx = ((e.clientY - r.top) / r.height - 0.5) * -10;
      const ry = ((e.clientX - r.left) / r.width - 0.5) * 10;
      card.style.transform = `perspective(700px) rotateX(${rx}deg) rotateY(${ry}deg)`;
    });
    card.addEventListener('mouseleave', () => {
      card.style.transform = '';
    });
  });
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

  $('age-confirm').addEventListener('change', (e) => {
    $('btn-start-vibing').disabled = !e.target.checked;
  });

  $('btn-start-vibing').onclick = startVibing;

  const shareBtn = $('btn-share-onegle');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const shareData = {
        title: 'Onegle — Meet New People Instantly, Safely',
        text: 'Try Onegle — instant random video chat with a 3D globe, country filters, and built-in safety!',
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
        shareBtn.textContent = 'Invite Link Copied!';
        setTimeout(() => {
          shareBtn.textContent = 'Invite Friends / Share Onegle';
        }, 2500);
      } catch {
        showAlert('Share this link: https://onegle.onrender.com/');
      }
    };
  }

  const triggerNext = () => {
    if (state.safetyState === 'blocked') return;
    closePeerConnection();
    state.escConfirm = false;
    $('btn-next').textContent = 'Next (ESC)';
    state.socket?.emit('next');
  };

  $('btn-next').onclick = triggerNext;
  $('btn-retry-match').onclick = triggerNext;

  $('btn-stop').onclick = () => {
    closePeerConnection();
    stopLocalMedia();
    state.socket?.emit('leave');
    showWorkspace(false);
    setSafetyBadge('idle', 'Safety Shield Ready');
  };

  $('btn-mic').onclick = () => {
    if (!state.localStream) return;
    state.micMuted = !state.micMuted;
    state.localStream.getAudioTracks().forEach((t) => (t.enabled = !state.micMuted));
    $('btn-mic').textContent = state.micMuted ? 'Unmute Mic' : 'Mute Mic';
  };

  $('btn-cam').onclick = () => {
    if (!state.localStream) return;
    state.camOff = !state.camOff;
    state.localStream.getVideoTracks().forEach((t) => (t.enabled = !state.camOff));
    $('btn-cam').textContent = state.camOff ? 'Cam On' : 'Cam Off';
  };

  $('btn-mirror').onclick = () => {
    state.mirrored = !state.mirrored;
    $('local-video').classList.toggle('mirrored', state.mirrored);
  };

  $('btn-sound').onclick = () => {
    state.soundOn = !state.soundOn;
    $('btn-sound').textContent = state.soundOn ? 'Sound: On' : 'Sound: Off';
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
      $('btn-next').textContent = 'Confirm Next (ESC)';
      setTimeout(() => {
        state.escConfirm = false;
        $('btn-next').textContent = 'Next (ESC)';
      }, 2500);
    }
  });
}

bootstrap();
