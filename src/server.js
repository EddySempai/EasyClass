import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { getLanAddresses, getPrimaryLanIp } from './network.js';
import { ensureCertificates } from './certs.js';
import { RoomHub } from './rooms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const APKS_DIR = path.join(ROOT_DIR, 'apks');
const DEFAULT_CERT_DIR = path.join(ROOT_DIR, '.certs');

const APK_FILES = [
  {
    id: 'phone',
    filename: 'CamaraClase-Celular.apk',
    url: '/downloads/CamaraClase-Celular.apk',
  },
  {
    id: 'tv',
    filename: 'CamaraClase-AndroidTV.apk',
    url: '/downloads/CamaraClase-AndroidTV.apk',
  },
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.crt': 'application/x-x509-ca-cert',
  '.apk': 'application/vnd.android.package-archive',
};

function isLoopbackHost(hostHeader = '') {
  const host = hostHeader.split(':')[0].toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function isMobileUserAgent(ua = '') {
  return /android|iphone|ipad|ipod|mobile/i.test(ua);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildInsecureCameraRedirectHtml(httpsUrl) {
  const safeUrl = escapeHtml(httpsUrl);
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Activar conexión segura - Cámara TV Aula</title>
  <style>
    body {
      margin: 0;
      min-block-size: 100dvh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      background: #0b1120;
      color: #f8fafc;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    main {
      max-inline-size: 28rem;
      background: #131c31;
      border: 1px solid #263554;
      border-radius: 1rem;
      padding: 1.5rem;
      display: grid;
      gap: 1rem;
    }
    h1 { margin: 0; font-size: 1.35rem; }
    p { margin: 0; color: #cbd5e1; line-height: 1.5; }
    .btn {
      display: inline-grid;
      place-items: center;
      padding: 0.9rem 1.2rem;
      border-radius: 0.75rem;
      background: #2563eb;
      color: #fff;
      font-weight: 700;
      text-decoration: none;
      text-align: center;
    }
    .note {
      font-size: 0.9rem;
      background: #0f172a;
      padding: 0.85rem;
      border-radius: 0.65rem;
      border: 1px solid #1e293b;
    }
  </style>
</head>
<body>
  <main>
    <h1>Abrir cámara en conexión segura</h1>
    <p>Android y iPhone requieren <strong>HTTPS</strong> para dar permiso a la cámara por Wi-Fi.</p>
    <a class="btn" href="${safeUrl}">Continuar a Cámara (HTTPS)</a>
    <p class="note">Si aparece un aviso de certificado local la primera vez, toca <strong>Avanzado → Continuar</strong> (Android) o <strong>Mostrar detalles → Visitar este sitio web</strong> (iPhone).</p>
  </main>
</body>
</html>`;
}

async function getApkAvailability() {
  const result = {};
  for (const item of APK_FILES) {
    try {
      const stat = await fs.stat(path.join(APKS_DIR, item.filename));
      result[item.id] = { available: true, sizeBytes: stat.size, filename: item.filename, url: item.url };
    } catch {
      result[item.id] = { available: false, sizeBytes: 0, filename: item.filename, url: item.url };
    }
  }
  return result;
}

async function serveApkDownload(res, requestPath) {
  const cleanName = path.basename(requestPath);
  const match = APK_FILES.find((item) => item.filename === cleanName);
  if (!match) return false;

  const filePath = path.join(APKS_DIR, match.filename);
  try {
    const content = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES['.apk'],
      'Content-Length': String(content.byteLength),
      'Content-Disposition': `attachment; filename="${match.filename}"`,
      'Cache-Control': 'no-cache',
    });
    res.end(content);
    return true;
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('APK no disponible en este momento.');
    return true;
  }
}

async function serveStaticFile(res, relativePath) {
  const cleanRel = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, cleanRel);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acceso denegado');
    return true;
  }

  let target = resolved;
  try {
    const stat = await fs.stat(target);
    if (stat.isDirectory()) {
      target = path.join(target, 'index.html');
    }
    const content = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (cleanRel === 'sw.js') {
      headers['Service-Worker-Allowed'] = '/';
    }
    res.writeHead(200, headers);
    res.end(content);
    return true;
  } catch {
    return false;
  }
}

export async function createAppServer({
  httpPort = Number(process.env.PORT || 3000),
  httpsPort = Number(process.env.HTTPS_PORT || 3443),
  host = '0.0.0.0',
  certDir = DEFAULT_CERT_DIR,
  cloudMode = process.env.CLOUD_MODE === '1' ||
    Boolean(
      process.env.RENDER ||
        process.env.RAILWAY_ENVIRONMENT ||
        process.env.FLY_APP_NAME ||
        process.env.KOYEB_APP_NAME ||
        process.env.DISABLE_LOCAL_HTTPS === '1'
    ),
} = {}) {
  const lanInterfaces = cloudMode ? [] : getLanAddresses();
  const lanIps = lanInterfaces.map((item) => item.address);
  const certs = cloudMode ? null : await ensureCertificates(lanIps, certDir);
  const hub = new RoomHub();

  let actualHttpPort = httpPort;
  let actualHttpsPort = cloudMode ? null : httpsPort;

  const getServerInfo = (req, overrideIp) => {
    const reqHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
    const forwardedProto = req?.headers?.['x-forwarded-proto']?.split(',')[0]?.trim();

    if (cloudMode || forwardedProto === 'https') {
      const proto = forwardedProto || 'https';
      const effectiveHost = reqHost || `localhost:${actualHttpPort}`;
      const base = `${proto}://${effectiveHost}`;
      return {
        mode: 'cloud',
        httpPort: actualHttpPort,
        httpsPort: actualHttpsPort,
        primaryIp: effectiveHost.split(':')[0],
        interfaces: [],
        urls: {
          cam: `${base}/cam?auto=1`,
          camSimple: `${base}/cam?auto=1&facil=1`,
          tv: `${base}/tv`,
          panel: `${base}/panel`,
          cert: null,
        },
        rooms: hub.getSummary(),
      };
    }

    const currentInterfaces = getLanAddresses();
    const fallbackIp = currentInterfaces[0]?.address || getPrimaryLanIp();
    const hostPart = reqHost ? reqHost.split(':')[0] : '';
    const activeIp =
      overrideIp && currentInterfaces.some((i) => i.address === overrideIp)
        ? overrideIp
        : hostPart && !isLoopbackHost(hostPart) && /^\d+\.\d+\.\d+\.\d+$/.test(hostPart)
          ? hostPart
          : fallbackIp;

    return {
      mode: 'local',
      httpPort: actualHttpPort,
      httpsPort: actualHttpsPort,
      primaryIp: activeIp,
      interfaces: currentInterfaces,
      urls: {
        cam: `https://${activeIp}:${actualHttpsPort}/cam?auto=1`,
        camSimple: `https://${activeIp}:${actualHttpsPort}/cam?auto=1&facil=1`,
        tv: `http://${activeIp}:${actualHttpPort}/tv`,
        panel: `http://${activeIp}:${actualHttpPort}/panel`,
        cert: `http://${activeIp}:${actualHttpPort}/cert/camara-tv-ca.crt`,
      },
      rooms: hub.getSummary(),
    };
  };

  const handleRequest = async (req, res, isTls) => {
    const forwardedProto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim();
    const effectiveProto = isTls || forwardedProto === 'https' ? 'https' : 'http';
    const effectiveHost = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const url = new URL(req.url || '/', `${effectiveProto}://${effectiveHost}`);
    const pathname = url.pathname;
    const isSecureContext = isTls || forwardedProto === 'https' || isLoopbackHost(effectiveHost);

    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, mode: cloudMode ? 'cloud' : 'local' }));
      return;
    }

    if (pathname === '/api/info') {
      const overrideIp = url.searchParams.get('ip');
      const info = getServerInfo(req, overrideIp);
      info.apks = await getApkAvailability();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(info));
      return;
    }

    if (pathname.startsWith('/downloads/')) {
      const handled = await serveApkDownload(res, pathname);
      if (handled) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return;
    }

    if (pathname === '/api/rooms/close' && req.method === 'POST') {
      const targetRoom = url.searchParams.get('room') || 'mama';
      const closed = hub.closeRoom(targetRoom);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, closed, rooms: hub.getSummary() }));
      return;
    }

    if (pathname === '/api/qr') {
      const text = url.searchParams.get('text') || getServerInfo(req).urls.cam;
      const dark = url.searchParams.get('dark') || '#0f172a';
      const light = url.searchParams.get('light') || '#ffffff';
      try {
        const svg = await QRCode.toString(text, {
          type: 'svg',
          margin: 1,
          width: 280,
          color: { dark, light },
        });
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(svg);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('QR inválido');
      }
      return;
    }

    if (pathname === '/cert/camara-tv-ca.crt') {
      if (!certs) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('No requerido en modo nube HTTPS.');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="camara-tv-ca.crt"',
      });
      res.end(certs.caCert);
      return;
    }

    // Root route: serve the animated presentation landing page with direct APK downloads
    if (pathname === '/') {
      await serveStaticFile(res, 'landing/index.html');
      return;
    }

    if (pathname === '/cam' || pathname === '/cam/') {
      if (!cloudMode && !isSecureContext && actualHttpsPort) {
        const hostName = effectiveHost.split(':')[0] || getPrimaryLanIp();
        const target = `https://${hostName}:${actualHttpsPort}/cam${url.search}`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildInsecureCameraRedirectHtml(target));
        return;
      }
      await serveStaticFile(res, 'cam/index.html');
      return;
    }

    if (pathname === '/tv' || pathname === '/tv/') {
      await serveStaticFile(res, 'tv/index.html');
      return;
    }

    if (pathname === '/panel' || pathname === '/panel/') {
      await serveStaticFile(res, 'panel/index.html');
      return;
    }

    const served = await serveStaticFile(res, pathname);
    if (!served) {
      try {
        const notFoundHtml = await fs.readFile(path.join(PUBLIC_DIR, '404.html'));
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(notFoundHtml);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Ruta no encontrada');
      }
    }
  };

  const httpServer = http.createServer((req, res) => {
    handleRequest(req, res, false);
  });
  const httpsServer = cloudMode
    ? null
    : https.createServer({ key: certs.key, cert: certs.cert }, (req, res) => {
        handleRequest(req, res, true);
      });

  const wsHttp = hub.attachWebSocketServer(httpServer);
  const wsHttps = httpsServer ? hub.attachWebSocketServer(httpsServer) : null;

  await Promise.all([
    new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(httpPort, host, () => {
        actualHttpPort = httpServer.address().port;
        resolve();
      });
    }),
    httpsServer
      ? new Promise((resolve, reject) => {
          httpsServer.once('error', reject);
          httpsServer.listen(httpsPort, host, () => {
            actualHttpsPort = httpsServer.address().port;
            resolve();
          });
        })
      : Promise.resolve(),
  ]);

  return {
    cloudMode,
    httpServer,
    httpsServer,
    wsHttp,
    wsHttps,
    hub,
    get httpPort() {
      return actualHttpPort;
    },
    get httpsPort() {
      return actualHttpsPort;
    },
    getInfo: () => getServerInfo(),
    async close() {
      await Promise.all([
        new Promise((r) => wsHttp.close(() => r())),
        wsHttps ? new Promise((r) => wsHttps.close(() => r())) : Promise.resolve(),
        new Promise((r) => httpServer.close(() => r())),
        httpsServer ? new Promise((r) => httpsServer.close(() => r())) : Promise.resolve(),
      ]);
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const app = await createAppServer();
    const info = app.getInfo();

    if (app.cloudMode) {
      console.log(`CAMARA TV AULA (Modo Nube) escuchando en puerto ${app.httpPort}`);
    } else {
      const qrTerminal = await QRCode.toString(info.urls.cam, { type: 'terminal', small: true });

      console.log('\n==============================================================');
      console.log('  CAMARA TV AULA - Servidor listo en tu red Wi-Fi');
      console.log('==============================================================');
      console.log(`  1. En el TELEVISOR (o laptop HDMI): ${info.urls.tv}`);
      console.log(`  2. Panel de control en PC:          http://localhost:${info.httpPort}/panel`);
      console.log(`  3. En tu CELULAR (Cámara HTTPS):    ${info.urls.cam}`);
      console.log(`  4. Modo Fácil para Mamá:            ${info.urls.camSimple}`);
      if (info.interfaces.length > 1) {
        console.log('  Otras IPs detectadas:');
        for (const iface of info.interfaces) {
          console.log(`     - ${iface.name}: ${iface.address}${iface.virtual ? ' (virtual)' : ''}`);
        }
      }
      console.log('--------------------------------------------------------------');
      console.log('  Escanea este QR con tu celular para transmitir al instante:');
      console.log(qrTerminal);
      console.log('  Presiona Ctrl+C para detener el servidor.\n');
    }

    const shutdown = async () => {
      await app.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error('Error: El puerto ya está en uso. Cierra la otra ventana o cambia PORT/HTTPS_PORT.');
    } else {
      console.error('Error al iniciar el servidor:', err);
    }
    process.exit(1);
  }
}
