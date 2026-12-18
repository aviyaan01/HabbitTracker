'use strict';

/**
 * Network / SSRF & Redirect safety helpers (zero dependencies).
 * Used to validate external HTTPS avatar URLs, block loopback/RFC1918/metadata SSRF,
 * and sanitize internal redirect paths.
 */

const dns = require('dns').promises;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data'
]);

function parseNumericIpv4(hostname) {
  const host = String(hostname || '').toLowerCase().trim();
  if (!host) return null;

  // Single 32-bit decimal integer (e.g. 2130706433) or hex (0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    const num = host.startsWith('0x') ? parseInt(host, 16) : parseInt(host, 10);
    if (!Number.isFinite(num) || num < 0 || num > 0xffffffff) return null;
    return [
      (num >>> 24) & 0xff,
      (num >>> 16) & 0xff,
      (num >>> 8) & 0xff,
      num & 0xff
    ];
  }

  // Dotted notation (supports decimal/octal/hex parts accepted by some resolvers)
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets = [];
  for (const p of parts) {
    if (!/^(?:0x[0-9a-f]+|0[0-7]*|[1-9]\d*)$/i.test(p)) return null;
    let val;
    if (/^0x/i.test(p)) val = parseInt(p, 16);
    else if (p.length > 1 && p.startsWith('0')) val = parseInt(p, 8);
    else val = parseInt(p, 10);
    if (!Number.isFinite(val) || val < 0 || val > 255) return null;
    octets.push(val);
  }
  return octets;
}

function isPrivateIpv4Octets(octets) {
  if (!octets || octets.length !== 4) return false;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ipOrHost) {
  const clean = String(ipOrHost || '').replace(/^\[|\]$/g, '').toLowerCase().trim();
  if (!clean) return true;

  const v4 = parseNumericIpv4(clean);
  if (v4) return isPrivateIpv4Octets(v4);

  // Strip IPv6 zone ID (e.g. fe80::1%eth0)
  const noZone = clean.split('%')[0];
  if (noZone === '::' || noZone === '::1' || /^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(noZone)) {
    return true;
  }

  // IPv4-mapped IPv6 dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1)
  const mappedDotted = noZone.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    const oct = parseNumericIpv4(mappedDotted[1]);
    if (oct) return isPrivateIpv4Octets(oct);
  }
  const mappedHex = noZone.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4Octets([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
  }
  const compatDotted = noZone.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
  if (compatDotted) {
    const oct = parseNumericIpv4(compatDotted[1]);
    if (oct) return isPrivateIpv4Octets(oct);
  }

  // Unique local fc00::/7 (fc.. / fd..) or link-local fe80::/10 (fe8.. / fe9.. / fea.. / feb..)
  if (/^(?:fc|fd)[0-9a-f]{2}:/.test(noZone) || /^fe[89ab][0-9a-f]:/.test(noZone)) {
    return true;
  }

  return false;
}

function isSafeExternalHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (/[\x00-\x1f\x7f\s"'<>\\]/.test(rawUrl)) return false;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase().trim();
  if (!host) return false;
  if (BLOCKED_HOSTNAMES.has(host)) return false;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return false;

  if (isPrivateOrReservedIp(host)) return false;
  // Require at least one dot for non-IP hostnames so single-label intranet hosts (e.g. http://redis) cannot pass
  if (!host.includes('.')) return false;

  return true;
}

async function resolveAndAssertSafeUrl(rawUrl) {
  if (!isSafeExternalHttpsUrl(rawUrl)) {
    return { safe: false, reason: 'URL failed static SSRF policy check.' };
  }
  const { hostname } = new URL(rawUrl);
  const cleanHost = hostname.replace(/^\[|\]$/g, '');
  const records = await dns.lookup(cleanHost, { all: true });
  if (!records || records.length === 0) {
    return { safe: false, reason: 'DNS resolution returned no addresses.' };
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      return { safe: false, reason: 'Resolved IP belongs to a private or reserved network range.' };
    }
  }
  return { safe: true, addresses: records.map(r => r.address) };
}

function sanitizeInternalRedirect(target, fallback = '/index.html') {
  if (!target || typeof target !== 'string') return fallback;
  if (/[\x00-\x1f\x7f]/.test(target)) return fallback;
  const clean = target.trim();
  if (!clean.startsWith('/')) return fallback;
  if (clean.startsWith('//') || clean.startsWith('/\\') || clean.includes('\\')) return fallback;
  return clean;
}

module.exports = {
  parseNumericIpv4,
  isPrivateOrReservedIp,
  isSafeExternalHttpsUrl,
  resolveAndAssertSafeUrl,
  sanitizeInternalRedirect
};
