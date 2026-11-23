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

function render(stage) {
  const state = { stage, completion: { reward: 1000 }, payout: 1000 };
  return renderToStaticMarkup(React.createElement(Workbench, { state }));
}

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
