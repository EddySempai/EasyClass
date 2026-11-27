import fs from 'node:fs/promises';
import path from 'node:path';
import selfsigned from 'selfsigned';

const DAY_MS = 24 * 60 * 60 * 1000;

function makeValidity(days) {
  const notBeforeDate = new Date(Date.now() - DAY_MS);
  const notAfterDate = new Date(Date.now() + days * DAY_MS);
  return { notBeforeDate, notAfterDate };
}

function buildSanList(lanIps) {
  const uniqueIps = Array.from(new Set(['127.0.0.1', ...lanIps.filter(Boolean)]));
  const altNames = [{ type: 2, value: 'localhost' }];
  for (const ip of uniqueIps) {
    altNames.push({ type: 7, ip });
  }
  altNames.push({ type: 7, ip: '::1' });
  return { uniqueIps, altNames };
}

async function readJsonSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isLeafCertValid(cached, expectedIps) {
  if (!cached || !cached.cert || !cached.private || !cached.expiresAt || !Array.isArray(cached.ips)) {
    return false;
  }
  // Renew if expiring within 30 days or if LAN IPs changed
  if (Date.now() + 30 * DAY_MS > cached.expiresAt) return false;
  return expectedIps.every((ip) => cached.ips.includes(ip));
}

/**
 * Ensure a local CA and a LAN-SAN leaf certificate exist and cover all current LAN IPs.
 * Validity is kept <= 365 days on the leaf cert to satisfy iOS Safari / Chrome TLS limits.
 */
export async function ensureCertificates(lanIps, certDir) {
  await fs.mkdir(certDir, { recursive: true });

  const caFile = path.join(certDir, 'ca.json');
  const leafFile = path.join(certDir, 'server.json');
  const caCrtFile = path.join(certDir, 'camara-tv-ca.crt');

  let ca = await readJsonSafe(caFile);
  if (!ca || !ca.cert || !ca.private || !ca.expiresAt || Date.now() + 30 * DAY_MS > ca.expiresAt) {
    const { notBeforeDate, notAfterDate } = makeValidity(1800);
    const caResult = await selfsigned.generate(
      [
        { name: 'commonName', value: 'Camara TV Aula Local CA' },
        { name: 'organizationName', value: 'Camara TV Aula' },
      ],
      {
        keySize: 2048,
        algorithm: 'sha256',
        notBeforeDate,
        notAfterDate,
        extensions: [
          { name: 'basicConstraints', cA: true, critical: true },
          { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
        ],
      }
    );
    ca = {
      cert: caResult.cert,
      private: caResult.private,
      expiresAt: notAfterDate.getTime(),
    };
    await fs.writeFile(caFile, JSON.stringify(ca, null, 2), 'utf8');
    await fs.writeFile(caCrtFile, ca.cert, 'utf8');
  }

  const { uniqueIps, altNames } = buildSanList(lanIps);
  let leaf = await readJsonSafe(leafFile);

  if (!isLeafCertValid(leaf, uniqueIps)) {
    const { notBeforeDate, notAfterDate } = makeValidity(365);
    const leafResult = await selfsigned.generate(
      [
        { name: 'commonName', value: uniqueIps[1] || 'localhost' },
        { name: 'organizationName', value: 'Camara TV Aula' },
      ],
      {
        keySize: 2048,
        algorithm: 'sha256',
        notBeforeDate,
        notAfterDate,
        ca: { key: ca.private, cert: ca.cert },
        extensions: [
          { name: 'basicConstraints', cA: false, critical: true },
          { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
          { name: 'extKeyUsage', serverAuth: true },
          { name: 'subjectAltName', altNames },
        ],
      }
    );
    leaf = {
      cert: leafResult.cert,
      private: leafResult.private,
      ips: uniqueIps,
      expiresAt: notAfterDate.getTime(),
    };
    await fs.writeFile(leafFile, JSON.stringify(leaf, null, 2), 'utf8');
  }

  return {
    key: leaf.private,
    cert: leaf.cert,
    caCert: ca.cert,
    ips: leaf.ips,
  };
}
