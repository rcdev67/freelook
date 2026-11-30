// Prüft, ob jeder Text der Oberfläche eine englische Fassung hat.
//
// Sucht im Quelltext alle Aufrufe t('…') und vergleicht sie mit der Tabelle
// in src/i18n/en.ts. Fehlt eine Übersetzung, bricht der Bau ab. Einträge der
// Tabelle, die niemand mehr benutzt, werden nur gemeldet.
//
// Aufruf: npm run check:i18n          (prüfen)
//         npm run check:i18n -- --list (alle Texte ausgeben)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { en } from '../src/i18n/en.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx?$/.test(entry.name) && !full.includes(`${path.sep}i18n${path.sep}`) ? [full] : [];
  });
}

const call = /(?<![\w.])t\(\s*'((?:[^'\\]|\\.)*)'/g;
const used = new Map();
for (const file of [...sources(path.join(root, 'src')), ...sources(path.join(root, 'electron'))]) {
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(call)) {
    // Dieselben Regeln wie im Quelltext: \n ist ein Zeilenumbruch, \' ein Apostroph.
    const key = match[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
    if (!used.has(key)) used.set(key, path.relative(root, file));
  }
}

if (process.argv.includes('--list')) {
  for (const key of used.keys()) console.log(JSON.stringify(key));
  process.exit(0);
}

const missing = [...used].filter(([key]) => !(key in en));
const unused = Object.keys(en).filter((key) => !used.has(key));
const placeholders = [...used.keys()].filter((key) => {
  if (!(key in en)) return false;
  const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  return names(key) !== names(en[key]);
});

for (const key of unused) console.warn(`Unbenutzt in en.ts: ${JSON.stringify(key)}`);
for (const [key, file] of missing) console.error(`Ohne englische Fassung (${file}): ${JSON.stringify(key)}`);
for (const key of placeholders) console.error(`Platzhalter weichen ab: ${JSON.stringify(key)} -> ${JSON.stringify(en[key])}`);

if (missing.length || placeholders.length) process.exit(1);
console.log(`${used.size} Texte, alle mit englischer Fassung.`);
