/**
 * Checks the language files (spec 11.5): for every folder with texts (`modules/<id>/i18n/` and the
 * core's `packages/core-client/i18n/`), `en.json` is the reference, and every language listed in
 * `modules/i18n/languages.json` has to have a file with exactly the same keys and the same `{name}`
 * placeholders in each text. Keys start with the module's id (`core.` for the core).
 *
 * Usage: node tools/check-i18n.mjs        (exit code 1 when something is wrong)
 */
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const placeholders = (text) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',');

async function readTexts(file, problems) {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      problems.push(`${file}: has to be an object of keys and texts`);
      return null;
    }
    for (const [key, text] of Object.entries(value))
      if (typeof text !== 'string') problems.push(`${file}: "${key}" is not a text`);
    return value;
  } catch (error) {
    problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** All problems found in the repository at `repoRoot` (empty when everything is fine). */
export async function checkTranslations(repoRoot = REPO_ROOT) {
  const problems = [];
  const relative = (file) => path.relative(repoRoot, file).split(path.sep).join('/');

  const listFile = path.join(repoRoot, 'modules', 'i18n', 'languages.json');
  const listed = existsSync(listFile) ? await readTexts(listFile, problems) : { en: 'English' };
  const languages = Object.keys(listed ?? {}).filter((code) => code !== 'en');

  const folders = [{ prefix: 'core', dir: path.join(repoRoot, 'packages', 'core-client', 'i18n') }];
  const modulesDir = path.join(repoRoot, 'modules');
  if (existsSync(modulesDir))
    for (const id of (await readdir(modulesDir)).sort())
      folders.push({ prefix: id, dir: path.join(modulesDir, id, 'i18n') });

  for (const { prefix, dir } of folders) {
    const enFile = path.join(dir, 'en.json');
    if (!existsSync(enFile)) continue;
    const en = await readTexts(enFile, problems);
    if (en === null) continue;
    for (const key of Object.keys(en))
      if (!key.startsWith(`${prefix}.`))
        problems.push(`${relative(enFile)}: "${key}" has to start with "${prefix}."`);

    for (const language of languages) {
      const file = path.join(dir, `${language}.json`);
      if (!existsSync(file)) {
        problems.push(`${relative(file)} is missing (the language "${language}" is offered)`);
        continue;
      }
      const texts = await readTexts(file, problems);
      if (texts === null) continue;
      for (const key of Object.keys(en)) {
        if (!(key in texts)) problems.push(`${relative(file)}: "${key}" is missing`);
        else if (placeholders(texts[key]) !== placeholders(en[key]))
          problems.push(
            `${relative(file)}: "${key}" has the placeholders {${placeholders(texts[key])}}, English {${placeholders(en[key])}}`,
          );
      }
      for (const key of Object.keys(texts))
        if (!(key in en)) problems.push(`${relative(file)}: "${key}" is not in en.json`);
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = await checkTranslations();
  for (const problem of problems) console.error(`check-i18n: ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log('check-i18n: every language has every text');
}
