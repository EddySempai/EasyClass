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

let taglineWords = [];

function setupTaglineWords() {
  if (!taglineEl) return;
  const words = taglineEl.textContent.trim().split(/\s+/);
  taglineEl.textContent = '';
  taglineWords = words.map((word, index) => {
    const span = document.createElement('span');
    span.className = 'reveal-word';
    span.textContent = word;
    taglineEl.appendChild(span);
    if (index < words.length - 1) {
      taglineEl.appendChild(document.createTextNode(' '));
    }
    return span;
  });
}

function updateScrollDrivenEffects() {
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const progress = Math.min(1, Math.max(0, window.scrollY / maxScroll));
  document.documentElement.style.setProperty('--scroll-progress', progress.toFixed(4));

  if (taglineEl && taglineWords.length > 0) {
    const rect = taglineEl.getBoundingClientRect();
    const vh = window.innerHeight || 720;
    const startY = vh * 0.9;
    const endY = vh * 0.32;
    const raw = (startY - rect.top) / Math.max(1, startY - endY);
    const clamped = Math.min(1, Math.max(0, raw));
    const total = taglineWords.length;

    for (let i = 0; i < total; i++) {
      const start = (i / total) * 0.85;
      const local = Math.min(1, Math.max(0, (clamped - start) / 0.22));
      const opacity = 0.25 + local * 0.75;
      const offsetY = (1 - local) * 8;
      taglineWords[i].style.setProperty('--word-opacity', opacity.toFixed(3));
      taglineWords[i].style.setProperty('--word-y', `${offsetY.toFixed(1)}px`);
    }
  }
}

function setupScrollObservers() {
  const revealNodes = document.querySelectorAll('.reveal-on-scroll');
  if (!('IntersectionObserver' in window)) {
    revealNodes.forEach((el) => el.classList.add('is-visible'));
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
updateScrollDrivenEffects();
loadApkSizes();
setupInteractiveBackground();

let scrollRafPending = false;
window.addEventListener(
  'scroll',
  () => {
    if (scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(() => {
      scrollRafPending = false;
      updateScrollDrivenEffects();
    });
  },
  { passive: true }
);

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
  let lastScrollY = window.scrollY || 0;
  let smoothScrollProgress = 0;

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
      const depth = 0.45 + Math.random() * 1.15;
      const speed = (0.25 + Math.random() * 0.42) * speedScale * (0.7 + depth * 0.3);
      const angle = Math.random() * Math.PI * 2;
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: 1.2 + depth * 1.4,
        depth,
        alt: Math.random() > 0.35,
      });
    }
  }

  function lerpChannel(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function getScrollPalette(p) {
    // Shift smoothly with scroll: sky blue -> indigo -> cyan-teal
    if (p < 0.5) {
      const t = p * 2;
      return {
        primary: `${lerpChannel(56, 99, t)}, ${lerpChannel(189, 102, t)}, ${lerpChannel(248, 241, t)}`,
        secondary: `${lerpChannel(37, 56, t)}, ${lerpChannel(99, 189, t)}, ${lerpChannel(235, 248, t)}`,
      };
    }
    const t = (p - 0.5) * 2;
    return {
      primary: `${lerpChannel(99, 45, t)}, ${lerpChannel(102, 212, t)}, ${lerpChannel(241, 191, t)}`,
      secondary: `${lerpChannel(56, 34, t)}, ${lerpChannel(189, 211, t)}, ${lerpChannel(248, 238, t)}`,
    };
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

    const curScrollY = window.scrollY || 0;
    const scrollDelta = curScrollY - lastScrollY;
    lastScrollY = curScrollY;

    const maxScroll = Math.max(1, document.documentElement.scrollHeight - height);
    const targetProgress = Math.min(1, Math.max(0, curScrollY / maxScroll));

    if (advance) {
      pointer.smoothX += (pointer.x - pointer.smoothX) * 0.12;
      pointer.smoothY += (pointer.y - pointer.smoothY) * 0.12;
      smoothScrollProgress += (targetProgress - smoothScrollProgress) * 0.1;
    } else {
      smoothScrollProgress = targetProgress;
    }

    const palette = getScrollPalette(smoothScrollProgress);

    // Mouse + scroll reactive atmospheric spotlight
    const glowRadius = Math.min(width, height) * 0.56;
    const glow = ctx.createRadialGradient(
      pointer.smoothX,
      pointer.smoothY,
      0,
      pointer.smoothX,
      pointer.smoothY,
      glowRadius
    );
    glow.addColorStop(0, `rgba(${palette.primary}, ${pointer.active ? 0.28 : 0.19})`);
    glow.addColorStop(0.45, `rgba(${palette.secondary}, 0.11)`);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Secondary ambient orb drifting vertically as the user scrolls
    const orbX = width * (0.78 - smoothScrollProgress * 0.32) - pointer.smoothX * 0.18;
    const orbY = height * (0.78 - smoothScrollProgress * 0.45) - pointer.smoothY * 0.12;
    const orb = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, glowRadius * 0.85);
    orb.addColorStop(0, `rgba(${palette.secondary}, 0.16)`);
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
      ctx.strokeStyle = `rgba(${palette.primary}, ${p.alpha.toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const linkDist = 135;
    const mouseDist = 190;

    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      if (advance) {
        a.x += a.vx;
        // Parallax scroll shift across depth layers
        a.y += a.vy - scrollDelta * a.depth * 0.38;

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
        while (a.y < -16) a.y += height + 32;
        while (a.y > height + 16) a.y -= height + 32;
      }

      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < linkDist) {
          const alpha = (1 - dist / linkDist) * 0.34;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = `rgba(${palette.secondary}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      const distMouse = Math.hypot(a.x - pointer.smoothX, a.y - pointer.smoothY);
      const nearMouse = distMouse < mouseDist;
      if (nearMouse && pointer.active) {
        const lineAlpha = (1 - distMouse / mouseDist) * 0.62;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(pointer.smoothX, pointer.smoothY);
        ctx.strokeStyle = `rgba(${palette.primary}, ${lineAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      const dotAlpha = nearMouse ? 0.96 : 0.62;
      const dotRadius = nearMouse ? a.r * 1.55 : a.r;
      const hue = a.alt ? palette.primary : palette.secondary;
      ctx.beginPath();
      ctx.arc(a.x, a.y, dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${hue}, ${dotAlpha})`;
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
