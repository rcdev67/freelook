// Prüft den Export und Import der Konten (Verschlüsselung, Zusammenführen) und
// den Zwischenspeicher für die Arbeit ohne Verbindung. Braucht weder Netz noch
// ein laufendes FreeLook.
//
// Aufruf: npm run test:transfer

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DiskCache, isConnectionError } from '../electron/cache';
import { exportableData, mergeBundle, seal, unseal, type Bundle } from '../electron/transfer';

const bundle: Bundle = {
  created: '2026-12-11T10:00:00.000Z',
  app: '0.7.0',
  accounts: [
    { id: 'a1', email: 'anna@example.org', name: 'Anna', password: 'geheim-ä-1', settings: { protocol: 'imap' } },
    { id: 'a2', email: 'Bernd@Example.org', name: 'Bernd', password: null, settings: { protocol: 'jmap' } },
  ],
  data: {
    settings: { theme: 'dark', signatures: { a1: { text: 'Gruß Anna' }, a2: { text: 'Gruß Bernd' } } },
    rules: [{ id: 'r1', accountId: 'a1' }, { id: 'r2', accountId: 'a2' }],
    contacts: [{ id: 'k1', name: 'Clara' }],
    outbox: [{ id: 'o1' }],
    rulesSeen: { a1: '2026-12-01' },
  },
};

// ---- Verschlüsselung -------------------------------------------------------
const sealed = seal(bundle, 'ein langes Kennwort');
assert.ok(!sealed.includes('geheim'), 'das Kennwort eines Kontos steht nicht lesbar in der Datei');
assert.ok(!sealed.includes('anna@example.org'), 'auch die Adressen sind verschlüsselt');
assert.deepEqual(unseal<Bundle>(sealed, 'ein langes Kennwort'), bundle);
assert.throws(() => unseal(sealed, 'falsches Kennwort'), /Kennwort passt nicht/);
assert.throws(() => seal(bundle, 'kurz'), /mindestens 8/);
assert.throws(() => unseal('kein json', 'x'), /keine Exportdatei/);
assert.throws(() => unseal('{"format":"anders"}', 'x'), /keine Exportdatei/);
const tampered = JSON.parse(sealed) as { data: string };
tampered.data = Buffer.from('verändert').toString('base64');
assert.throws(() => unseal(JSON.stringify(tampered), 'ein langes Kennwort'), /Kennwort passt nicht/, 'eine veränderte Datei wird nicht gelesen');
assert.notEqual(seal(bundle, 'ein langes Kennwort'), sealed, 'jede Datei bekommt ein eigenes Salz');

// ---- Was nicht mit auf den anderen Rechner geht ----------------------------
assert.deepEqual(Object.keys(exportableData(bundle.data)).sort(), ['contacts', 'rules', 'settings']);

// ---- Frisches FreeLook: alles wird angelegt --------------------------------
const fresh = mergeBundle([], { rulesSeen: { x: '1' } }, bundle);
assert.deepEqual(fresh.add.map((a) => a.id), ['a1', 'a2']);
assert.deepEqual(fresh.skipped, []);
assert.equal(fresh.dataReplaced, true);
assert.deepEqual(fresh.data.contacts, bundle.data.contacts);
assert.deepEqual(fresh.data.settings, bundle.data.settings);
assert.equal(fresh.data.outbox, undefined, 'vorgemerkte Nachrichten wandern nicht mit');
assert.deepEqual(fresh.data.rulesSeen, { x: '1' }, 'der eigene Stand der Regeln bleibt');

// ---- Es gibt schon Konten: nur das Fehlende kommt dazu ---------------------
const local = {
  settings: { theme: 'light', signatures: { z9: { text: 'Eigene' } } },
  rules: [{ id: 'r0', accountId: 'z9' }],
  contacts: [{ id: 'k9', name: 'Dora' }],
};
const merged = mergeBundle([{ id: 'z9', email: 'bernd@example.org' }], local, bundle);
assert.deepEqual(merged.add.map((a) => a.id), ['a1'], 'Bernd gibt es hier schon (gleiche Adresse, andere Schreibweise)');
assert.deepEqual(merged.skipped, ['Bernd@Example.org']);
assert.equal(merged.dataReplaced, false);
assert.deepEqual(merged.data.settings, { theme: 'light', signatures: { z9: { text: 'Eigene' }, a1: { text: 'Gruß Anna' } } });
assert.deepEqual(merged.data.rules, [{ id: 'r0', accountId: 'z9' }, { id: 'r1', accountId: 'a1' }]);
assert.deepEqual(merged.data.contacts, local.contacts, 'eigene Kontakte bleiben unberührt');

// ---- Zwischenspeicher ------------------------------------------------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'freelook-test-'));
try {
  const cache = new DiskCache(root);
  assert.equal(cache.get('k1', 'message', '7:INBOX'), null);
  assert.equal(cache.has('k1', 'message', '7:INBOX'), false);
  cache.put('k1', 'message', '7:INBOX', { subject: 'Grüße', html: '<p>ä</p>' });
  cache.put('k1', 'message', '7:../../oben', { subject: 'Pfad' });
  assert.deepEqual(cache.get('k1', 'message', '7:INBOX'), { subject: 'Grüße', html: '<p>ä</p>' });
  assert.equal(cache.get('k2', 'message', '7:INBOX'), null, 'Konten sind getrennt');
  assert.equal(cache.get('k1', 'list', '7:INBOX'), null, 'Arten sind getrennt');
  for (const dir of fs.readdirSync(root)) {
    for (const name of fs.readdirSync(path.join(root, dir))) assert.match(name, /^[0-9a-f]{40}\.json$/, 'Namen vom Server landen nicht im Pfad');
  }
  assert.equal(fs.readdirSync(path.dirname(root)).includes('oben'), false);
  cache.prune();
  assert.equal(cache.has('k1', 'message', '7:INBOX'), true, 'unter der Obergrenze bleibt alles liegen');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

assert.equal(isConnectionError(Object.assign(new Error('x'), { code: 'ENOTFOUND' })), true);
assert.equal(isConnectionError(new Error('fetch failed', { cause: Object.assign(new Error('y'), { code: 'ECONNREFUSED' }) })), true);
assert.equal(isConnectionError(Object.assign(new Error('Connection not available'), { code: 'NoConnection' })), true);
assert.equal(isConnectionError(new Error('Die Anmeldung wurde abgelehnt.')), false, 'ein falsches Kennwort ist kein Verbindungsfehler');
assert.equal(isConnectionError(new Error('Die Nachricht ist auf dem Server nicht mehr vorhanden.')), false);

console.log('Export/Import der Konten und Zwischenspeicher: alles in Ordnung.');
