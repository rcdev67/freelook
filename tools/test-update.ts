// Prüft die Auswertung der Update-Suche: den Vergleich der Versionen und die
// Auswahl der passenden Datei aus einem Release. Das Netz wird dafür nicht
// gebraucht; die Antwort von GitHub ist hier nachgebildet.
//
// Aufruf: npm run test:update

import assert from 'node:assert/strict';
import { isNewer, readRelease } from '../electron/update';

assert.equal(isNewer('0.3.2', '0.3.1'), true);
assert.equal(isNewer('v0.4.0', '0.3.9'), true);
assert.equal(isNewer('0.10.0', '0.9.9'), true, 'zehn ist mehr als neun, auch wenn „1“ vor „9“ sortiert');
assert.equal(isNewer('1.0', '0.99.99'), true);
assert.equal(isNewer('0.3.1', '0.3.1'), false);
assert.equal(isNewer('0.3.0', '0.3.1'), false);
assert.equal(isNewer('0.3', '0.3.0'), false);

const base = 'https://github.com/rcdev67/freelook/releases/download/v0.4.0/';
const release = {
  tag_name: 'v0.4.0',
  draft: false,
  prerelease: false,
  body: 'Neu: Kategorien.',
  assets: [
    { name: 'FreeLook-0.4.0-linux-x64.tar.gz', browser_download_url: base + 'FreeLook-0.4.0-linux-x64.tar.gz', size: 10 },
    { name: 'FreeLook_Setup_0.4.0.exe', browser_download_url: base + 'FreeLook_Setup_0.4.0.exe', size: 20, digest: 'sha256:abc' },
  ],
};

const windows = readRelease(release, '0.3.2', 'win32');
assert.equal(windows?.version, '0.4.0');
assert.equal(windows?.asset?.name, 'FreeLook_Setup_0.4.0.exe');
assert.equal(windows?.asset?.digest, 'sha256:abc');
assert.equal(windows?.installable, true);
assert.equal(windows?.notes, 'Neu: Kategorien.');
assert.equal(windows?.page, 'https://github.com/rcdev67/freelook/releases/tag/v0.4.0');

const linux = readRelease(release, '0.3.2', 'linux');
assert.equal(linux?.asset?.name, 'FreeLook-0.4.0-linux-x64.tar.gz');
assert.equal(linux?.installable, false, 'unter Linux führt der Hinweis zur Download-Seite');

assert.equal(readRelease(release, '0.4.0', 'win32'), null, 'dieselbe Version ist kein Update');
assert.equal(readRelease({ ...release, prerelease: true }, '0.3.2', 'win32'), null, 'Vorabfassungen werden nicht angeboten');
assert.equal(readRelease({ ...release, draft: true }, '0.3.2', 'win32'), null);
assert.equal(readRelease(null, '0.3.2', 'win32'), null);

// Eine Datei, die nicht aus den Releases dieses Projekts stammt, wird nie angeboten.
const foreign = { ...release, assets: [{ name: 'FreeLook_Setup_0.4.0.exe', browser_download_url: 'https://example.org/FreeLook_Setup_0.4.0.exe', size: 20 }] };
const withoutFile = readRelease(foreign, '0.3.2', 'win32');
assert.equal(withoutFile?.asset, null);
assert.equal(withoutFile?.installable, false);

console.log('Update-Suche: alle Prüfungen bestanden.');
