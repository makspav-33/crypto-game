// Read-only Web Crypto tools for the two archived packet captures.
export async function deriveMessageKey(sharedSecret) {
  if (!Number.isInteger(sharedSecret) || sharedSecret < 1 || sharedSecret >= 23) {
    throw new Error('Invalid disclosed session key.');
  }
  if (!globalThis.crypto?.subtle) throw new Error('Packet verification requires HTTPS or localhost.');
  const material = new TextEncoder().encode(`HackNet/lab4/p=23/g=5/secret=${sharedSecret}`);
  const raw = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
}

function bytes(hex) {
  if (typeof hex !== 'string' || !/^(?:[a-f0-9]{2})+$/i.test(hex)) throw new Error('Malformed packet.');
  return Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
}

export async function decryptMessage(packet, key) {
  const iv = bytes(packet.iv);
  const ciphertext = bytes(packet.ciphertext);
  if (iv.length !== 12 || ciphertext.length < 16) throw new Error('Incomplete packet.');
  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  } catch {
    throw new Error('AES-GCM authentication failed. Check the session key and packet integrity.');
  }
}
