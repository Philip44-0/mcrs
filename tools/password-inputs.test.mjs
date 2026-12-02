// Every password field of the app has the eye button (mcrs-password-input of core-client, #178).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function* sources(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* sources(full);
    else if (/\.(ts|html)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')) yield full;
  }
}

test('every password field sits in mcrs-password-input', () => {
  const bare = [];
  let fields = 0;
  for (const folder of ['apps/client/src', 'modules', 'packages/core-client/src']) {
    for (const file of sources(path.join(root, folder))) {
      const text = readFileSync(file, 'utf8');
      const all = text.match(/type="password"/g)?.length ?? 0;
      const wrapped = (
        text.match(/<mcrs-password-input\b[\s\S]*?<\/mcrs-password-input>/g) ?? []
      ).filter((block) => block.includes('type="password"')).length;
      fields += all;
      if (all !== wrapped) bare.push(path.relative(root, file));
    }
  }
  assert.ok(fields > 0, 'no password field found: the check looks in the wrong place');
  assert.deepEqual(bare, []);
});
