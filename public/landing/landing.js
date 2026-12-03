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
