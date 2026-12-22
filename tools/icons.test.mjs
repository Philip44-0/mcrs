// The icons of the app: the browser tab, the installed app and the logo in the top bar.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (name) => path.join(root, name);
const text = (name) => readFileSync(file(name), 'utf8');

/** The letter drawings (path data) of a file: the paths of the group with `fill-rule="evenodd"`. */
const letters = (name) => {
  const group = text(name).match(/<g[^>]*fill-rule="evenodd"[^>]*>([\s\S]*?)<\/g>/)?.[1] ?? '';
  return [...group.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
};

/** Width and height of the viewBox of a vector file. */
const box = (name) => {
  const [, , width, height] = text(name)
    .match(/viewBox="([^"]+)"/)[1]
    .split(' ')
    .map(Number);
  return { width, height };
};

const at = (name) => `apps/client/public/${name}.svg`;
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

test('the tab icon and the two marks are square; the logo with the name beside it is wide', () => {
  for (const name of ['favicon', 'logo-square', 'logo-mark']) {
    const { width, height } = box(at(name));
    assert.equal(width, height, name);
  }
  const { width, height } = box(at('logo'));
  assert.ok(width > 2 * height);
});

test('no vector icon needs a font or a picture, so each stays sharp at every size', () => {
  for (const name of ['favicon', 'logo-square', 'logo-mark', 'logo'])
    assert.doesNotMatch(text(at(name)), /<text|<image|font-family/, name);
});

test('every logo with the name spells MCRS with the same letters', () => {
  const square = letters(at('logo-square'));
  assert.equal(square.length, 4);
  assert.deepEqual(letters(at('logo')), square);
  assert.deepEqual(letters('packages/core-client/src/logo.ts'), square);
});

test('the tab icon is the square mark itself, so it is never drawn in other proportions', () => {
  // from the root element on: the comment above it says what each file is for
  const drawing = (name) => text(at(name)).slice(text(at(name)).indexOf('<svg'));
  assert.equal(drawing('favicon'), drawing('logo-mark'));
});

test('the tab icon and the square mark leave the name out', () => {
  const name = letters(at('logo-square'));
  for (const file of [at('favicon'), at('logo-mark')])
    for (const letter of name) assert.ok(!text(file).includes(letter), file);
});

test('the folder logos/ holds the four logos, the very files the app serves', () => {
  for (const name of ['favicon', 'logo-square', 'logo-mark', 'logo'])
    assert.equal(text(`logos/${name}.svg`), text(at(name)), name);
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
