import { computeStageTransform } from '/shared/tv-math.js';
import { createRoomSocket } from '/shared/ws-client.js';
import { FILTER_CSS, renderOverlayCanvas } from '/shared/canvas-overlay.js';

const params = new URLSearchParams(window.location.search);
const room = params.get('room') || 'mama';
const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const el = {
  stage: document.getElementById('tv-stage'),
  video: document.getElementById('tv-video'),
  universalCanvas: document.getElementById('tv-universal-canvas'),
  freezeCanvas: document.getElementById('tv-freeze-canvas'),
  annotationCanvas: document.getElementById('tv-annotation-canvas'),
  blankScreen: document.getElementById('tv-blank-screen'),
  waitingScreen: document.getElementById('waiting-screen'),
  roomLabel: document.getElementById('tv-room-label'),
  camUrlCode: document.getElementById('cam-url-code'),
  waitingQrImg: document.getElementById('waiting-qr-img'),
  connStatus: document.getElementById('tv-conn-status'),
  btnFullscreen: document.getElementById('btn-tv-fullscreen'),
  btnReconnect: document.getElementById('btn-tv-reconnect'),
  btnCornerFs: document.getElementById('btn-corner-fs'),
};

let tvState = {
  rotation: 0,
  mirror: false,
  fitMode: 'cover',
  zoom: 1,
  digitalZoom: 1,
  panX: 0,
  panY: 0,
  frozen: false,
  blank: false,
  filter: 'normal',
  streamMode: 'auto',
};

let hasBroadcaster = false;
let receivingVideo = false;
let usingUniversal = false;
let pc = null;
let pendingCandidates = [];
let fallbackTimer = null;
let strokes = [];
let laser = { active: false, x: 0.5, y: 0.5 };
let cornerHideTimer = null;
let socket = null;
let decodingFrame = false;
let pendingFrame = null;

el.roomLabel.textContent = room;

async function loadQrInfo() {
  try {
    const res = await fetch('/api/info');
    if (!res.ok) return;
    const info = await res.json();
    const baseCam =
      info.mode === 'cloud'
        ? `${window.location.origin}/cam`
        : `https://${info.primaryIp}:${info.httpsPort}/cam`;
    const camUrl = `${baseCam}?auto=1&room=${encodeURIComponent(room)}`;
    el.camUrlCode.textContent = camUrl;
    el.waitingQrImg.src = `/api/qr?text=${encodeURIComponent(camUrl)}`;
  } catch {
    const fallback = `${window.location.origin}/cam?auto=1&room=${encodeURIComponent(room)}`;
    el.camUrlCode.textContent = fallback;
    el.waitingQrImg.src = `/api/qr?text=${encodeURIComponent(fallback)}`;
  }
}

function getSourceDimensions() {
  if (usingUniversal && el.universalCanvas.width > 0 && el.universalCanvas.height > 0) {
    return { w: el.universalCanvas.width, h: el.universalCanvas.height };
  }
  return {
    w: el.video.videoWidth || 1280,
    h: el.video.videoHeight || 720,
  };
}

function applyTvTransform() {
  const stageW = window.innerWidth || 1920;
  const stageH = window.innerHeight || 1080;
  const { w: videoW, h: videoH } = getSourceDimensions();
  const zoom = tvState.digitalZoom || tvState.zoom || 1;

  const t = computeStageTransform({
    videoW,
    videoH,
    stageW,
    stageH,
    rotation: tvState.rotation,
    mirror: tvState.mirror,
    fitMode: tvState.fitMode,
    zoom,
    panX: tvState.panX,
    panY: tvState.panY,
  });

  for (const target of [el.video, el.universalCanvas, el.freezeCanvas]) {
    target.style.width = `${videoW}px`;
    target.style.height = `${videoH}px`;
    target.style.transform = t.cssTransform;
  }

  el.stage.style.setProperty('--video-filter', FILTER_CSS[tvState.filter] || 'none');
  el.blankScreen.hidden = !tvState.blank;
  el.waitingScreen.hidden = receivingVideo;
  el.video.hidden = usingUniversal;
  el.universalCanvas.hidden = !usingUniversal;

  renderOverlayCanvas(el.annotationCanvas, { strokes, laser });
}

function updateFreezeOverlay() {
  if (!tvState.frozen) {
    el.freezeCanvas.hidden = true;
    return;
  }

  const source = usingUniversal ? el.universalCanvas : el.video;
  const { w, h } = getSourceDimensions();
  if (!w || !h) return;

  el.freezeCanvas.width = w;
  el.freezeCanvas.height = h;
  const ctx = el.freezeCanvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  el.freezeCanvas.hidden = false;
  applyTvTransform();
}

function applyIncomingState(nextState = {}) {
  const prevFrozen = tvState.frozen;
  const prevStreamMode = tvState.streamMode;
  Object.assign(tvState, nextState);
  if (prevFrozen !== tvState.frozen) {
    updateFreezeOverlay();
  }
  if (prevStreamMode !== tvState.streamMode) {
    if (tvState.streamMode === 'universal') {
      socket?.sendJson({ type: 'request-fallback' });
    } else if (el.video.srcObject && el.video.videoWidth > 0) {
      usingUniversal = false;
    }
  }
  applyTvTransform();
}

function closePeer() {
  clearTimeout(fallbackTimer);
  fallbackTimer = null;
  pendingCandidates = [];
  if (pc) {
    pc.close();
    pc = null;
  }
  el.video.srcObject = null;
}

function scheduleFallbackCheck() {
  clearTimeout(fallbackTimer);
  if (tvState.streamMode === 'universal') {
    socket?.sendJson({ type: 'request-fallback' });
    return;
  }
  if (tvState.streamMode === 'webrtc') return;

  fallbackTimer = setTimeout(() => {
    if (!receivingVideo || (!usingUniversal && el.video.videoWidth === 0)) {
      socket?.sendJson({ type: 'request-fallback' });
    }
  }, 5000);
}

async function handleWebRtcOffer(sdp) {
  closePeer();
  usingUniversal = false;
  pc = new RTCPeerConnection(RTC_CONFIG);

  pc.ontrack = (event) => {
    const stream = event.streams[0] || new MediaStream([event.track]);
    el.video.srcObject = stream;
    el.video.play().catch(() => undefined);
    receivingVideo = true;
    usingUniversal = false;
    clearTimeout(fallbackTimer);
    applyTvTransform();
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket?.sendJson({ type: 'webrtc-ice', candidate: event.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) {
      if (tvState.streamMode !== 'webrtc') {
        socket?.sendJson({ type: 'request-fallback' });
      }
    }
  };

  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  while (pendingCandidates.length > 0) {
    const cand = pendingCandidates.shift();
    await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
  }
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket?.sendJson({ type: 'webrtc-answer', sdp: pc.localDescription });
  scheduleFallbackCheck();
}

async function drawUniversalPacket(buffer) {
  const view = new Uint8Array(buffer);
  if (view.length < 2 || view[0] !== 0x01) return;
  if (tvState.frozen && receivingVideo) return;

  if (decodingFrame) {
    pendingFrame = buffer;
    return;
  }
  decodingFrame = true;

  try {
    const blob = new Blob([view.subarray(1)], { type: 'image/jpeg' });
    let w = 0;
    let h = 0;
    const ctx = el.universalCanvas.getContext('2d', { alpha: false });

    if ('createImageBitmap' in window) {
      const bitmap = await createImageBitmap(blob);
      w = bitmap.width;
      h = bitmap.height;
      if (el.universalCanvas.width !== w || el.universalCanvas.height !== h) {
        el.universalCanvas.width = w;
        el.universalCanvas.height = h;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
    } else {
      const url = URL.createObjectURL(blob);
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          if (el.universalCanvas.width !== img.width || el.universalCanvas.height !== img.height) {
            el.universalCanvas.width = img.width;
            el.universalCanvas.height = img.height;
          }
          ctx.drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          resolve();
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject();
        };
        img.src = url;
      });
    }

    usingUniversal = true;
    receivingVideo = true;
    clearTimeout(fallbackTimer);
    applyTvTransform();
  } catch {
    // ignore corrupted frame
  } finally {
    decodingFrame = false;
    if (pendingFrame) {
      const next = pendingFrame;
      pendingFrame = null;
      drawUniversalPacket(next);
    }
  }
}

function reportTvAspect() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  socket?.sendJson({ type: 'viewer-meta', aspect });
}

function handleRoomClosed() {
  hasBroadcaster = false;
  receivingVideo = false;
  usingUniversal = false;
  closePeer();
  el.freezeCanvas.hidden = true;
  el.btnReconnect.hidden = false;
  el.connStatus.textContent = 'La sala fue cerrada. Pulsa "Reconectar sala" cuando inicie la clase.';
  applyTvTransform();
}

function connect() {
  socket?.close();
  el.btnReconnect.hidden = true;
  socket = createRoomSocket({
    role: 'viewer',
    room,
    onOpen: () => {
      el.connStatus.textContent = 'Conectado al servidor. Esperando celular...';
      reportTvAspect();
    },
    onClose: (event) => {
      if (event?.code === 4002) {
        handleRoomClosed();
        return;
      }
      el.connStatus.textContent = 'Reconectando con el servidor...';
    },
    onJson: async (msg) => {
      switch (msg.type) {
        case 'room-closed': {
          handleRoomClosed();
          break;
        }
        case 'welcome': {
          hasBroadcaster = Boolean(msg.hasBroadcaster);
          strokes = msg.strokes || [];
          applyIncomingState(msg.state || {});
          el.connStatus.textContent = hasBroadcaster
            ? 'Celular detectado, iniciando imagen...'
            : 'Esperando que el celular entre a la cámara...';
          if (hasBroadcaster) {
            scheduleFallbackCheck();
          }
          break;
        }
        case 'broadcaster-online': {
          hasBroadcaster = true;
          strokes = msg.strokes || [];
          applyIncomingState(msg.state || {});
          el.connStatus.textContent = 'Celular conectado, recibiendo video...';
          scheduleFallbackCheck();
          break;
        }
        case 'broadcaster-offline': {
          hasBroadcaster = false;
          receivingVideo = false;
          usingUniversal = false;
          closePeer();
          el.freezeCanvas.hidden = true;
          el.connStatus.textContent = 'Celular desconectado. Esperando reconexión...';
          applyTvTransform();
          break;
        }
        case 'state-update': {
          applyIncomingState(msg.state || {});
          break;
        }
        case 'webrtc-offer': {
          if (msg.sdp) {
            await handleWebRtcOffer(msg.sdp);
          }
          break;
        }
        case 'webrtc-ice': {
          if (pc && msg.candidate) {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => undefined);
            } else {
              pendingCandidates.push(msg.candidate);
            }
          }
          break;
        }
        case 'laser': {
          laser = { active: Boolean(msg.active), x: msg.x || 0, y: msg.y || 0 };
          renderOverlayCanvas(el.annotationCanvas, { strokes, laser });
          break;
        }
        case 'draw-stroke': {
          if (msg.stroke) {
            const idx = strokes.findIndex((s) => s.id === msg.stroke.id);
            if (idx >= 0) strokes[idx] = msg.stroke;
            else strokes.push(msg.stroke);
            renderOverlayCanvas(el.annotationCanvas, { strokes, laser });
          }
          break;
        }
        case 'draw-sync': {
          strokes = msg.strokes || [];
          renderOverlayCanvas(el.annotationCanvas, { strokes, laser });
          break;
        }
      }
    },
    onBinary: (buf) => {
      drawUniversalPacket(buf);
    },
  });
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    // Some Smart TV browsers restrict fullscreen API
  }
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    await navigator.wakeLock.request('screen');
  } catch {
    // Optional wake lock
  }
}

function revealCornerButtonBriefly() {
  if (!receivingVideo || document.fullscreenElement) {
    el.btnCornerFs.hidden = true;
    return;
  }
  el.btnCornerFs.hidden = false;
  clearTimeout(cornerHideTimer);
  cornerHideTimer = setTimeout(() => {
    el.btnCornerFs.hidden = true;
  }, 2500);
}

el.video.addEventListener('loadedmetadata', () => {
  receivingVideo = true;
  applyTvTransform();
});
el.video.addEventListener('loadeddata', () => {
  if (tvState.frozen) {
    updateFreezeOverlay();
  }
});
el.video.addEventListener('resize', applyTvTransform);

window.addEventListener('resize', () => {
  applyTvTransform();
  reportTvAspect();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'f' || e.key === 'F' || (!receivingVideo && (e.key === 'Enter' || e.key === ' '))) {
    toggleFullscreen();
  }
});

document.addEventListener('mousemove', revealCornerButtonBriefly);
el.btnFullscreen.addEventListener('click', toggleFullscreen);
el.btnReconnect.addEventListener('click', connect);
el.btnCornerFs.addEventListener('click', toggleFullscreen);

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) {
    el.btnCornerFs.hidden = true;
  }
  applyTvTransform();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestWakeLock();
    applyTvTransform();
  }
});

loadQrInfo();
requestWakeLock();
connect();
applyTvTransform();
