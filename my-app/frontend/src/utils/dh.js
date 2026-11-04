export const MISSION = Object.freeze({ p: 23, g: 5, alice_public_A: 8, bob_public_B: 19 });
// These private values belong only to the simulated endpoints, not the verifier.
const ALICE_PRIVATE = 6;
const BOB_PRIVATE = 15;

export function parseInteger(value, minimum, maximum) {
  if (typeof value !== 'string' || !value.length || /[^0-9]/.test(value) || value.length > 10) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum && number <= maximum ? number : null;
}

export function modPowTrace(base, exponent, modulus) {
  if (![base, exponent, modulus].every(Number.isSafeInteger) || base < 0 || exponent < 0 || modulus < 2) {
    throw new Error('Modular exponentiation requires non-negative safe integers and modulus ≥ 2.');
  }
  let factor = BigInt(base) % BigInt(modulus);
  let remaining = BigInt(exponent);
  let result = 1n;
  const p = BigInt(modulus), steps = [];
  while (remaining > 0n) {
    const before = result;
    const multiply = (remaining & 1n) === 1n;
    if (multiply) result = result * factor % p;
    steps.push({ remaining: Number(remaining), factor: Number(factor), before: Number(before), multiply, result: Number(result) });
    factor = factor * factor % p;
    remaining >>= 1n;
  }
  return { value: Number(result), steps };
}

export const modPow = (base, exponent, modulus) => modPowTrace(base, exponent, modulus).value;

export function deriveSession(e) {
  if (!Number.isInteger(e) || e < 1 || e > MISSION.p - 2) throw new Error('Private key e must be between 1 and 21.');
  const { p, g, alice_public_A: A, bob_public_B: B } = MISSION;
  const spoofed = modPow(g, e, p);
  return {
    a2: spoofed, b1: spoofed, k1: modPow(A, e, p), k2: modPow(B, e, p),
    alice_key: modPow(spoofed, ALICE_PRIVATE, p),
    bob_key: modPow(spoofed, BOB_PRIVATE, p),
    normal_key: modPow(B, ALICE_PRIVATE, p),
    normal_bob_key: modPow(A, BOB_PRIVATE, p),
  };
}

function webCrypto() {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto is unavailable. Open this application via localhost or HTTPS.');
  return globalThis.crypto;
}

export function generatePrivateKey() {
  const crypto = webCrypto(), range = MISSION.p - 2;
  const limit = Math.floor(2 ** 32 / range) * range;
  const values = new Uint32Array(1);
  do { crypto.getRandomValues(values); } while (values[0] >= limit);
  return values[0] % range + 1;
}

export async function deriveMessageKey(sharedSecret) {
  if (!Number.isInteger(sharedSecret) || sharedSecret < 1 || sharedSecret >= MISSION.p) {
    throw new Error('Invalid demo session key.');
  }
  const crypto = webCrypto();
  // Domain separation for this classroom channel. Small DH secrets remain guessable.
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`HackNet/lab4/p=${MISSION.p}/g=${MISSION.g}/secret=${sharedSecret}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptMessage(plaintext, key) {
  const crypto = webCrypto();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

export async function decryptMessage(packet, key) {
  const plaintext = await webCrypto().subtle.decrypt({ name: 'AES-GCM', iv: packet.iv }, key, packet.ciphertext);
  return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
}

export const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function captureMessage(session, plaintext) {
  // Alice and Mallory derive their keys independently, then exchange a real packet.
  const [aliceKey, malloryKey] = await Promise.all([deriveMessageKey(session.alice_key), deriveMessageKey(session.k1)]);
  const packet = await encryptMessage(plaintext, aliceKey);
  const decrypted = await decryptMessage(packet, malloryKey);
  return { packet, decrypted };
}

export async function relayMessage(session, modifiedText) {
  const [malloryKey, bobKey] = await Promise.all([deriveMessageKey(session.k2), deriveMessageKey(session.bob_key)]);
  const packet = await encryptMessage(modifiedText, malloryKey);
  const bobReceived = await decryptMessage(packet, bobKey);
  return { packet, bobReceived };
}

export async function sendDirectMessage(plaintext) {
  const session = deriveSession(6);
  const [aliceKey, bobKey] = await Promise.all([deriveMessageKey(session.normal_key), deriveMessageKey(session.normal_bob_key)]);
  const packet = await encryptMessage(plaintext, aliceKey);
  return { packet, bobReceived: await decryptMessage(packet, bobKey) };
}
