// Baut das fertige Programm: erst die App, dann den Programmordner und daraus
// das, was man weitergibt.
//
// Aufruf: npm run package            für das System, auf dem gebaut wird
//         npm run package -- linux   Archiv für Linux (geht auch unter Windows)
//         npm run package -- win32   Installer für Windows
//
// Ergebnis unter release/:
//   Windows: FreeLook-win32-x64/ und FreeLook_Setup_<Version>.exe
//            Der Installer entsteht mit Inno Setup 6. Liegt ISCC.exe nicht am
//            üblichen Ort, nennt die Umgebungsvariable ISCC den Pfad.
//   Linux:   FreeLook-linux-x64/ und FreeLook-<Version>-linux-x64.tar.gz

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { packager } from '@electron/packager';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const platform = process.argv[2] || (process.platform === 'win32' ? 'win32' : 'linux');
if (!['win32', 'linux'].includes(platform)) {
  console.error(`Unbekanntes Ziel „${platform}“. Möglich sind win32 und linux.`);
  process.exit(1);
}

console.log(`FreeLook ${pkg.version} für ${platform}: App bauen`);
execFileSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('Programmordner packen');
// Ins Paket gehören nur das Gebaute und die Bibliotheken des Hauptprozesses.
const keep = /^\/(dist|dist-electron|node_modules|package\.json|LICENSE)(\/|$)/;
const [folder] = await packager({
  dir: root,
  out: path.join(root, 'release'),
  name: 'FreeLook',
  // Unter Linux sind Programmnamen üblicherweise klein geschrieben.
  executableName: platform === 'linux' ? 'freelook' : 'FreeLook',
  platform,
  arch: 'x64',
  overwrite: true,
  prune: true,
  asar: true,
  icon: path.join(root, 'build', 'icon.ico'),
  appVersion: pkg.version,
  appCopyright: 'GPL-3.0',
  win32metadata: { CompanyName: 'FreeLook', ProductName: 'FreeLook', FileDescription: 'FreeLook' },
  // Zwischenspeicher der Werkzeuge (node_modules/.vite und ähnliche) nennen Pfade des Rechners, auf dem gebaut wurde.
  ignore: (file) =>
    !!file && (
      !keep.test(file) ||
      file.startsWith('/dist-electron/test-') ||
      file.startsWith('/node_modules/.') ||
      // Beispiele und Testdaten der Bibliotheken gehören nicht ins Programm. pst-extractor bringt
      // ganze Beispiel-Postfächer mit; sie würden den Installer um ein Drittel vergrößern.
      /^\/node_modules\/[^/]+\/(example|examples|test|tests|testdata)(\/|$)/.test(file)
    ),
});
console.log('  ' + path.relative(root, folder));

if (platform === 'win32') {
  const iscc = process.env.ISCC || 'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe';
  if (process.platform !== 'win32' || !fs.existsSync(iscc)) {
    console.log('Inno Setup 6 nicht gefunden: Der Installer wird nicht gebaut, der Programmordner ist fertig.');
  } else {
    console.log('Installer bauen');
    execFileSync(iscc, ['/Qp', `/DAppVersion=${pkg.version}`, path.join(root, 'installer', 'freelook.iss')], { cwd: root, stdio: 'inherit' });
    console.log(`  release\\FreeLook_Setup_${pkg.version}.exe`);
  }
} else {
  // Symbol, Starter-Eintrag und Hinweise gehören mit in den Ordner.
  fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(folder, 'freelook.png'));
  for (const name of ['freelook.desktop', 'LIESMICH.txt']) fs.copyFileSync(path.join(root, 'installer', 'linux', name), path.join(folder, name));
  const archive = path.join(root, 'release', `FreeLook-${pkg.version}-linux-x64.tar.gz`);
  console.log('Archiv bauen');
  writeTarGz(folder, `FreeLook-${pkg.version}`, archive);
  console.log('  ' + path.relative(root, archive));
}

/**
 * Schreibt einen Ordner als tar.gz und setzt dabei die Rechte selbst.
 * Unter Windows kennt das Dateisystem kein Ausführungsrecht; ein mit Bordmitteln
 * gepacktes Archiv ließe sich unter Linux nicht starten.
 */
function writeTarGz(source, topName, target) {
  // Was unter Linux ausführbar sein muss: das Programm selbst, seine Helfer und die Bibliotheken.
  const executable = (rel) => !rel.includes('/') && (/^(freelook|chrome-sandbox|chrome_crashpad_handler)$/.test(rel) || /\.so(\.\d+)*$/.test(rel));
  const octal = (value, length) => value.toString(8).padStart(length - 1, '0') + '\0';
  const header = (name, size, mode, type) => {
    const block = Buffer.alloc(512);
    let base = name;
    let prefix = '';
    // Der Name hat 100 Zeichen Platz; längere Pfade werden an einem Schrägstrich geteilt.
    if (Buffer.byteLength(base) > 100) {
      const cut = base.lastIndexOf('/', base.length - 2 - (Buffer.byteLength(base) - base.length) - 1);
      let at = cut;
      while (at > 0 && Buffer.byteLength(base.slice(at + 1)) > 100) at = base.lastIndexOf('/', at - 1);
      if (at <= 0 || Buffer.byteLength(base.slice(0, at)) > 155) throw new Error(`Pfad zu lang für das Archiv: ${name}`);
      prefix = base.slice(0, at);
      base = base.slice(at + 1);
    }
    block.write(base, 0, 100, 'utf8');
    block.write(octal(mode, 8), 100, 8, 'ascii');
    block.write(octal(0, 8), 108, 8, 'ascii');
    block.write(octal(0, 8), 116, 8, 'ascii');
    block.write(octal(size, 12), 124, 12, 'ascii');
    block.write(octal(Math.floor(Date.now() / 1000), 12), 136, 12, 'ascii');
    block.write('        ', 148, 8, 'ascii');
    block.write(type, 156, 1, 'ascii');
    block.write('ustar\0', 257, 6, 'ascii');
    block.write('00', 263, 2, 'ascii');
    block.write(prefix, 345, 155, 'utf8');
    let sum = 0;
    for (const byte of block) sum += byte;
    block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    return block;
  };

  const gzip = zlib.createGzip({ level: 9 });
  const out = fs.openSync(target, 'w');
  const chunks = [];
  const add = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const inner = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        chunks.push(header(`${topName}/${inner}/`, 0, 0o755, '5'));
        add(full, inner);
      } else {
        const data = fs.readFileSync(full);
        chunks.push(header(`${topName}/${inner}`, data.length, executable(inner) ? 0o755 : 0o644, '0'), data);
        const rest = data.length % 512;
        if (rest) chunks.push(Buffer.alloc(512 - rest));
      }
    }
  };
  chunks.push(header(`${topName}/`, 0, 0o755, '5'));
  add(source, '');
  chunks.push(Buffer.alloc(1024));
  fs.writeSync(out, zlib.gzipSync(Buffer.concat(chunks), { level: 6 }));
  fs.closeSync(out);
  gzip.destroy();
}
