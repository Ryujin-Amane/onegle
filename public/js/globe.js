import * as THREE from '/vendor/three/three.module.js';

const FLAGS = ['🇺🇸', '🇧🇷', '🇯🇵', '🇩🇪', '🇮🇳', '🇬🇧', '🇨🇦', '🇫🇷', '🇰🇷', '🇦🇺'];

function createFlagTexture(emoji) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = '82px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 64, 68);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export function initHeroGlobe(canvas) {
  if (!canvas) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isSmallDevice = window.innerWidth < 768 || (navigator.hardwareConcurrency || 4) <= 2;
  if (reducedMotion || isSmallDevice) {
    return; // Lightweight fallback on weak/mobile devices
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch {
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    50,
    canvas.clientWidth / Math.max(canvas.clientHeight, 1),
    0.1,
    100
  );
  camera.position.z = 5.4;

  const group = new THREE.Group();
  scene.add(group);

  // Particle Globe
  const count = 1400;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const violet = new THREE.Color('#8b5cf6');
  const cyan = new THREE.Color('#06b6d4');

  for (let i = 0; i < count; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / count);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const r = 1.85;

    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = r * Math.cos(phi);

    const mix = cyan.clone().lerp(violet, (Math.sin(theta) + 1) * 0.5);
    colors[i * 3] = mix.r;
    colors[i * 3 + 1] = mix.g;
    colors[i * 3 + 2] = mix.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.042,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
  });
  const points = new THREE.Points(geo, mat);
  group.add(points);

  // Orbiting country flags
  const flagSprites = FLAGS.map((flag, idx) => {
    const spriteMat = new THREE.SpriteMaterial({
      map: createFlagTexture(flag),
      transparent: true,
      opacity: 0.92,
    });
    const sprite = new THREE.Sprite(spriteMat);
    const angle = (idx / FLAGS.length) * Math.PI * 2;
    const radius = 2.45 + (idx % 3) * 0.28;
    const tilt = ((idx % 4) - 1.5) * 0.42;
    sprite.position.set(Math.cos(angle) * radius, tilt, Math.sin(angle) * radius);
    sprite.scale.set(0.38, 0.38, 0.38);
    group.add(sprite);
    return { sprite, angle, radius, tilt, speed: 0.16 + (idx % 3) * 0.05 };
  });

  let mouseX = 0;
  let mouseY = 0;
  window.addEventListener(
    'mousemove',
    (e) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 0.7;
      mouseY = (e.clientY / window.innerHeight - 0.5) * 0.45;
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  });

  const startTime = performance.now();
  const animate = () => {
    requestAnimationFrame(animate);
    const t = (performance.now() - startTime) * 0.001;

    points.rotation.y = t * 0.12;
    group.rotation.y += (mouseX - group.rotation.y) * 0.04;
    group.rotation.x += (mouseY - group.rotation.x) * 0.04;

    for (const item of flagSprites) {
      const a = item.angle + t * item.speed;
      item.sprite.position.x = Math.cos(a) * item.radius;
      item.sprite.position.z = Math.sin(a) * item.radius;
      item.sprite.position.y = item.tilt + Math.sin(t * 1.4 + item.angle) * 0.12;
    }

    renderer.render(scene, camera);
  };

  animate();
}
