import { computeStageTransform, clientPointToNormalized, normalizeRotation, clamp } from '/shared/tv-math.js';
import { createRoomSocket } from '/shared/ws-client.js';
import { FILTER_CSS, renderOverlayCanvas, installDialogLightDismissFallback } from '/shared/canvas-overlay.js';

const STORAGE_KEY = 'camaraTv_settings_v1';
const FILTER_ORDER = ['normal', 'whiteboard', 'high-contrast'];
const FILTER_LABELS = {
  normal: 'Normal',
  whiteboard: 'Pizarra',
  'high-contrast': 'Alto contr.',
};

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const urlParams = new URLSearchParams(window.location.search);
const saved = loadSavedSettings();

const appState = {
  room: urlParams.get('room') || saved.room || 'mama',
  easyMode: urlParams.has('facil') ? urlParams.get('facil') !== '0' : Boolean(saved.easyMode ?? false),
  autoStart: urlParams.has('auto') ? urlParams.get('auto') !== '0' : saved.autoStart ?? true,
  facingMode: saved.facingMode || 'environment',
  selectedDeviceId: saved.selectedDeviceId || '',
  rotation: normalizeRotation(saved.rotation ?? 0),
  mirror: Boolean(saved.mirror ?? false),
  fitMode: saved.fitMode === 'contain' ? 'contain' : 'cover',
  zoom: clamp(Number(saved.zoom) || 1, 1, 4),
  panX: clamp(Number(saved.panX) || 0, -1, 1),
  panY: clamp(Number(saved.panY) || 0, -1, 1),
  frozen: false,
  blank: false,
  filter: FILTER_ORDER.includes(saved.filter) ? saved.filter : 'normal',
  streamMode: ['auto', 'webrtc', 'universal'].includes(saved.streamMode) ? saved.streamMode : 'auto',
  tvAspect: 16 / 9,
  torch: false,
};

const el = {
  app: document.getElementById('app'),
  liveDot: document.getElementById('live-dot'),
  statusLine: document.getElementById('status-line'),
  tvBadge: document.getElementById('tv-badge'),
  tvStage: document.getElementById('tv-stage'),
  previewVideo: document.getElementById('preview-video'),
  freezeCanvas: document.getElementById('freeze-canvas'),
  annotationCanvas: document.getElementById('annotation-canvas'),
  blankOverlay: document.getElementById('blank-overlay'),
  startOverlay: document.getElementById('start-overlay'),
  startMessage: document.getElementById('start-message'),
  btnStartCam: document.getElementById('btn-start-cam'),
  btnUnblank: document.getElementById('btn-unblank'),
  badgeFrozen: document.getElementById('badge-frozen'),
  badgeRot: document.getElementById('badge-rot'),
  drawOptions: document.getElementById('draw-options'),
  btnUndoDraw: document.getElementById('btn-undo-draw'),
  btnClearDraw: document.getElementById('btn-clear-draw'),
  zoomSlider: document.getElementById('zoom-slider'),
  zoomVal: document.getElementById('zoom-val'),
  btnRotate: document.getElementById('btn-rotate'),
  subRotate: document.getElementById('sub-rotate'),
  btnFit: document.getElementById('btn-fit'),
  titleFit: document.getElementById('title-fit'),
  subFit: document.getElementById('sub-fit'),
  btnFreeze: document.getElementById('btn-freeze'),
  subFreeze: document.getElementById('sub-freeze'),
  btnBlank: document.getElementById('btn-blank'),
  subBlank: document.getElementById('sub-blank'),
  btnSwitchCam: document.getElementById('btn-switch-cam'),
  subCam: document.getElementById('sub-cam'),
  btnTorch: document.getElementById('btn-torch'),
  subTorch: document.getElementById('sub-torch'),
  btnMirror: document.getElementById('btn-mirror'),
  subMirror: document.getElementById('sub-mirror'),
  btnFilter: document.getElementById('btn-filter'),
  subFilter: document.getElementById('sub-filter'),
  btnHideUi: document.getElementById('btn-hide-ui'),
  btnStopExit: document.getElementById('btn-stop-exit'),
  btnShowUi: document.getElementById('btn-show-ui'),
  btnTvInfo: document.getElementById('btn-tv-info'),
  btnSettings: document.getElementById('btn-settings'),
  tvDialog: document.getElementById('tv-dialog'),
  tvUrlText: document.getElementById('tv-url-text'),
  tvQrImg: document.getElementById('tv-qr-img'),
  btnCopyTvUrl: document.getElementById('btn-copy-tv-url'),
  roomInput: document.getElementById('room-input'),
  btnChangeRoom: document.getElementById('btn-change-room'),
  settingsDialog: document.getElementById('settings-dialog'),
  cameraSelect: document.getElementById('camera-select'),
  streamModeSelect: document.getElementById('stream-mode-select'),
  chkAutoStart: document.getElementById('chk-auto-start'),
  btnFullscreenPhone: document.getElementById('btn-fullscreen-phone'),
  btnResetFrame: document.getElementById('btn-reset-frame'),
  btnCloseRoomModal: document.getElementById('btn-close-room-modal'),
  certDownloadLink: document.getElementById('cert-download-link'),
  certNoteBlock: document.getElementById('cert-note-block'),
  chkEasyMode: document.getElementById('chk-easy-mode'),
  easyGrid: document.getElementById('easy-grid'),
  btnEasyRotate: document.getElementById('btn-easy-rotate'),
  btnEasyZoom: document.getElementById('btn-easy-zoom'),
  btnEasyFreeze: document.getElementById('btn-easy-freeze'),
  btnEasyHide: document.getElementById('btn-easy-hide'),
  easySubRot: document.getElementById('easy-sub-rot'),
  easySubZoom: document.getElementById('easy-sub-zoom'),
  easySubFreeze: document.getElementById('easy-sub-freeze'),
};

let mediaStream = null;
let videoTrack = null;
let hwZoomRange = null; // { min, max } if sensor zoom supported
let torchSupported = false;
let socket = null;
let viewerCount = 0;
let knownViewerIds = new Set();
let peerConnections = new Map(); // viewerId -> { pc, pendingCandidates }
let universalFallbackRequested = false;
let universalTimer = null;
let universalCanvas = null;
let universalCtx = null;
let universalEncoding = false;
let wakeLock = null;
let serverInfo = null;
let explicitlyStopped = false;
let pausedByBackground = false;
let startCameraPromise = null;

// Interactive tools state
let activeTool = 'pan'; // 'pan' | 'laser' | 'draw'
let drawColor = '#ef4444';
let strokes = [];
let activeStroke = null;
let laserState = { active: false, x: 0.5, y: 0.5 };
let activePointers = new Map();
let panAnchor = null;
let pinchStart = null;
let lastLaserSent = 0;

function loadSavedSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveSettings() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        room: appState.room,
        easyMode: appState.easyMode,
        autoStart: appState.autoStart,
        facingMode: appState.facingMode,
        selectedDeviceId: appState.selectedDeviceId,
        rotation: appState.rotation,
        mirror: appState.mirror,
        fitMode: appState.fitMode,
        zoom: appState.zoom,
        panX: appState.panX,
        panY: appState.panY,
        filter: appState.filter,
        streamMode: appState.streamMode,
      })
    );
  } catch {
    // ignore storage errors
  }
}

function computeDigitalZoom() {
  if (!hwZoomRange) return appState.zoom;
  const hwZoom = clamp(appState.zoom, hwZoomRange.min, hwZoomRange.max);
  return Math.max(1, appState.zoom / hwZoom);
}

function getSyncPatch() {
  return {
    rotation: appState.rotation,
    mirror: appState.mirror,
    fitMode: appState.fitMode,
    zoom: appState.zoom,
    digitalZoom: computeDigitalZoom(),
    panX: appState.panX,
    panY: appState.panY,
    frozen: appState.frozen,
    blank: appState.blank,
    filter: appState.filter,
    streamMode: appState.streamMode,
  };
}

function pushStatePatch(patch) {
  Object.assign(appState, patch);
  const fullPatch = 'zoom' in patch ? { ...patch, digitalZoom: computeDigitalZoom() } : patch;
  saveSettings();
  applyStageTransform();
  updateControlsUi();
  socket?.sendJson({ type: 'state-patch', patch: fullPatch });
}

function applyStageTransform() {
  const rect = el.tvStage.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;

  const videoW = el.previewVideo.videoWidth || 1280;
  const videoH = el.previewVideo.videoHeight || 720;
  const digitalZoom = computeDigitalZoom();

  const transform = computeStageTransform({
    videoW,
    videoH,
    stageW: rect.width,
    stageH: rect.height,
    rotation: appState.rotation,
    mirror: appState.mirror,
    fitMode: appState.fitMode,
    zoom: digitalZoom,
    panX: appState.panX,
    panY: appState.panY,
  });

  for (const target of [el.previewVideo, el.freezeCanvas]) {
    target.style.width = `${videoW}px`;
    target.style.height = `${videoH}px`;
    target.style.transform = transform.cssTransform;
  }

  el.tvStage.style.setProperty('--tv-aspect', String(appState.tvAspect || 16 / 9));
  el.tvStage.style.setProperty('--video-filter', FILTER_CSS[appState.filter] || 'none');
  renderOverlayCanvas(el.annotationCanvas, {
    strokes,
    activeStroke,
    laser: laserState,
  });
}

function updateControlsUi() {
  el.subRotate.textContent = `${appState.rotation}°`;
  el.badgeRot.textContent = `${appState.rotation}°`;
  el.btnRotate.classList.toggle('active', appState.rotation !== 0);

  const isCover = appState.fitMode === 'cover';
  el.titleFit.textContent = isCover ? 'Llenar TV' : 'Ver todo';
  el.subFit.textContent = isCover ? '16:9 ancho total' : 'Sin recorte';
  el.btnFit.classList.toggle('active', isCover);

  el.btnFreeze.classList.toggle('danger-active', appState.frozen);
  el.subFreeze.textContent = appState.frozen ? 'Congelado' : 'En vivo';
  el.badgeFrozen.hidden = !appState.frozen;

  el.btnBlank.classList.toggle('danger-active', appState.blank);
  el.subBlank.textContent = appState.blank ? 'Oculto' : 'Visible';
  el.blankOverlay.hidden = !appState.blank;

  el.subCam.textContent = appState.facingMode === 'user' ? 'Frontal' : 'Trasera';

  el.btnTorch.disabled = !torchSupported;
  el.btnTorch.classList.toggle('active', appState.torch);
  el.subTorch.textContent = torchSupported ? (appState.torch ? 'Encendida' : 'Apagada') : 'No disp.';

  el.btnMirror.classList.toggle('active', appState.mirror);
  el.subMirror.textContent = appState.mirror ? 'Invertido' : 'Normal';

  el.btnFilter.classList.toggle('active', appState.filter !== 'normal');
  el.subFilter.textContent = FILTER_LABELS[appState.filter] || 'Normal';

  el.zoomVal.textContent = `${appState.zoom.toFixed(1)}x`;
  el.zoomSlider.value = String(appState.zoom);
  for (const chip of document.querySelectorAll('.chip[data-zoom]')) {
    chip.classList.toggle('active', Math.abs(Number(chip.dataset.zoom) - appState.zoom) < 0.06);
  }

  el.tvBadge.textContent = `TV: ${viewerCount}`;
  el.streamModeSelect.value = appState.streamMode;
  el.chkAutoStart.checked = appState.autoStart;
  el.chkEasyMode.checked = appState.easyMode;
  el.app.classList.toggle('easy-mode', appState.easyMode);
  el.easyGrid.hidden = !appState.easyMode;
  el.easySubRot.textContent = `${appState.rotation}°`;
  el.easySubZoom.textContent = `${appState.zoom.toFixed(1)}x`;
  el.easySubFreeze.textContent = appState.frozen ? 'Pausada' : 'En vivo';
  el.btnEasyRotate.classList.toggle('active', appState.rotation !== 0);
  el.btnEasyZoom.classList.toggle('active', appState.zoom > 1.05);
  el.btnEasyFreeze.classList.toggle('danger-active', appState.frozen);
  el.roomInput.value = appState.room;
  updateStatusBanner();
}

function updateStatusBanner() {
  const wsOpen = socket?.isOpen();
  const hasCam = Boolean(mediaStream);
  el.liveDot.className = 'live-dot';

  if (!hasCam) {
    el.statusLine.textContent = 'Cámara en espera';
    return;
  }
  if (!wsOpen) {
    const hasP2p = Array.from(peerConnections.values()).some(
      (entry) => entry.pc.connectionState === 'connected' || entry.pc.iceConnectionState === 'connected'
    );
    el.statusLine.textContent = hasP2p
      ? 'Video directo activo (reconectando señal...)'
      : 'Reconectando Wi-Fi...';
    return;
  }
  if (viewerCount > 0) {
    el.liveDot.classList.add('streaming');
    if (appState.easyMode) {
      el.statusLine.textContent = 'Se ve en el televisor (en vivo)';
    } else {
      const modeNote = shouldRunUniversal() ? 'Modo Universal' : 'WebRTC HD';
      el.statusLine.textContent = `Transmitiendo a ${viewerCount} TV (${modeNote})`;
    }
  } else {
    el.liveDot.classList.add('connected');
    el.statusLine.textContent = appState.easyMode
      ? `Listo — esperando que prendas el TV (${appState.room})`
      : `Listo en sala "${appState.room}" — Esperando TV`;
  }
}

async function applyHardwareCameraConstraints() {
  if (!videoTrack) return;
  const caps = typeof videoTrack.getCapabilities === 'function' ? videoTrack.getCapabilities() : {};
  const advanced = {};

  if (caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
    hwZoomRange = { min: caps.zoom.min || 1, max: Math.min(4, caps.zoom.max) };
    advanced.zoom = clamp(appState.zoom, hwZoomRange.min, hwZoomRange.max);
  } else {
    hwZoomRange = null;
  }

  torchSupported = Boolean(caps.torch);
  if (torchSupported) {
    advanced.torch = Boolean(appState.torch);
  } else {
    appState.torch = false;
  }

  if (Object.keys(advanced).length > 0) {
    try {
      await videoTrack.applyConstraints({ advanced: [advanced] });
    } catch {
      // Ignore unsupported dynamic constraint combinations on specific phones
    }
  }
}

function stopCurrentCamera() {
  for (const entry of peerConnections.values()) {
    entry.pc.close();
  }
  peerConnections.clear();
  stopUniversalLoop();

  if (mediaStream) {
    for (const t of mediaStream.getTracks()) t.stop();
  }
  el.previewVideo.srcObject = null;
  mediaStream = null;
  videoTrack = null;
  torchSupported = false;
  hwZoomRange = null;
  el.freezeCanvas.hidden = true;
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => undefined);
    wakeLock = null;
  }
}

function closeAndReleaseCamera(closeRoomOnServer = true, message = 'Transmisión cerrada y cámara liberada.') {
  explicitlyStopped = true;
  pausedByBackground = false;
  stopCurrentCamera();
  releaseWakeLock();

  if (closeRoomOnServer && socket?.isOpen()) {
    socket.sendJson({ type: 'close-room' });
  }
  socket?.close();
  socket = null;
  viewerCount = 0;
  knownViewerIds.clear();

  el.app.classList.remove('ui-hidden');
  el.btnShowUi.hidden = true;
  el.startOverlay.hidden = false;
  el.startMessage.textContent = message;
  el.btnStartCam.textContent = 'Volver a transmitir';
  updateControlsUi();
}

window.__camaraCleanup = () => {
  stopCurrentCamera();
  releaseWakeLock();
  socket?.close();
};

async function populateCameraList() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === 'videoinput');
    el.cameraSelect.innerHTML = '';
    cams.forEach((cam, idx) => {
      const opt = document.createElement('option');
      opt.value = cam.deviceId;
      opt.textContent = cam.label || `Cámara ${idx + 1}`;
      if (videoTrack && videoTrack.getSettings().deviceId === cam.deviceId) {
        opt.selected = true;
      }
      el.cameraSelect.appendChild(opt);
    });
  } catch {
    // ignore enumeration restrictions
  }
}

async function startCamera(explicitDeviceId = '') {
  if (startCameraPromise) return startCameraPromise;
  startCameraPromise = runStartCamera(explicitDeviceId).finally(() => {
    startCameraPromise = null;
  });
  return startCameraPromise;
}

async function acquireStreamWithRetry(videoConstraints, fallbackConstraints) {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
  } catch (err) {
    if (err?.name === 'NotReadableError' || err?.name === 'AbortError') {
      await new Promise((r) => setTimeout(r, 450));
      try {
        return await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      } catch {
        // fall through to permissive constraints
      }
    }
    return await navigator.mediaDevices.getUserMedia({ video: fallbackConstraints, audio: false });
  }
}

async function runStartCamera(explicitDeviceId = '') {
  if (!navigator.mediaDevices?.getUserMedia) {
    el.startOverlay.hidden = false;
    el.startMessage.textContent =
      'Tu navegador bloqueó la cámara porque esta página no está en HTTPS seguro. Abre el enlace HTTPS desde el panel.';
    return;
  }

  explicitlyStopped = false;
  pausedByBackground = false;
  if (!socket || !socket.isOpen()) {
    connectRoom();
  }

  stopCurrentCamera();
  el.startOverlay.hidden = true;
  el.statusLine.textContent = 'Abriendo cámara...';

  const videoConstraints = explicitDeviceId
    ? {
        deviceId: { exact: explicitDeviceId },
        width: { ideal: 1920, min: 960 },
        height: { ideal: 1080, min: 540 },
        aspectRatio: { ideal: 16 / 9 },
        frameRate: { ideal: 30 },
      }
    : {
        facingMode: { ideal: appState.facingMode },
        width: { ideal: 1920, min: 960 },
        height: { ideal: 1080, min: 540 },
        aspectRatio: { ideal: 16 / 9 },
        frameRate: { ideal: 30 },
      };

  const fallbackConstraints = explicitDeviceId
    ? { deviceId: { exact: explicitDeviceId } }
    : { facingMode: appState.facingMode };

  try {
    mediaStream = await acquireStreamWithRetry(videoConstraints, fallbackConstraints);
  } catch (err) {
    el.startOverlay.hidden = false;
    el.btnStartCam.textContent = 'Reintentar cámara';
    if (err?.name === 'NotAllowedError') {
      el.startMessage.textContent =
        'Permiso de cámara denegado. Toca el botón para intentarlo nuevamente y permitir acceso.';
    } else if (err?.name === 'NotReadableError' || err?.name === 'AbortError') {
      el.startMessage.textContent =
        'Otra app (como Chrome o Cámara) está usando el lente en este momento. Ciérrala y toca Reintentar.';
    } else {
      el.startMessage.textContent =
        'No se pudo iniciar la cámara. Verifica que ninguna otra app la esté usando.';
    }
    updateControlsUi();
    return;
  }

  videoTrack = mediaStream.getVideoTracks()[0] || null;
  if (videoTrack) {
    if ('contentHint' in videoTrack) {
      videoTrack.contentHint = 'detail';
    }
    const settings = videoTrack.getSettings();
    if (settings.facingMode === 'user' || settings.facingMode === 'environment') {
      appState.facingMode = settings.facingMode;
    }
    if (settings.deviceId) {
      appState.selectedDeviceId = settings.deviceId;
    }
  }

  el.previewVideo.srcObject = mediaStream;
  await el.previewVideo.play().catch(() => undefined);
  await applyHardwareCameraConstraints();
  await populateCameraList();
  requestWakeLock();

  applyStageTransform();
  updateControlsUi();
  socket?.sendJson({ type: 'state-patch', patch: getSyncPatch() });
  for (const vid of knownViewerIds) {
    createOfferForViewer(vid);
  }
  syncStreamingTransport();
}

function captureFrozenFrameOnPhone() {
  const vw = el.previewVideo.videoWidth;
  const vh = el.previewVideo.videoHeight;
  if (!vw || !vh) return;
  el.freezeCanvas.width = vw;
  el.freezeCanvas.height = vh;
  const ctx = el.freezeCanvas.getContext('2d');
  ctx.drawImage(el.previewVideo, 0, 0, vw, vh);
  el.freezeCanvas.hidden = false;
  applyStageTransform();
}

function toggleFreeze() {
  const next = !appState.frozen;
  if (next) {
    captureFrozenFrameOnPhone();
  } else {
    el.freezeCanvas.hidden = true;
  }
  pushStatePatch({ frozen: next });
}

// --- WebRTC Broadcaster ---

async function createOfferForViewer(viewerId) {
  if (!mediaStream || !videoTrack) return;
  const existing = peerConnections.get(viewerId);
  if (existing) existing.pc.close();

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const entry = { pc, pendingCandidates: [] };
  peerConnections.set(viewerId, entry);

  const sender = pc.addTrack(videoTrack, mediaStream);
  try {
    const params = sender.getParameters();
    params.degradationPreference = 'maintain-resolution';
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = 4_500_000;
    await sender.setParameters(params);
  } catch {
    // Some mobile browsers ignore optional bitrate parameters
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket?.sendJson({
        type: 'webrtc-ice',
        viewerId,
        candidate: event.candidate,
      });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      universalFallbackRequested = true;
      syncStreamingTransport();
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket?.sendJson({
    type: 'webrtc-offer',
    viewerId,
    sdp: pc.localDescription,
  });
}

function shouldRunUniversal() {
  if (viewerCount === 0 || !mediaStream) return false;
  if (appState.streamMode === 'universal') return true;
  if (appState.streamMode === 'webrtc') return false;
  return universalFallbackRequested;
}

function syncStreamingTransport() {
  if (shouldRunUniversal()) {
    startUniversalLoop();
  } else {
    stopUniversalLoop();
  }
  updateStatusBanner();
}

function startUniversalLoop() {
  if (universalTimer || !mediaStream) return;
  if (!universalCanvas) {
    universalCanvas = document.createElement('canvas');
    universalCtx = universalCanvas.getContext('2d', { alpha: false });
  }

  universalTimer = setInterval(() => {
    if (!shouldRunUniversal() || appState.frozen || appState.blank) return;
    if (universalEncoding || !socket?.isOpen()) return;
    if (socket.getBufferedAmount() > 262144) return;
    const vw = el.previewVideo.videoWidth;
    const vh = el.previewVideo.videoHeight;
    if (!vw || !vh) return;

    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const tw = Math.max(2, Math.round(vw * scale));
    const th = Math.max(2, Math.round(vh * scale));
    if (universalCanvas.width !== tw || universalCanvas.height !== th) {
      universalCanvas.width = tw;
      universalCanvas.height = th;
    }

    universalEncoding = true;
    universalCtx.drawImage(el.previewVideo, 0, 0, tw, th);
    universalCanvas.toBlob(
      async (blob) => {
        try {
          if (blob && socket?.isOpen()) {
            const bytes = await blob.arrayBuffer();
            const packet = new Uint8Array(bytes.byteLength + 1);
            packet[0] = 0x01; // JPEG frame packet
            packet.set(new Uint8Array(bytes), 1);
            socket.sendBinary(packet.buffer);
          }
        } finally {
          universalEncoding = false;
        }
      },
      'image/jpeg',
      0.78
    );
  }, 45);
}

function stopUniversalLoop() {
  if (universalTimer) {
    clearInterval(universalTimer);
    universalTimer = null;
  }
  universalEncoding = false;
}

// --- WebSocket Room Connection ---

function connectRoom() {
  socket?.close();
  universalFallbackRequested = false;
  knownViewerIds.clear();
  for (const entry of peerConnections.values()) entry.pc.close();
  peerConnections.clear();

  socket = createRoomSocket({
    role: 'broadcaster',
    room: appState.room,
    onOpen: () => {
      updateStatusBanner();
    },
    onClose: (event) => {
      if (event?.code === 4002) {
        closeAndReleaseCamera(false, 'La sala se cerró desde el panel. Toca para transmitir de nuevo.');
        return;
      }
      if (event?.code === 4001) {
        closeAndReleaseCamera(false, 'Se abrió la cámara en otro dispositivo o navegador. Toca para usarla aquí.');
        return;
      }
      updateStatusBanner();
    },
    onJson: async (msg) => {
      switch (msg.type) {
        case 'room-closed': {
          closeAndReleaseCamera(false, 'La sala se cerró desde el panel. Toca para transmitir de nuevo.');
          break;
        }
        case 'replaced': {
          closeAndReleaseCamera(false, 'Se abrió la cámara en otro dispositivo o navegador. Toca para usarla aquí.');
          break;
        }
        case 'welcome': {
          knownViewerIds = new Set(Array.isArray(msg.viewers) ? msg.viewers : []);
          viewerCount = msg.viewerCount || knownViewerIds.size;
          if (msg.state?.tvAspect) appState.tvAspect = msg.state.tvAspect;
          socket.sendJson({ type: 'state-patch', patch: getSyncPatch() });
          applyStageTransform();
          updateControlsUi();
          if (mediaStream) {
            for (const vid of knownViewerIds) {
              createOfferForViewer(vid);
            }
          }
          syncStreamingTransport();
          break;
        }
        case 'viewer-joined': {
          if (msg.viewerId) knownViewerIds.add(msg.viewerId);
          viewerCount = msg.viewerCount || knownViewerIds.size;
          updateControlsUi();
          if (mediaStream && msg.viewerId) {
            await createOfferForViewer(msg.viewerId);
          }
          syncStreamingTransport();
          break;
        }
        case 'viewer-left': {
          if (msg.viewerId) knownViewerIds.delete(msg.viewerId);
          viewerCount = msg.viewerCount ?? knownViewerIds.size;
          const entry = peerConnections.get(msg.viewerId);
          if (entry) {
            entry.pc.close();
            peerConnections.delete(msg.viewerId);
          }
          updateControlsUi();
          syncStreamingTransport();
          break;
        }
        case 'request-offer': {
          if (msg.viewerId) knownViewerIds.add(msg.viewerId);
          if (mediaStream && msg.viewerId) {
            await createOfferForViewer(msg.viewerId);
          }
          break;
        }
        case 'webrtc-answer': {
          const entry = peerConnections.get(msg.viewerId);
          if (entry && msg.sdp) {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).catch(() => undefined);
            while (entry.pendingCandidates.length > 0) {
              const cand = entry.pendingCandidates.shift();
              await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
            }
          }
          break;
        }
        case 'webrtc-ice': {
          const entry = peerConnections.get(msg.viewerId);
          if (entry && msg.candidate) {
            if (entry.pc.remoteDescription) {
              await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => undefined);
            } else {
              entry.pendingCandidates.push(msg.candidate);
            }
          }
          break;
        }
        case 'request-fallback': {
          universalFallbackRequested = true;
          syncStreamingTransport();
          break;
        }
        case 'state-update': {
          if (msg.state?.tvAspect && Math.abs(msg.state.tvAspect - appState.tvAspect) > 0.01) {
            appState.tvAspect = msg.state.tvAspect;
            applyStageTransform();
          }
          break;
        }
      }
    },
  });
}

// --- Pointer Interactions on TV Preview Stage (Pan/Pinch, Laser, Draw) ---

function setupStageInteractions() {
  el.tvStage.addEventListener('pointerdown', (e) => {
    if (!mediaStream) return;
    el.tvStage.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && activeTool === 'pan') {
      const pts = Array.from(activePointers.values());
      pinchStart = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom: appState.zoom,
      };
      panAnchor = null;
      return;
    }

    const rect = el.tvStage.getBoundingClientRect();
    const norm = clientPointToNormalized(e.clientX, e.clientY, rect);

    if (activeTool === 'pan') {
      panAnchor = {
        x: e.clientX,
        y: e.clientY,
        panX: appState.panX,
        panY: appState.panY,
      };
    } else if (activeTool === 'laser') {
      laserState = { active: true, x: norm.x, y: norm.y };
      applyStageTransform();
      socket?.sendJson({ type: 'laser', ...laserState });
    } else if (activeTool === 'draw') {
      activeStroke = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        color: drawColor,
        width: 0.0055,
        points: [norm],
      };
      applyStageTransform();
      socket?.sendJson({ type: 'draw-stroke', stroke: activeStroke });
    }
  });

  el.tvStage.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && pinchStart && activeTool === 'pan') {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchStart.dist > 10) {
        const nextZoom = clamp(pinchStart.zoom * (dist / pinchStart.dist), 1, 4);
        setZoomLevel(Math.round(nextZoom * 10) / 10);
      }
      return;
    }

    const rect = el.tvStage.getBoundingClientRect();
    const norm = clientPointToNormalized(e.clientX, e.clientY, rect);

    if (activeTool === 'pan' && panAnchor) {
      const t = computeStageTransform({
        videoW: el.previewVideo.videoWidth || 1280,
        videoH: el.previewVideo.videoHeight || 720,
        stageW: rect.width,
        stageH: rect.height,
        rotation: appState.rotation,
        mirror: appState.mirror,
        fitMode: appState.fitMode,
        zoom: hwZoomRange ? Math.max(1, appState.zoom / clamp(appState.zoom, hwZoomRange.min, hwZoomRange.max)) : appState.zoom,
        panX: panAnchor.panX,
        panY: panAnchor.panY,
      });

      const dx = e.clientX - panAnchor.x;
      const dy = e.clientY - panAnchor.y;
      const nextPanX = t.overflowX > 1 ? clamp(panAnchor.panX + dx / t.overflowX, -1, 1) : 0;
      const nextPanY = t.overflowY > 1 ? clamp(panAnchor.panY + dy / t.overflowY, -1, 1) : 0;
      pushStatePatch({ panX: nextPanX, panY: nextPanY });
    } else if (activeTool === 'laser') {
      laserState = { active: true, x: norm.x, y: norm.y };
      applyStageTransform();
      const now = performance.now();
      if (now - lastLaserSent > 24) {
        lastLaserSent = now;
        socket?.sendJson({ type: 'laser', ...laserState });
      }
    } else if (activeTool === 'draw' && activeStroke) {
      const last = activeStroke.points[activeStroke.points.length - 1];
      if (!last || Math.hypot(norm.x - last.x, norm.y - last.y) > 0.004) {
        activeStroke.points.push(norm);
        applyStageTransform();
        socket?.sendJson({ type: 'draw-stroke', stroke: activeStroke });
      }
    }
  });

  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchStart = null;
    if (activePointers.size === 0) panAnchor = null;

    if (activeTool === 'laser' && laserState.active) {
      laserState = { ...laserState, active: false };
      applyStageTransform();
      socket?.sendJson({ type: 'laser', ...laserState });
    } else if (activeTool === 'draw' && activeStroke) {
      strokes.push(activeStroke);
      socket?.sendJson({ type: 'draw-stroke', stroke: activeStroke });
      activeStroke = null;
      applyStageTransform();
    }
  };

  el.tvStage.addEventListener('pointerup', endPointer);
  el.tvStage.addEventListener('pointercancel', endPointer);
  el.tvStage.addEventListener('dblclick', () => {
    if (activeTool === 'pan') {
      pushStatePatch({ panX: 0, panY: 0, zoom: 1 });
      applyHardwareCameraConstraints();
    }
  });
}

async function setZoomLevel(nextZoom) {
  const cleanZoom = clamp(Number(nextZoom) || 1, 1, 4);
  appState.zoom = cleanZoom;
  await applyHardwareCameraConstraints();
  pushStatePatch({ zoom: cleanZoom });
}

async function refreshServerInfoDialog() {
  try {
    const res = await fetch('/api/info');
    if (res.ok) {
      serverInfo = await res.json();
      const baseTv =
        serverInfo.mode === 'cloud'
          ? `${window.location.origin}/tv`
          : `http://${serverInfo.primaryIp}:${serverInfo.httpPort}/tv`;
      const tvUrl = `${baseTv}?room=${encodeURIComponent(appState.room)}`;
      el.tvUrlText.textContent = tvUrl;
      el.tvQrImg.src = `/api/qr?text=${encodeURIComponent(tvUrl)}`;
      if (serverInfo.urls?.cert) {
        el.certDownloadLink.hidden = false;
        el.certDownloadLink.href = serverInfo.urls.cert;
      } else {
        el.certDownloadLink.hidden = true;
      }
    }
  } catch {
    const fallbackUrl = `${window.location.origin}/tv?room=${encodeURIComponent(appState.room)}`;
    el.tvUrlText.textContent = fallbackUrl;
    el.tvQrImg.src = `/api/qr?text=${encodeURIComponent(fallbackUrl)}`;
  }
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    // Wake lock optional on unsupported browsers
  }
}

function bindEvents() {
  el.previewVideo.addEventListener('loadedmetadata', applyStageTransform);
  el.previewVideo.addEventListener('resize', applyStageTransform);
  new ResizeObserver(() => applyStageTransform()).observe(el.tvStage);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (mediaStream && !explicitlyStopped) {
        pausedByBackground = true;
        stopCurrentCamera();
        releaseWakeLock();
        socket?.close();
        socket = null;
        updateControlsUi();
      }
    } else if (document.visibilityState === 'visible') {
      if (pausedByBackground && !explicitlyStopped) {
        pausedByBackground = false;
        startCamera(appState.selectedDeviceId);
      } else if (mediaStream) {
        requestWakeLock();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    stopCurrentCamera();
    releaseWakeLock();
    socket?.close();
  });

  el.btnStartCam.addEventListener('click', () => startCamera(appState.selectedDeviceId));
  el.btnStopExit.addEventListener('click', () => closeAndReleaseCamera(true));
  el.btnCloseRoomModal.addEventListener('click', () => {
    el.settingsDialog.close();
    closeAndReleaseCamera(true);
  });
  el.btnUnblank.addEventListener('click', () => pushStatePatch({ blank: false }));

  el.btnRotate.addEventListener('click', () => {
    pushStatePatch({ rotation: (appState.rotation + 90) % 360, panX: 0, panY: 0 });
  });

  el.btnFit.addEventListener('click', () => {
    pushStatePatch({
      fitMode: appState.fitMode === 'cover' ? 'contain' : 'cover',
      panX: 0,
      panY: 0,
    });
  });

  el.btnFreeze.addEventListener('click', toggleFreeze);
  el.btnBlank.addEventListener('click', () => pushStatePatch({ blank: !appState.blank }));

  el.btnSwitchCam.addEventListener('click', () => {
    const nextFacing = appState.facingMode === 'environment' ? 'user' : 'environment';
    appState.facingMode = nextFacing;
    appState.selectedDeviceId = '';
    appState.mirror = nextFacing === 'user';
    appState.torch = false;
    saveSettings();
    startCamera();
  });

  el.btnTorch.addEventListener('click', async () => {
    if (!torchSupported) return;
    appState.torch = !appState.torch;
    await applyHardwareCameraConstraints();
    updateControlsUi();
  });

  el.btnMirror.addEventListener('click', () => {
    pushStatePatch({ mirror: !appState.mirror });
  });

  el.btnFilter.addEventListener('click', () => {
    const idx = FILTER_ORDER.indexOf(appState.filter);
    const nextFilter = FILTER_ORDER[(idx + 1) % FILTER_ORDER.length];
    pushStatePatch({ filter: nextFilter });
  });

  el.zoomSlider.addEventListener('input', () => {
    setZoomLevel(Number(el.zoomSlider.value));
  });

  for (const chip of document.querySelectorAll('.chip[data-zoom]')) {
    chip.addEventListener('click', () => {
      setZoomLevel(Number(chip.dataset.zoom));
    });
  }

  for (const btn of document.querySelectorAll('.seg-btn[data-tool]')) {
    btn.addEventListener('click', () => {
      activeTool = btn.dataset.tool;
      for (const other of document.querySelectorAll('.seg-btn[data-tool]')) {
        other.classList.toggle('active', other === btn);
      }
      el.drawOptions.hidden = activeTool !== 'draw';
    });
  }

  for (const swatch of document.querySelectorAll('.swatch[data-color]')) {
    swatch.addEventListener('click', () => {
      drawColor = swatch.dataset.color;
      for (const other of document.querySelectorAll('.swatch[data-color]')) {
        other.classList.toggle('active', other === swatch);
      }
    });
  }

  el.btnUndoDraw.addEventListener('click', () => {
    strokes.pop();
    applyStageTransform();
    socket?.sendJson({ type: 'draw-undo' });
  });

  el.btnClearDraw.addEventListener('click', () => {
    strokes = [];
    activeStroke = null;
    applyStageTransform();
    socket?.sendJson({ type: 'draw-clear' });
  });

  el.btnHideUi.addEventListener('click', () => {
    el.app.classList.add('ui-hidden');
    el.btnShowUi.hidden = false;
    setTimeout(applyStageTransform, 50);
  });

  el.btnShowUi.addEventListener('click', () => {
    el.app.classList.remove('ui-hidden');
    el.btnShowUi.hidden = true;
    setTimeout(applyStageTransform, 50);
  });

  el.btnTvInfo.addEventListener('click', async () => {
    await refreshServerInfoDialog();
    el.tvDialog.showModal();
  });

  el.btnSettings.addEventListener('click', async () => {
    await refreshServerInfoDialog();
    el.settingsDialog.showModal();
  });

  el.tvDialog.addEventListener('close', () => {
    el.tvDialog.returnValue = '';
  });

  el.settingsDialog.addEventListener('close', () => {
    el.settingsDialog.returnValue = '';
  });

  el.btnCopyTvUrl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.tvUrlText.textContent);
      el.btnCopyTvUrl.textContent = 'Copiado';
      setTimeout(() => {
        el.btnCopyTvUrl.textContent = 'Copiar';
      }, 1600);
    } catch {
      // Clipboard blocked on non-focused context
    }
  });

  el.btnChangeRoom.addEventListener('click', () => {
    const clean = el.roomInput.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'mama';
    appState.room = clean;
    saveSettings();
    connectRoom();
    refreshServerInfoDialog();
    updateControlsUi();
  });

  el.cameraSelect.addEventListener('change', () => {
    appState.selectedDeviceId = el.cameraSelect.value;
    saveSettings();
    startCamera(appState.selectedDeviceId);
  });

  el.streamModeSelect.addEventListener('change', () => {
    pushStatePatch({ streamMode: el.streamModeSelect.value });
    syncStreamingTransport();
  });

  el.chkAutoStart.addEventListener('change', () => {
    appState.autoStart = el.chkAutoStart.checked;
    saveSettings();
  });

  el.chkEasyMode.addEventListener('change', () => {
    appState.easyMode = el.chkEasyMode.checked;
    saveSettings();
    updateControlsUi();
    setTimeout(applyStageTransform, 50);
  });

  el.btnEasyRotate.addEventListener('click', () => {
    pushStatePatch({ rotation: (appState.rotation + 90) % 360, panX: 0, panY: 0 });
  });

  el.btnEasyZoom.addEventListener('click', () => {
    const steps = [1, 1.5, 2, 3];
    const next = steps.find((s) => s > appState.zoom + 0.08) || 1;
    setZoomLevel(next);
  });

  el.btnEasyFreeze.addEventListener('click', toggleFreeze);
  el.btnEasyHide.addEventListener('click', () => {
    el.app.classList.add('ui-hidden');
    el.btnShowUi.hidden = false;
    setTimeout(applyStageTransform, 50);
  });

  el.btnFullscreenPhone.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        await screen.orientation?.lock?.('landscape').catch(() => undefined);
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen/orientation lock optional on iOS
    }
  });

  el.btnResetFrame.addEventListener('click', () => {
    pushStatePatch({
      rotation: 0,
      mirror: false,
      fitMode: 'cover',
      zoom: 1,
      panX: 0,
      panY: 0,
      filter: 'normal',
      frozen: false,
      blank: false,
    });
    el.freezeCanvas.hidden = true;
    applyHardwareCameraConstraints();
  });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
}

installDialogLightDismissFallback();
setupStageInteractions();
bindEvents();
updateControlsUi();
connectRoom();

if (appState.autoStart) {
  startCamera(appState.selectedDeviceId);
} else {
  el.startOverlay.hidden = false;
}
