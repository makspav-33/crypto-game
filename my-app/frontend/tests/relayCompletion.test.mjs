import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let vite, Workbench;
before(async () => {
  vite = await createServer({
    configFile: false,
    cacheDir: 'node_modules/.vite-relay-tests',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
  });
  ({ Workbench } = await vite.ssrLoadModule('/src/pages/Lab4DH.jsx'));
});
after(() => vite?.close());

function render(stage, fields = {}) {
  const state = { stage, group: { g: 5, p: 23 }, originals: { Alice: 8, Bob: 19 },
    sent: {}, completion: { reward: 1000 }, payout: 1000, ...fields };
  return renderToStaticMarkup(React.createElement(Workbench, { state }));
}

test('each original requires interception before its replacement controls appear', () => {
  for (const [sender, recipient] of [['alice', 'BOB'], ['bob', 'ALICE']]) {
    const original = render(sender + '_wire');
    assert.match(original, /INTERCEPT PACKET/);
    assert.doesNotMatch(original, /<select/);
    const held = render(sender + '_held');
    assert.equal((held.match(/<select/g) || []).length, 1);
    assert.doesNotMatch(held, /<input/);
    assert.match(held, new RegExp('<button[^>]*disabled[^>]*>REPLACE &amp; FORWARD TO ' + recipient));
  }
});

test('reconstruction requires an explicit key and delivery uses the prepared packet', () => {
  const editor = render('message_open', { source: 'Original payment' });
  assert.equal((editor.match(/type="radio"/g) || []).length, 2);
  assert.doesNotMatch(editor, /checked/);
  assert.match(editor, /disabled[^>]*>ENCRYPT MODIFIED MESSAGE/);
  const ready = render('packet_ready', { packet: { ciphertext: '12'.repeat(64) } });
  assert.match(ready, /PACKET READY FOR DELIVERY/);
  assert.match(ready, /FORWARD TO BOB/);
  assert.doesNotMatch(ready, /type="radio"/);
});

test('the delivery receipt offers an immediate exit and an optional defense', () => {
  const html = render('complete');
  assert.match(html, />CONTRACT COMPLETED<\/h2>/);
  assert.match(html, /\$1,000 credited/);
  assert.match(html, /<button[^>]*>RETURN TO MARKETPLACE<\/button>/);
  assert.match(html, /<button[^>]*>Optional defense/);
});

test('a resumed defense result offers both finish and replay', () => {
  const html = render('blocked');
  assert.match(html, />DEFENSE COMPLETED<\/h2>/);
  assert.match(html, /<button[^>]*>FINISH CONTRACT /);
  assert.match(html, /<button[^>]*>REPLAY /);
});
