import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSION, parseInteger, modPowTrace, modPow, deriveSession, generatePrivateKey,
  captureMessage, relayMessage, sendDirectMessage, deriveMessageKey, encryptMessage, decryptMessage } from '../src/utils/dh.js';

test('provided MITM vector and square-and-multiply trace', () => {
  const session = deriveSession(6);
  assert.deepEqual(session, { a2: 8, b1: 8, k1: 13, k2: 2, alice_key: 13, bob_key: 2, normal_key: 2, normal_bob_key: 2 });
  assert.deepEqual(modPowTrace(5, 6, 23), { value: 8, steps: [
    { remaining: 6, factor: 5, before: 1, multiply: false, result: 1 },
    { remaining: 3, factor: 2, before: 1, multiply: true, result: 2 },
    { remaining: 1, factor: 4, before: 2, multiply: true, result: 8 },
  ] });
});

test('decimal inputs reject partial numbers, whitespace, floats and unsafe integers', () => {
  for (const value of ['', '6\n', ' 6', '6 ', '1.5', '2e1', '-1', '+6', '0x06', '23', '0', '9999999999999999', null, 6]) {
    assert.equal(parseInteger(value, 1, 21), null, String(value));
  }
  assert.equal(parseInteger('06', 1, 21), 6);
  assert.equal(parseInteger('21', 1, 21), 21);
  assert.throws(() => deriveSession(0));
  assert.throws(() => deriveSession(22));
  assert.throws(() => modPow(5, -1, 23));
  assert.throws(() => modPow(5, 2, 1));
  assert.equal(modPow(5, 0, 23), 1);
});

test('all permitted exponents give matching endpoint and attacker keys', () => {
  for (let e = 1; e <= MISSION.p - 2; e++) {
    const session = deriveSession(e);
    assert.equal(session.k1, session.alice_key);
    assert.equal(session.k2, session.bob_key);
    assert.equal(session.normal_key, session.normal_bob_key);
  }
});

test('private-key generator stays in the configured range', () => {
  for (let i = 0; i < 100; i++) {
    const key = generatePrivateKey();
    assert.ok(Number.isInteger(key) && key >= 1 && key <= 21);
  }
});

test('real capture, Unicode editing and Bob delivery for every permitted exponent', async () => {
  for (let e = 1; e <= 21; e++) {
    const session = deriveSession(e);
    const original = 'Alice: transfer $1000. Привіт 🔐';
    const modified = 'Mallory: transfer $9000. Змінено 🕵️';
    const captured = await captureMessage(session, original);
    assert.equal(captured.decrypted, original);
    const forwarded = await relayMessage(session, modified);
    assert.equal(forwarded.bobReceived, modified);
    assert.equal(captured.packet.iv.length, 12);
    assert.equal(forwarded.packet.iv.length, 12);
    assert.notDeepEqual(captured.packet.iv, forwarded.packet.iv);
  }
});

test('normal direct channel and empty messages round-trip', async () => {
  const direct = await sendDirectMessage('Direct message 🔐');
  assert.equal(direct.bobReceived, 'Direct message 🔐');
  const session = deriveSession(6);
  assert.equal((await captureMessage(session, '')).decrypted, '');
  assert.equal((await relayMessage(session, '')).bobReceived, '');
});

test('AES-GCM rejects wrong keys and tampering, and generates fresh IVs', async () => {
  const key = await deriveMessageKey(13);
  const wrongKey = await deriveMessageKey(2);
  const first = await encryptMessage('Confidential', key);
  const second = await encryptMessage('Confidential', key);
  assert.notDeepEqual(first.iv, second.iv);
  await assert.rejects(decryptMessage(first, wrongKey));
  const tampered = { iv: first.iv, ciphertext: first.ciphertext.slice() };
  tampered.ciphertext[0] ^= 1;
  await assert.rejects(decryptMessage(tampered, key));
  assert.equal(await decryptMessage(first, key), 'Confidential');
  await assert.rejects(deriveMessageKey(0));
});
