import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { WebSocket } from 'ws';
import { createAppServer } from '../src/server.js';
import { getLanAddresses } from '../src/network.js';

function httpsGetText(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { rejectUnauthorized: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { rejectUnauthorized: false });
    const queue = [];
    const waiters = [];

    ws.on('message', (data, isBinary) => {
      const item = isBinary ? { binary: true, data } : { binary: false, data: JSON.parse(data.toString('utf8')) };
      if (waiters.length > 0) {
        waiters.shift()(item);
      } else {
        queue.push(item);
      }
    });

    ws.nextMsg = (timeoutMs = 3000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((item) => {
          clearTimeout(timer);
          res(item);
        });
      });
    };

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('network discovery returns valid IPv4 records', () => {
  const list = getLanAddresses();
  assert.ok(Array.isArray(list));
  for (const item of list) {
    assert.match(item.address, /^\d+\.\d+\.\d+\.\d+$/);
  }
});

test('HTTP/HTTPS server serves routes, QR API, CA cert, and WebSocket room signaling/relay', async () => {
  const tempCertDir = await fs.mkdtemp(path.join(os.tmpdir(), 'camtv-certs-'));
  const app = await createAppServer({ httpPort: 0, httpsPort: 0, certDir: tempCertDir });

  try {
    // 1. Check HTTP TV route & panel route & API info & QR & CA cert
    const infoRes = await fetch(`http://127.0.0.1:${app.httpPort}/api/info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.httpPort, app.httpPort);
    assert.equal(info.httpsPort, app.httpsPort);

    const tvRes = await fetch(`http://127.0.0.1:${app.httpPort}/tv`);
    assert.equal(tvRes.status, 200);
    const tvHtml = await tvRes.text();
    assert.match(tvHtml, /Pantalla TV/);

    const panelRes = await fetch(`http://127.0.0.1:${app.httpPort}/panel`);
    assert.equal(panelRes.status, 200);
    const panelHtml = await panelRes.text();
    assert.match(panelHtml, /Paso 1/);

    const qrRes = await fetch(`http://127.0.0.1:${app.httpPort}/api/qr?text=https://localhost:3443/cam`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type'), /image\/svg\+xml/);
    const qrSvg = await qrRes.text();
    assert.match(qrSvg, /<svg/);

    const certRes = await fetch(`http://127.0.0.1:${app.httpPort}/cert/camara-tv-ca.crt`);
    assert.equal(certRes.status, 200);
    const certPem = await certRes.text();
    assert.match(certPem, /BEGIN CERTIFICATE/);

    // 2. Check non-loopback HTTP access to /cam prompts secure HTTPS redirect
    const fakeLanIp = info.primaryIp;
    if (fakeLanIp && fakeLanIp !== '127.0.0.1') {
      const insecureRes = await fetch(`http://${fakeLanIp}:${app.httpPort}/cam`);
      assert.equal(insecureRes.status, 200);
      const insecureHtml = await insecureRes.text();
      assert.match(insecureHtml, /HTTPS/);
    }

    // 3. Check HTTPS /cam route works with generated SAN TLS cert
    const camHttps = await httpsGetText(`https://127.0.0.1:${app.httpsPort}/cam`);
    assert.equal(camHttps.status, 200);
    assert.match(camHttps.body, /Cámara TV Aula/);

    // 4. Check WebSocket broadcaster <-> viewer pairing, state sync, WebRTC signaling, annotations & binary frames
    const tvWs = await connectWs(`ws://127.0.0.1:${app.httpPort}/ws?role=viewer&room=clase1`);
    const tvWelcome = await tvWs.nextMsg();
    assert.equal(tvWelcome.data.type, 'welcome');
    assert.equal(tvWelcome.data.hasBroadcaster, false);
    assert.equal(tvWelcome.data.state.fitMode, 'cover');

    const camWs = await connectWs(`wss://127.0.0.1:${app.httpsPort}/ws?role=broadcaster&room=clase1`);
    const camWelcome = await camWs.nextMsg();
    assert.equal(camWelcome.data.type, 'welcome');
    assert.equal(camWelcome.data.viewerCount, 1);

    const tvOnline = await tvWs.nextMsg();
    assert.equal(tvOnline.data.type, 'broadcaster-online');

    // Broadcaster updates rotation & filter & freeze -> viewer receives synced state
    camWs.send(
      JSON.stringify({
        type: 'state-patch',
        patch: { rotation: 90, filter: 'whiteboard', zoom: 2.5, digitalZoom: 2.5, frozen: true },
      })
    );
    const tvStateMsg = await tvWs.nextMsg();
    assert.equal(tvStateMsg.data.type, 'state-update');
    assert.equal(tvStateMsg.data.state.rotation, 90);
    assert.equal(tvStateMsg.data.state.filter, 'whiteboard');
    assert.equal(tvStateMsg.data.state.zoom, 2.5);
    assert.equal(tvStateMsg.data.state.frozen, true);

    // WebRTC offer/answer relay
    const viewerId = camWelcome.data.viewers[0];
    camWs.send(JSON.stringify({ type: 'webrtc-offer', viewerId, sdp: { type: 'offer', sdp: 'v=0' } }));
    const tvOffer = await tvWs.nextMsg();
    assert.equal(tvOffer.data.type, 'webrtc-offer');
    assert.equal(tvOffer.data.sdp.type, 'offer');

    tvWs.send(JSON.stringify({ type: 'webrtc-answer', sdp: { type: 'answer', sdp: 'v=0' } }));
    const camAnswer = await camWs.nextMsg();
    assert.equal(camAnswer.data.type, 'webrtc-answer');
    assert.equal(camAnswer.data.viewerId, viewerId);

    // Laser + drawing stroke relay
    camWs.send(JSON.stringify({ type: 'laser', active: true, x: 0.42, y: 0.65 }));
    const tvLaser = await tvWs.nextMsg();
    assert.equal(tvLaser.data.type, 'laser');
    assert.equal(tvLaser.data.active, true);
    assert.equal(tvLaser.data.x, 0.42);

    camWs.send(
      JSON.stringify({
        type: 'draw-stroke',
        stroke: { id: 's1', color: '#facc15', width: 0.005, points: [{ x: 0.1, y: 0.2 }] },
      })
    );
    const tvStroke = await tvWs.nextMsg();
    assert.equal(tvStroke.data.type, 'draw-stroke');
    assert.equal(tvStroke.data.stroke.color, '#facc15');

    // Binary Universal JPEG frame relay
    const fakeFrame = Buffer.from([0x01, 0xff, 0xd8, 0xff, 0xe0]);
    camWs.send(fakeFrame, { binary: true });
    const tvFrame = await tvWs.nextMsg();
    assert.equal(tvFrame.binary, true);
    assert.deepEqual(Buffer.from(tvFrame.data), fakeFrame);

    camWs.close();
    tvWs.close();
  } finally {
    await app.close();
    await fs.rm(tempCertDir, { recursive: true, force: true });
  }
});

test('admin POST /api/rooms/close and broadcaster close-room cleanly close and remove rooms', async () => {
  const app = await createAppServer({ httpPort: 0, cloudMode: true });
  try {
    const camWs = await connectWs(`ws://127.0.0.1:${app.httpPort}/ws?role=broadcaster&room=mama`);
    await camWs.nextMsg();

    const tvWs = await connectWs(`ws://127.0.0.1:${app.httpPort}/ws?role=viewer&room=mama`);
    await tvWs.nextMsg();
    await camWs.nextMsg(); // viewer-joined

    const beforeInfo = await (await fetch(`http://127.0.0.1:${app.httpPort}/api/info`)).json();
    assert.equal(beforeInfo.rooms.length, 1);
    assert.equal(beforeInfo.rooms[0].id, 'mama');

    const closePromiseCam = new Promise((res) => camWs.once('close', (code) => res(code)));
    const closePromiseTv = new Promise((res) => tvWs.once('close', (code) => res(code)));

    const closeRes = await fetch(`http://127.0.0.1:${app.httpPort}/api/rooms/close?room=mama`, {
      method: 'POST',
    });
    assert.equal(closeRes.status, 200);
    const closeBody = await closeRes.json();
    assert.equal(closeBody.closed, true);
    assert.equal(closeBody.rooms.length, 0);

    const camNotice = await camWs.nextMsg();
    const tvNotice = await tvWs.nextMsg();
    assert.equal(camNotice.data.type, 'room-closed');
    assert.equal(tvNotice.data.type, 'room-closed');
    assert.equal(await closePromiseCam, 4002);
    assert.equal(await closePromiseTv, 4002);

    // Also verify broadcaster sending close-room closes and removes room
    const camWs2 = await connectWs(`ws://127.0.0.1:${app.httpPort}/ws?role=broadcaster&room=clase2`);
    await camWs2.nextMsg();
    const close2 = new Promise((res) => camWs2.once('close', (code) => res(code)));
    camWs2.send(JSON.stringify({ type: 'close-room' }));
    assert.equal(await close2, 4002);
    const afterInfo = await (await fetch(`http://127.0.0.1:${app.httpPort}/api/info`)).json();
    assert.equal(afterInfo.rooms.length, 0);
  } finally {
    await app.close();
  }
});

test('cloudMode serves single HTTP listener behind reverse-proxy HTTPS headers', async () => {
  const app = await createAppServer({ httpPort: 0, cloudMode: true });
  try {
    assert.equal(app.httpsServer, null);

    const healthRes = await fetch(`http://127.0.0.1:${app.httpPort}/healthz`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'cloud');

    const infoRes = await fetch(`http://127.0.0.1:${app.httpPort}/api/info`, {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'camara-mama.onrender.com',
      },
    });
    const info = await infoRes.json();
    assert.equal(info.mode, 'cloud');
    assert.equal(info.urls.camSimple, 'https://camara-mama.onrender.com/cam?auto=1&facil=1');
    assert.equal(info.urls.tv, 'https://camara-mama.onrender.com/tv');

    // Should serve camera page directly without local redirect even on custom proxy host
    const camRes = await fetch(`http://127.0.0.1:${app.httpPort}/cam?auto=1&facil=1`, {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'camara-mama.onrender.com',
      },
    });
    assert.equal(camRes.status, 200);
    const html = await camRes.text();
    assert.match(html, /Enderezar/);

    // Root URL '/' serves main APK download & admin portal even for mobile User-Agent
    const rootMobileRes = await fetch(`http://127.0.0.1:${app.httpPort}/`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Mobile',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'camara-mama.onrender.com',
      },
    });
    assert.equal(rootMobileRes.status, 200);
    const rootHtml = await rootMobileRes.text();
    assert.match(rootHtml, /EasyClass/);
    assert.match(rootHtml, /Descargar APK Celular/);
    assert.match(rootHtml, /Descargar APK Android TV/);

    const notFoundRes = await fetch(`http://127.0.0.1:${app.httpPort}/no-existe-esta-ruta`);
    assert.equal(notFoundRes.status, 404);
    assert.match(await notFoundRes.text(), /Volver al inicio/);

    // APK downloads and /api/info apk availability
    const infoWithApks = await (await fetch(`http://127.0.0.1:${app.httpPort}/api/info`)).json();
    assert.equal(infoWithApks.apks.phone.available, true);
    assert.equal(infoWithApks.apks.tv.available, true);

    const phoneApkRes = await fetch(`http://127.0.0.1:${app.httpPort}/downloads/CamaraClase-Celular.apk`);
    assert.equal(phoneApkRes.status, 200);
    assert.equal(phoneApkRes.headers.get('content-type'), 'application/vnd.android.package-archive');
    const phoneBuf = Buffer.from(await phoneApkRes.arrayBuffer());
    assert.equal(phoneBuf[0], 0x50); // 'P'
    assert.equal(phoneBuf[1], 0x4b); // 'K'

    const tvApkRes = await fetch(`http://127.0.0.1:${app.httpPort}/downloads/CamaraClase-AndroidTV.apk`);
    assert.equal(tvApkRes.status, 200);
    assert.equal(tvApkRes.headers.get('content-type'), 'application/vnd.android.package-archive');
  } finally {
    await app.close();
  }
});
