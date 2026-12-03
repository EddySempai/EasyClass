const el = {
  ipFieldWrap: document.getElementById('ip-field-wrap'),
  ipSelect: document.getElementById('ip-select'),
  roomInput: document.getElementById('panel-room'),
  easyCheckbox: document.getElementById('panel-easy-mode'),
  tvUrl: document.getElementById('panel-tv-url'),
  camUrl: document.getElementById('panel-cam-url'),
  tvQr: document.getElementById('panel-tv-qr'),
  camQr: document.getElementById('panel-cam-qr'),
  linkOpenTv: document.getElementById('link-open-tv'),
  linkOpenCamDirect: document.getElementById('link-open-cam-direct'),
  dlPhoneApk: document.getElementById('dl-phone-apk'),
  dlTvApk: document.getElementById('dl-tv-apk'),
  dlPhoneSize: document.getElementById('dl-phone-size'),
  dlTvSize: document.getElementById('dl-tv-size'),
  btnCopyTv: document.getElementById('btn-copy-tv'),
  btnCopyCam: document.getElementById('btn-copy-cam'),
  certTip: document.getElementById('panel-cert-tip'),
  cloudTip: document.getElementById('panel-cloud-tip'),
  certLink: document.getElementById('panel-cert-link'),
  statusList: document.getElementById('room-status-list'),
  btnRefreshRooms: document.getElementById('btn-refresh-rooms'),
};

let selectedIp = '';
let lastInfo = null;

function getCleanRoom() {
  return el.roomInput.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'mama';
}

function updateDisplay() {
  if (!lastInfo) return;
  const room = getCleanRoom();
  const easyParam = el.easyCheckbox.checked ? '&facil=1' : '';
  const isCloud = lastInfo.mode === 'cloud';

  let tvHref;
  let camHref;

  if (isCloud) {
    const base = window.location.origin;
    tvHref = `${base}/tv?room=${encodeURIComponent(room)}`;
    camHref = `${base}/cam?auto=1&room=${encodeURIComponent(room)}${easyParam}`;
    el.ipFieldWrap.hidden = true;
    el.certTip.hidden = true;
    el.cloudTip.hidden = false;
  } else {
    const ip = selectedIp || lastInfo.primaryIp;
    tvHref = `http://${ip}:${lastInfo.httpPort}/tv?room=${encodeURIComponent(room)}`;
    camHref = `https://${ip}:${lastInfo.httpsPort}/cam?auto=1&room=${encodeURIComponent(room)}${easyParam}`;
    el.ipFieldWrap.hidden = false;
    el.certTip.hidden = false;
    el.cloudTip.hidden = true;
    el.certLink.href = `http://${ip}:${lastInfo.httpPort}/cert/camara-tv-ca.crt`;
  }

  el.tvUrl.textContent = tvHref;
  el.camUrl.textContent = camHref;
  el.tvQr.src = `/api/qr?text=${encodeURIComponent(tvHref)}`;
  el.camQr.src = `/api/qr?text=${encodeURIComponent(camHref)}`;
  el.linkOpenTv.href = `/tv?room=${encodeURIComponent(room)}`;
  el.linkOpenCamDirect.href = `/cam?auto=1&room=${encodeURIComponent(room)}${easyParam}`;

  const apks = lastInfo.apks || {};
  updateApkLink(el.dlPhoneApk, el.dlPhoneSize, apks.phone);
  updateApkLink(el.dlTvApk, el.dlTvSize, apks.tv);
}

function updateApkLink(anchor, sizeEl, meta) {
  if (!anchor || !sizeEl || !meta) return;
  if (meta.available) {
    const mb = (meta.sizeBytes / (1024 * 1024)).toFixed(1);
    sizeEl.textContent = `(${mb} MB)`;
    anchor.removeAttribute('aria-disabled');
  } else {
    sizeEl.textContent = '(no compilada)';
  }
}

async function fetchInfo() {
  try {
    const query = selectedIp ? `?ip=${encodeURIComponent(selectedIp)}` : '';
    const res = await fetch(`/api/info${query}`);
    if (!res.ok) return;
    const info = await res.json();
    lastInfo = info;

    if (!selectedIp) {
      selectedIp = info.primaryIp;
    }

    if (lastInfo.mode !== 'cloud' && el.ipSelect.options.length !== info.interfaces.length) {
      el.ipSelect.innerHTML = '';
      const list = info.interfaces.length > 0 ? info.interfaces : [{ name: 'Local', address: '127.0.0.1', virtual: false }];
      for (const iface of list) {
        const opt = document.createElement('option');
        opt.value = iface.address;
        opt.textContent = `${iface.address} (${iface.name}${iface.virtual ? ' · virtual' : ''})`;
        opt.selected = iface.address === selectedIp;
        el.ipSelect.appendChild(opt);
      }
    }

    updateDisplay();
    renderRooms(info.rooms || []);
  } catch {
    // ignore transient poll errors
  }
}

function renderRooms(rooms) {
  el.statusList.innerHTML = '';
  if (rooms.length === 0) {
    const li = document.createElement('li');
    li.className = 'status-empty';
    li.textContent = 'No hay salas activas ahora. Cuando tu mamá o el TV se conecten aparecerán aquí.';
    el.statusList.appendChild(li);
    return;
  }

  const easyParam = el.easyCheckbox.checked ? '&facil=1' : '';
  const isCloud = lastInfo?.mode === 'cloud';
  const ip = selectedIp || lastInfo?.primaryIp || window.location.hostname;

  for (const r of rooms) {
    const li = document.createElement('li');
    li.className = 'room-row-item';

    const meta = document.createElement('div');
    meta.className = 'room-meta';

    const name = document.createElement('span');
    name.className = 'room-name';
    name.textContent = `Sala: ${r.id}`;

    const state = document.createElement('span');
    state.className = 'room-state';
    const camState = r.hasBroadcaster ? 'Cámara transmitiendo' : 'Sin cámara';
    state.textContent = `${camState} · ${r.viewerCount} TV conectada(s)`;

    meta.append(name, state);

    const actions = document.createElement('div');
    actions.className = 'room-actions';

    const tvLink = document.createElement('a');
    tvLink.className = 'btn btn-primary btn-sm';
    tvLink.href = isCloud
      ? `${window.location.origin}/tv?room=${encodeURIComponent(r.id)}`
      : `http://${ip}:${lastInfo.httpPort}/tv?room=${encodeURIComponent(r.id)}`;
    tvLink.textContent = 'Abrir TV';

    const camLink = document.createElement('a');
    camLink.className = 'btn btn-sm';
    camLink.href = isCloud
      ? `${window.location.origin}/cam?auto=1&room=${encodeURIComponent(r.id)}${easyParam}`
      : `https://${ip}:${lastInfo.httpsPort}/cam?auto=1&room=${encodeURIComponent(r.id)}${easyParam}`;
    camLink.textContent = 'Abrir Cámara';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-danger btn-sm';
    closeBtn.textContent = 'Cerrar sala';
    closeBtn.addEventListener('click', async () => {
      closeBtn.disabled = true;
      closeBtn.textContent = 'Cerrando...';
      try {
        const res = await fetch(`/api/rooms/close?room=${encodeURIComponent(r.id)}`, { method: 'POST' });
        if (res.ok) {
          const data = await res.json();
          renderRooms(data.rooms || []);
        }
      } finally {
        fetchInfo();
      }
    });

    actions.append(tvLink, camLink, closeBtn);
    li.append(meta, actions);
    el.statusList.appendChild(li);
  }
}

async function copyText(button, text) {
  try {
    await navigator.clipboard.writeText(text);
    const old = button.textContent;
    button.textContent = 'Copiado';
    setTimeout(() => {
      button.textContent = old;
    }, 1500);
  } catch {
    // ignore clipboard errors
  }
}

el.ipSelect.addEventListener('change', () => {
  selectedIp = el.ipSelect.value;
  updateDisplay();
});

el.roomInput.addEventListener('input', updateDisplay);
el.easyCheckbox.addEventListener('change', updateDisplay);
el.btnCopyTv.addEventListener('click', () => copyText(el.btnCopyTv, el.tvUrl.textContent));
el.btnCopyCam.addEventListener('click', () => copyText(el.btnCopyCam, el.camUrl.textContent));
el.btnRefreshRooms.addEventListener('click', fetchInfo);

fetchInfo();
setInterval(fetchInfo, 3000);
