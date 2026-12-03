import { installDialogLightDismissFallback } from '/shared/canvas-overlay.js';

const navToggle = document.getElementById('nav-toggle');
const mobileMenu = document.getElementById('mobile-menu');
const btnBefore = document.getElementById('btn-view-before');
const btnAfter = document.getElementById('btn-view-after');
const showcaseGrid = document.getElementById('showcase-grid');
const showcaseCaption = document.getElementById('showcase-caption');
const taglineEl = document.getElementById('tagline-reveal');
const btnLegal = document.getElementById('btn-legal');
const legalDialog = document.getElementById('legal-dialog');
const bgCanvas = document.getElementById('bg-canvas');
const btnBgMotion = document.getElementById('btn-bg-motion');
const dlPhoneApk = document.getElementById('dl-phone-apk');
const dlTvApk = document.getElementById('dl-tv-apk');
const dlPhoneSize = document.getElementById('dl-phone-size');
const dlTvSize = document.getElementById('dl-tv-size');

function setupTaglineWords() {
  if (!taglineEl) return;
  const words = taglineEl.textContent.trim().split(/\s+/);
  taglineEl.textContent = '';
  words.forEach((word, index) => {
    const span = document.createElement('span');
    span.className = 'reveal-word';
    span.style.setProperty('--w-delay', `${index * 65}ms`);
    span.textContent = word;
    taglineEl.appendChild(span);
    if (index < words.length - 1) {
      taglineEl.appendChild(document.createTextNode(' '));
    }
  });
}

function setupScrollObservers() {
  const revealNodes = document.querySelectorAll('.reveal-on-scroll');
  if (!('IntersectionObserver' in window)) {
    revealNodes.forEach((el) => el.classList.add('is-visible'));
    taglineEl?.classList.add('is-visible');
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.14, rootMargin: '0px 0px -32px 0px' }
  );

  for (const node of revealNodes) {
    observer.observe(node);
  }
  if (taglineEl) {
    observer.observe(taglineEl);
  }
}

function setMobileMenuOpen(open) {
  navToggle.classList.toggle('is-open', open);
  navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    mobileMenu.hidden = false;
    mobileMenu.classList.add('is-opening');
    mobileMenu.classList.remove('is-open');
    requestAnimationFrame(() => {
      mobileMenu.classList.remove('is-opening');
      mobileMenu.classList.add('is-open');
    });
  } else {
    mobileMenu.classList.remove('is-open', 'is-opening');
    mobileMenu.hidden = true;
  }
}

function setShowcaseMode(mode) {
  const isBefore = mode === 'before';
  showcaseGrid.classList.toggle('is-before', isBefore);
  btnBefore.classList.toggle('active', isBefore);
  btnAfter.classList.toggle('active', !isBefore);
  showcaseCaption.textContent = isBefore
    ? 'Otras apps: imagen girada con barras negras y botones en el televisor'
    : 'Vista actual: horizontal completo en el TV';
}

async function loadApkSizes() {
  try {
    const res = await fetch('/api/info');
    if (!res.ok) return;
    const info = await res.json();
    const apks = info.apks || {};
    if (apks.phone?.available && dlPhoneSize) {
      dlPhoneSize.textContent = `(${(apks.phone.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`;
    }
    if (apks.tv?.available && dlTvSize) {
      dlTvSize.textContent = `(${(apks.tv.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`;
    }
    if (apks.phone && !apks.phone.available && dlPhoneApk) {
      dlPhoneApk.setAttribute('aria-disabled', 'true');
    }
    if (apks.tv && !apks.tv.available && dlTvApk) {
      dlTvApk.setAttribute('aria-disabled', 'true');
    }
  } catch {
    // Ignore transient network check errors
  }
}

navToggle?.addEventListener('click', () => {
  const next = !navToggle.classList.contains('is-open');
  setMobileMenuOpen(next);
});

for (const link of document.querySelectorAll('.mobile-nav-link')) {
  link.addEventListener('click', () => setMobileMenuOpen(false));
}

btnBefore?.addEventListener('click', () => setShowcaseMode('before'));
btnAfter?.addEventListener('click', () => setShowcaseMode('after'));

btnLegal?.addEventListener('click', () => legalDialog.showModal());
legalDialog?.addEventListener('close', () => {
  legalDialog.returnValue = '';
});

installDialogLightDismissFallback();
setupTaglineWords();
setupScrollObservers();
loadApkSizes();
setupInteractiveBackground();

function setupInteractiveBackground() {
  if (!bgCanvas) return;
  const ctx = bgCanvas.getContext('2d');
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const speedScale = prefersReduced ? 0.35 : 1;
  let running = true;
  let rafId = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;

  const pointer = {
    x: window.innerWidth * 0.5,
    y: window.innerHeight * 0.35,
    smoothX: window.innerWidth * 0.5,
    smoothY: window.innerHeight * 0.35,
    active: false,
  };

  const pulses = [];
  const particles = [];

  function initParticles() {
    particles.length = 0;
    const area = width * height;
    const count = Math.max(36, Math.min(88, Math.round(area / 18000)));
    for (let i = 0; i < count; i++) {
      const speed = (0.25 + Math.random() * 0.42) * speedScale;
      const angle = Math.random() * Math.PI * 2;
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: 1.4 + Math.random() * 1.9,
        hue: Math.random() > 0.35 ? '56, 189, 248' : '59, 130, 246',
      });
    }
  }

  function resize() {
    width = window.innerWidth || 1280;
    height = window.innerHeight || 720;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    bgCanvas.width = Math.round(width * dpr);
    bgCanvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    initParticles();
    drawFrame(false);
  }

  function drawFrame(advance) {
    ctx.clearRect(0, 0, width, height);

    if (advance) {
      pointer.smoothX += (pointer.x - pointer.smoothX) * 0.12;
      pointer.smoothY += (pointer.y - pointer.smoothY) * 0.12;
    }

    // Mouse-reactive atmospheric spotlight
    const glowRadius = Math.min(width, height) * 0.56;
    const glow = ctx.createRadialGradient(
      pointer.smoothX,
      pointer.smoothY,
      0,
      pointer.smoothX,
      pointer.smoothY,
      glowRadius
    );
    glow.addColorStop(0, pointer.active ? 'rgba(56, 189, 248, 0.28)' : 'rgba(37, 99, 235, 0.18)');
    glow.addColorStop(0.45, 'rgba(37, 99, 235, 0.11)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Subtle secondary ambient orb drifting opposite to the cursor
    const orbX = width - pointer.smoothX * 0.45;
    const orbY = height * 0.72 - pointer.smoothY * 0.25;
    const orb = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, glowRadius * 0.85);
    orb.addColorStop(0, 'rgba(59, 130, 246, 0.15)');
    orb.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, width, height);

    // Expanding click ripples
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.radius += 5.5;
      p.alpha *= 0.955;
      if (p.alpha < 0.015) {
        pulses.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(56, 189, 248, ${p.alpha.toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const linkDist = 135;
    const mouseDist = 190;

    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      if (advance) {
        a.x += a.vx;
        a.y += a.vy;

        // Interactive cursor force (gentle attraction + soft orbital push when very close)
        const dxm = pointer.smoothX - a.x;
        const dym = pointer.smoothY - a.y;
        const dm = Math.hypot(dxm, dym);
        if (dm > 1 && dm < mouseDist) {
          const strength = (1 - dm / mouseDist) * 0.045;
          if (dm < 55) {
            a.x -= (dxm / dm) * strength * 22;
            a.y -= (dym / dm) * strength * 22;
          } else {
            a.x += (dxm / dm) * strength * 10;
            a.y += (dym / dm) * strength * 10;
          }
        }

        if (a.x < -16) a.x = width + 16;
        else if (a.x > width + 16) a.x = -16;
        if (a.y < -16) a.y = height + 16;
        else if (a.y > height + 16) a.y = -16;
      }

      // Connect nearby particles
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < linkDist) {
          const alpha = (1 - dist / linkDist) * 0.34;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = `rgba(96, 165, 250, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Connect particles directly to the mouse cursor
      const distMouse = Math.hypot(a.x - pointer.smoothX, a.y - pointer.smoothY);
      const nearMouse = distMouse < mouseDist;
      if (nearMouse && pointer.active) {
        const lineAlpha = (1 - distMouse / mouseDist) * 0.62;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(pointer.smoothX, pointer.smoothY);
        ctx.strokeStyle = `rgba(56, 189, 248, ${lineAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      const dotAlpha = nearMouse ? 0.96 : 0.62;
      const dotRadius = nearMouse ? a.r * 1.55 : a.r;
      ctx.beginPath();
      ctx.arc(a.x, a.y, dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${a.hue}, ${dotAlpha})`;
      ctx.fill();
    }
  }

  function tick() {
    if (!running || document.visibilityState === 'hidden') {
      rafId = 0;
      return;
    }
    drawFrame(true);
    rafId = requestAnimationFrame(tick);
  }

  function updateMotionLabel() {
    if (btnBgMotion) {
      btnBgMotion.textContent = running ? 'Pausar fondo' : 'Animar fondo';
    }
  }

  window.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    if (!running) {
      pointer.smoothX = pointer.x;
      pointer.smoothY = pointer.y;
      drawFrame(false);
    }
  });

  window.addEventListener('pointerdown', (e) => {
    if (e.target === document.body || e.target.closest('section')) {
      pulses.push({ x: e.clientX, y: e.clientY, radius: 8, alpha: 0.42 });
      if (!running) drawFrame(false);
    }
  });

  window.addEventListener('pointerleave', () => {
    pointer.active = false;
  });

  window.addEventListener('resize', resize);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && running && !rafId) {
      rafId = requestAnimationFrame(tick);
    }
  });

  btnBgMotion?.addEventListener('click', () => {
    running = !running;
    updateMotionLabel();
    if (running && !rafId) {
      rafId = requestAnimationFrame(tick);
    }
  });

  updateMotionLabel();
  resize();
  if (running) {
    rafId = requestAnimationFrame(tick);
  }
}
