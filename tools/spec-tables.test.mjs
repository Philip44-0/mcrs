import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The module table of the specification (section 13) and its table of capabilities (section 7)
 * say what the modules need and provide. The module.json files are the truth; these tests fail
 * when the two drift apart.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_MODULES = ['storage-sqlite', 'auth', 'settings']; // section 12, not in the table

const withoutMajor = (name) => name.replace(/@\d+$/, '');
const capabilityName = (entry) => (typeof entry === 'string' ? entry : entry.name);
const names = (text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort();

async function manifests() {
  const dir = path.join(ROOT, 'modules');
  const list = [];
  for (const folder of await readdir(dir))
    list.push(JSON.parse(await readFile(path.join(dir, folder, 'module.json'), 'utf8')));
  return list;
}

/** The rows of the first table after `heading`: cells of every line that starts with "| `". */
async function tableAfter(heading) {
  const spec = await readFile(path.join(ROOT, 'docs/specification.md'), 'utf8');
  const start = spec.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `the specification has no heading "${heading}"`);
  const rows = [];
  let inTable = false;
  for (const line of spec.slice(start + heading.length + 2).split('\n')) {
    if (line.startsWith('|')) inTable = true;
    else if (inTable) break;
    if (line.startsWith('| `'))
      rows.push(
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
  }
  return rows;
}

describe('the specification and the module.json files', () => {
  it('section 13 names every optional module with its parts, provides, requires and optional', async () => {
    const rows = new Map(
      (await tableAfter('## 13. Optional modules')).map((cells) => [names(cells[0])[0], cells]),
    );

    for (const manifest of await manifests()) {
      if (REQUIRED_MODULES.includes(manifest.id)) continue;
      const row = rows.get(manifest.id);
      assert.ok(row, `module "${manifest.id}" is missing in the table of section 13`);
      const [, parts, provides, needs] = row;
      const [required, optional = ''] = needs.split('(');

      const both = manifest.parts.includes('server') && manifest.parts.includes('client');
      assert.equal(parts, both ? 'both' : manifest.parts.join(', '), `parts of ${manifest.id}`);
      assert.deepEqual(
        names(provides),
        (manifest.provides ?? []).map(capabilityName).map(withoutMajor).sort(),
        `provides of ${manifest.id}`,
      );
      assert.deepEqual(
        names(required),
        (manifest.requires ?? []).map(withoutMajor).sort(),
        `requires of ${manifest.id}`,
      );
      assert.deepEqual(
        names(optional),
        (manifest.optional ?? []).map(withoutMajor).sort(),
        `optional of ${manifest.id}`,
      );
      rows.delete(manifest.id);
    }
    assert.deepEqual([...rows.keys()], [], 'the table names modules that do not exist');
  });

  it('section 7 lists every capability that a module provides', async () => {
    const listed = new Set(
      (await tableAfter('## 7. Capabilities and contracts')).map((cells) => names(cells[0])[0]),
    );

    for (const manifest of await manifests())
      for (const capability of (manifest.provides ?? []).map(capabilityName))
        assert.ok(
          listed.has(capability),
          `"${capability}" (provided by ${manifest.id}) is missing in the table of section 7`,
        );
  });
});
