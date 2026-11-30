// Sucht nach einer neueren Fassung von FreeLook und holt sie auf Wunsch.
//
// Die Quelle sind die Releases des Projekts auf GitHub. Gefragt wird die
// öffentliche Schnittstelle, ohne Anmeldung; übertragen wird dabei nichts
// außer der Anfrage selbst. Installiert wird nie von selbst: Der Nutzer
// bestätigt das Update, und heruntergeladen wird nur aus den Releases dieses
// Projekts.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { UpdateInfo } from '../src/backend/types';
import { t } from './i18n';

export const REPOSITORY = 'rcdev67/freelook';
const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;

/** Vergleicht zwei Versionen wie 0.3.2 und 0.10.0 Stelle für Stelle als Zahlen. */
export function isNewer(candidate: string, current: string): boolean {
  const parts = (v: string) => v.replace(/^v/i, '').split(/[.-]/).map((p) => parseInt(p, 10) || 0);
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

/** Wählt aus der Antwort von GitHub aus, was für dieses System gilt. Liefert null, wenn es nichts Neueres gibt. */
export function readRelease(release: any, current: string, platform: string): UpdateInfo | null {
  if (!release || release.draft || release.prerelease || typeof release.tag_name !== 'string') return null;
  const version = release.tag_name.replace(/^v/i, '');
  if (!isNewer(version, current)) return null;
  const wanted = platform === 'win32' ? /^FreeLook_Setup_.*\.exe$/i : platform === 'linux' ? /linux-x64\.tar\.gz$/i : null;
  const found = wanted ? (release.assets || []).find((a: any) => wanted.test(a.name) && String(a.browser_download_url).startsWith(DOWNLOAD_PREFIX)) : null;
  return {
    version,
    notes: String(release.body || '').slice(0, 4000),
    page: `https://github.com/${REPOSITORY}/releases/tag/${encodeURIComponent(release.tag_name)}`,
    asset: found ? { name: found.name, url: found.browser_download_url, size: found.size || 0, digest: typeof found.digest === 'string' ? found.digest : null } : null,
    // Nur unter Windows gibt es einen Installer, den das Programm selbst starten kann.
    installable: platform === 'win32' && !!found,
  };
}

export async function checkUpdate(current: string): Promise<UpdateInfo | null> {
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'FreeLook' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(t('Die Suche nach Updates hat den Server nicht erreicht.'));
  }
  // 404 heißt: Es ist noch kein Release veröffentlicht.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(t('Die Suche nach Updates ist gescheitert ({status}).', { status: res.status }));
  return readRelease(await res.json(), current, process.platform);
}

/**
 * Lädt den Installer in den angegebenen Ordner und startet ihn. Danach muss
 * sich das Programm beenden, damit der Installer es ersetzen kann.
 */
export async function downloadAndRun(info: UpdateInfo, folder: string): Promise<void> {
  const asset = info.asset;
  if (process.platform !== 'win32' || !asset || !asset.url.startsWith(DOWNLOAD_PREFIX) || !/^FreeLook_Setup_[\w.-]+\.exe$/i.test(asset.name)) {
    throw new Error(t('Für dieses System gibt es kein Update, das sich von selbst einrichten lässt.'));
  }
  const res = await fetch(asset.url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok) throw new Error(t('Das Update ließ sich nicht herunterladen ({status}).', { status: res.status }));
  const data = Buffer.from(await res.arrayBuffer());
  // Größe und Prüfsumme stammen von GitHub; weicht die Datei ab, wird sie nicht gestartet.
  const sum = 'sha256:' + createHash('sha256').update(data).digest('hex');
  if ((asset.size && data.length !== asset.size) || (asset.digest && asset.digest.toLowerCase() !== sum)) {
    throw new Error(t('Das heruntergeladene Update ist unvollständig oder verändert und wird nicht installiert.'));
  }
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, asset.name);
  fs.writeFileSync(target, data);
  // /SILENT zeigt nur den Fortschritt; der Installer startet FreeLook danach wieder.
  spawn(target, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
}
