import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { checkTranslations } from './check-i18n.mjs';

const folders = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((f) => rm(f, { recursive: true, force: true })));
});

async function repo(files) {
  const root = await mkdtemp(path.join(tmpdir(), 'mcrs-i18n-'));
  folders.push(root);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

const languages = { 'modules/i18n/languages.json': { en: 'English', de: 'Deutsch' } };

describe('check-i18n', () => {
  it('is happy when every offered language has every key with the same placeholders', async () => {
    const root = await repo({
      ...languages,
      'packages/core-client/i18n/en.json': { 'core.start': 'Running' },
      'packages/core-client/i18n/de.json': { 'core.start': 'Läuft' },
      'modules/tables/i18n/en.json': { 'tables.delete': 'Delete "{label}"?' },
      'modules/tables/i18n/de.json': { 'tables.delete': '„{label}“ löschen?' },
      'modules/demo/client/index.ts': '', // a module without texts
    });

    assert.deepEqual(await checkTranslations(root), []);
  });

  it('finds missing keys, extra keys, other placeholders and missing files', async () => {
    const root = await repo({
      ...languages,
      'modules/tables/i18n/en.json': { 'tables.a': 'A {n}', 'tables.b': 'B' },
      'modules/tables/i18n/de.json': { 'tables.a': 'A {count}', 'tables.c': 'C' },
      'modules/orders/i18n/en.json': { 'orders.x': 'X' },
    });

    assert.deepEqual((await checkTranslations(root)).sort(), [
      'modules/orders/i18n/de.json is missing (the language "de" is offered)',
      'modules/tables/i18n/de.json: "tables.a" has the placeholders {count}, English {n}',
      'modules/tables/i18n/de.json: "tables.b" is missing',
      'modules/tables/i18n/de.json: "tables.c" is not in en.json',
    ]);
  });

  it('finds keys without the module prefix and files that are not JSON', async () => {
    const root = await repo({
      ...languages,
      'modules/tables/i18n/en.json': { 'orders.x': 'X' },
      'modules/tables/i18n/de.json': '{ broken',
    });

    const problems = await checkTranslations(root);
    assert.equal(
      problems[0],
      'modules/tables/i18n/en.json: "orders.x" has to start with "tables."',
    );
    assert.match(problems[1], /de\.json: .*JSON/);
  });
});
