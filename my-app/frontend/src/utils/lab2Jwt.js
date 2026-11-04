const encoder = new TextEncoder();

function base64url(bytes) {
  // UTF-8 bytes, not UTF-16 characters, are encoded into JWT segments.
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function encodeSegment(value) {
  return base64url(encoder.encode(JSON.stringify(value)));
}

export function decodeSegment(segment) {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export function parseObject(json, label) {
  const value = JSON.parse(json);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label}: a JSON object is required.`);
  }
  return value;
}

export async function signJwt(header, payload, secret) {
  if (header.alg !== 'HS256') throw new Error('This lab only supports alg: HS256.');
  if (!secret) throw new Error('Enter a Secret Key.');
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto is unavailable. Open the application via localhost or HTTPS.');
  }
  const input = `${encodeSegment(header)}.${encodeSegment(payload)}`;
  const key = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(input));
  return `${input}.${base64url(new Uint8Array(signature))}`;
}
