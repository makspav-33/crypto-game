import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveMessageKey, decryptMessage, relayPublicKey } from '../src/utils/dh.js';

// Independent Web Crypto fixture encrypted by the sender.
async function fixture(text, secret = 12, session = 'K1') {
  const material = new TextEncoder().encode(`HackNet/lab4/p=23/g=5/${session}/secret=${secret}`);
  const raw = await crypto.subtle.digest('SHA-256', material);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv: Buffer.from(iv).toString('hex'), ciphertext: Buffer.from(ciphertext).toString('hex') };
}

test('calculate every selectable exponent in the classroom group', () => {
  for (let exponent = 1; exponent <= 21; exponent++) {
    const expected = Number(5n ** BigInt(exponent) % 23n);
    assert.equal(relayPublicKey(exponent, { p: 23, g: 5 }), expected);
  }
});

test('verify and decode a capture in either session', async () => {
  for (const [secret, session, value] of [[12, 'K1', ''], [3, 'K2', 'Архів 🔐']]) {
    const key = await deriveMessageKey(secret, session);
    assert.equal(await decryptMessage(await fixture(value, secret, session), key), value);
  }
});

test('reject the other disclosed session and corrupted tags', async () => {
  const packet = await fixture('private evidence');
  await assert.rejects(decryptMessage(packet, await deriveMessageKey(10, 'K1')), /authentication failed/);
  await assert.rejects(decryptMessage(packet, await deriveMessageKey(12, 'K2')), /authentication failed/);
  const tag = (parseInt(packet.ciphertext.slice(-2), 16) ^ 1).toString(16).padStart(2, '0');
  await assert.rejects(decryptMessage({ ...packet, ciphertext: packet.ciphertext.slice(0, -2) + tag },
    await deriveMessageKey(12, 'K1')), /authentication failed/);
});

test('reject incomplete records and invalid session disclosures', async () => {
  const key = await deriveMessageKey(12, 'K1');
  for (const packet of [{}, { iv: 'ff', ciphertext: '00' }, { iv: 'xx', ciphertext: 'zz' }]) {
    await assert.rejects(decryptMessage(packet, key));
  }
  for (const value of [0, 23, '12', true, undefined]) await assert.rejects(deriveMessageKey(value, 'K1'));
});
