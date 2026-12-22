// The icons of the app: the browser tab, the installed app and the logo in the top bar.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (name) => path.join(root, name);
const text = (name) => readFileSync(file(name), 'utf8');

/** The letter drawings (path data) of a file, in their order. */
const letters = (name) => [...text(name).matchAll(/<path[^>]*?\sd="([^"]+)"/g)].map((m) => m[1]);

test('the page links the icon of the browser tab, as a vector and as .ico', () => {
  const page = text('apps/client/src/index.html');
  assert.match(page, /<link rel="icon" type="image\/svg\+xml" href="favicon\.svg"/);
  assert.match(page, /<link rel="icon" href="favicon\.ico" sizes="32x32"/);
});

test('favicon.ico holds 16, 32 and 48 pixel images', () => {
  const ico = readFileSync(file('apps/client/public/favicon.ico'));
  const count = ico.readUInt16LE(4);
  const sizes = Array.from({ length: count }, (_, i) => ico[6 + 16 * i]);
  assert.deepEqual(sizes, [16, 32, 48]);
});

test('the tab icon and the logo spell MCRS with the same letters', () => {
  const favicon = letters('apps/client/public/favicon.svg');
  assert.equal(favicon.length, 4);
  assert.deepEqual(letters('apps/client/public/logo.svg'), favicon);
  assert.deepEqual(letters('packages/core-client/src/logo.ts'), favicon);
});

// The pwa module can be removed or rewritten (spec 1): then it brings its own icons, or none.
const manifest = 'modules/pwa/public/manifest.webmanifest';
test(
  'every icon of the web manifest has the size it says',
  { skip: !existsSync(file(manifest)) },
  () => {
    const { icons } = JSON.parse(text(manifest));
    assert.ok(icons.length >= 3);
    for (const icon of icons) {
      const png = readFileSync(file(`modules/pwa/public${icon.src.replace('/pwa', '')}`));
      assert.equal(png.subarray(1, 4).toString(), 'PNG', icon.src);
      assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
    }
  },
);
