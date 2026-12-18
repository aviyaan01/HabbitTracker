'use strict';

const MAX_AVATAR_DECODED_BYTES = 96 * 1024;
const MAX_IMAGE_WIDTH = 2048;
const MAX_IMAGE_HEIGHT = 2048;

const POLYGLOT_SIGNATURES = [
  Buffer.from('<?php', 'ascii'),
  Buffer.from('<script', 'ascii'),
  Buffer.from('<svg', 'ascii'),
  Buffer.from('<html', 'ascii'),
  Buffer.from('<iframe', 'ascii'),
  Buffer.from('javascript:', 'ascii')
];

function containsPolyglotMarkers(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
  const asciiLower = Buffer.from(buf.toString('latin1').toLowerCase(), 'latin1');
  return POLYGLOT_SIGNATURES.some(sig => asciiLower.includes(sig));
}

function parsePngDimensions(buf) {
  if (buf.length < 24) return null;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buf.subarray(0, 8).equals(sig)) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

function parseJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let pos = 2;
  while (pos + 4 < buf.length) {
    if (buf[pos] !== 0xff) {
      pos += 1;
      continue;
    }
    while (pos < buf.length && buf[pos] === 0xff) pos += 1;
    if (pos >= buf.length) break;
    const marker = buf[pos];
    pos += 1;
    // Standalone markers (TEM, RST0..7, SOI, EOI)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) continue;
    if (pos + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buf.length) break;
    // Start of Frame markers containing image dimensions
    const isSof = (marker >= 0xc0 && marker <= 0xc3) ||
                  (marker >= 0xc5 && marker <= 0xc7) ||
                  (marker >= 0xc9 && marker <= 0xcb) ||
                  (marker >= 0xcd && marker <= 0xcf);
    if (isSof && pos + 7 <= buf.length) {
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      return { width, height };
    }
    pos += segLen;
  }
  return null;
}

function parseWebpDimensions(buf) {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const wMinus1 = buf[24] | (buf[25] << 8) | (buf[26] << 16);
    const hMinus1 = buf[27] | (buf[28] << 8) | (buf[29] << 16);
    return { width: wMinus1 + 1, height: hMinus1 + 1 };
  }
  if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const b1 = buf[21];
    const b2 = buf[22];
    const b3 = buf[23];
    const b4 = buf[24];
    const width = (b1 | ((b2 & 0x3f) << 8)) + 1;
    const height = (((b2 & 0xc0) >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)) + 1;
    return { width, height };
  }
  return null;
}

function validateSafeAvatarDataUri(uri) {
  if (typeof uri !== 'string') {
    return { ok: false, reason: 'Photo URI must be a string' };
  }
  const match = uri.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    return { ok: false, reason: 'Only lowercase data:image/(png|jpeg|jpg|webp);base64 URIs are permitted' };
  }

  const subtype = match[1] === 'jpg' ? 'jpeg' : match[1];
  const rawB64 = match[2].replace(/[\r\n]+/g, '');
  if (!rawB64 || rawB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawB64)) {
    return { ok: false, reason: 'Malformed base64 image payload' };
  }

  const buf = Buffer.from(rawB64, 'base64');
  if (!buf.length || buf.length > MAX_AVATAR_DECODED_BYTES) {
    return { ok: false, reason: `Decoded image exceeds maximum size (${MAX_AVATAR_DECODED_BYTES} bytes)` };
  }

  if (containsPolyglotMarkers(buf)) {
    return { ok: false, reason: 'Prohibited script or markup signature inside image bytes' };
  }

  let dims = null;
  if (subtype === 'png') dims = parsePngDimensions(buf);
  else if (subtype === 'jpeg') dims = parseJpegDimensions(buf);
  else if (subtype === 'webp') dims = parseWebpDimensions(buf);

  if (!dims || !Number.isFinite(dims.width) || !Number.isFinite(dims.height)) {
    return { ok: false, reason: `Image bytes do not match valid ${subtype.toUpperCase()} magic header` };
  }

  if (dims.width < 1 || dims.height < 1 || dims.width > MAX_IMAGE_WIDTH || dims.height > MAX_IMAGE_HEIGHT) {
    return { ok: false, reason: `Image dimensions (${dims.width}x${dims.height}) exceed safe ${MAX_IMAGE_WIDTH}x${MAX_IMAGE_HEIGHT} limit` };
  }

  return { ok: true, mime: `image/${subtype}`, ...dims, bytes: buf.length };
}

module.exports = {
  MAX_AVATAR_DECODED_BYTES,
  MAX_IMAGE_WIDTH,
  MAX_IMAGE_HEIGHT,
  containsPolyglotMarkers,
  parsePngDimensions,
  parseJpegDimensions,
  parseWebpDimensions,
  validateSafeAvatarDataUri
};
