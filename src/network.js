import os from 'node:os';

const VIRTUAL_NAME_RE = /(vethernet|wsl|hyper-v|vmware|virtualbox|vbox|docker|loopback|tailscale|zerotier|hamachi|tunnel|teredo|isatap)/i;
const PREFERRED_NAME_RE = /(wi-?fi|wlan|wireless|ethernet|eth\d|en\d)/i;

/**
 * Score a network interface so physical Wi-Fi / LAN adapters appear first
 * and virtual hypervisor / VPN adapters appear last.
 */
function scoreInterface(name, address) {
  let score = 0;
  if (PREFERRED_NAME_RE.test(name)) score += 50;
  if (VIRTUAL_NAME_RE.test(name)) score -= 100;
  if (address.startsWith('192.168.')) score += 30;
  else if (address.startsWith('10.')) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address)) score += 5;
  return score;
}

/**
 * Return active non-internal IPv4 network interfaces ordered by suitability for LAN streaming.
 * @returns {Array<{ name: string, address: string, netmask: string, virtual: boolean, score: number }>}
 */
export function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const results = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue; // link-local APIPA
      results.push({
        name,
        address: entry.address,
        netmask: entry.netmask,
        virtual: VIRTUAL_NAME_RE.test(name),
        score: scoreInterface(name, entry.address),
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  return results;
}

/**
 * Pick the most likely Wi-Fi / LAN IPv4 address for classroom devices.
 * Falls back to 127.0.0.1 if offline.
 */
export function getPrimaryLanIp() {
  const list = getLanAddresses();
  return list.length > 0 ? list[0].address : '127.0.0.1';
}
