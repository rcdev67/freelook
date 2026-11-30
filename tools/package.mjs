// Baut das fertige Programm für Windows: erst die App, dann den Ordner mit
// FreeLook.exe, zuletzt den Installer.
//
// Aufruf: npm run package
//
// Ergebnis unter release/:
//   FreeLook-win32-x64/            das Programm, lauffähig ohne Installation
//   FreeLook_Setup_<Version>.exe   der Installer (nur wenn Inno Setup 6 da ist)
//
// Der Installer entsteht mit Inno Setup 6. Liegt ISCC.exe nicht am üblichen
// Ort, nennt die Umgebungsvariable ISCC den Pfad.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

console.log(`FreeLook ${pkg.version}: App bauen`);
execFileSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('Programmordner packen');
// Ins Paket gehören nur das Gebaute und die Bibliotheken des Hauptprozesses.
const keep = /^\/(dist|dist-electron|node_modules|package\.json|LICENSE)(\/|$)/;
const [folder] = await packager({
  dir: root,
  out: path.join(root, 'release'),
  name: 'FreeLook',
  platform: 'win32',
  arch: 'x64',
  overwrite: true,
  prune: true,
  asar: true,
  icon: path.join(root, 'build', 'icon.ico'),
  appVersion: pkg.version,
  appCopyright: 'GPL-3.0',
  win32metadata: { CompanyName: 'FreeLook', ProductName: 'FreeLook', FileDescription: 'FreeLook' },
  ignore: (file) => !!file && (!keep.test(file) || file.startsWith('/dist-electron/test-')),
});
console.log('  ' + path.relative(root, folder));

const iscc = process.env.ISCC || 'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe';
if (process.platform !== 'win32' || !fs.existsSync(iscc)) {
  console.log('Inno Setup 6 nicht gefunden: Der Installer wird nicht gebaut, der Programmordner ist fertig.');
} else {
  console.log('Installer bauen');
  execFileSync(iscc, ['/Qp', `/DAppVersion=${pkg.version}`, path.join(root, 'installer', 'freelook.iss')], { cwd: root, stdio: 'inherit' });
  console.log(`  release\\FreeLook_Setup_${pkg.version}.exe`);
}
