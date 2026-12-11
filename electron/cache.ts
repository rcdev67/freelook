// Zwischenspeicher auf der Platte: Was FreeLook einmal vom Server geholt hat
// (Ordner, Listen, Inhalte von Nachrichten, eingebettete Bilder), bleibt hier
// liegen, damit es ohne Verbindung weiter lesbar ist. Der Server bleibt die
// Quelle; der Zwischenspeicher wird nur gefragt, wenn er nicht erreichbar ist.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

/** Obergrenze für alle Konten zusammen. Darüber fliegen die am längsten nicht geschriebenen Einträge hinaus. */
const MAX_BYTES = 1024 * 1024 * 1024;
const KEEP_BYTES = 800 * 1024 * 1024;

export class DiskCache {
  constructor(private readonly root: string) {}

  /** Konto und Schlüssel werden zu einem Dateinamen ohne Sonderzeichen; Ordnernamen vom Server landen so nie im Pfad. */
  private target(accountId: string, kind: string, key: string): string {
    const account = createHash('sha1').update(accountId).digest('hex').slice(0, 16);
    const name = createHash('sha1').update(`${kind}\n${key}`).digest('hex');
    return path.join(this.root, account, `${name}.json`);
  }

  has(accountId: string, kind: string, key: string): boolean {
    return fs.existsSync(this.target(accountId, kind, key));
  }

  get<T>(accountId: string, kind: string, key: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(this.target(accountId, kind, key), 'utf8')) as T;
    } catch {
      return null;
    }
  }

  put(accountId: string, kind: string, key: string, value: unknown): void {
    try {
      const target = this.target(accountId, kind, key);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target + '.neu', JSON.stringify(value), 'utf8');
      fs.renameSync(target + '.neu', target);
    } catch {
      /* Ein voller Datenträger darf das Lesen der Post nicht verhindern. */
    }
  }

  /** Entfernt alles, was zu einem Konto abgelegt ist. */
  drop(accountId: string): void {
    const account = createHash('sha1').update(accountId).digest('hex').slice(0, 16);
    fs.rm(path.join(this.root, account), { recursive: true, force: true }, () => undefined);
  }

  /** Hält den Zwischenspeicher unter der Obergrenze. Läuft einmal beim Start. */
  prune(): void {
    try {
      const files: { file: string; size: number; time: number }[] = [];
      for (const dir of fs.readdirSync(this.root, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue;
        for (const name of fs.readdirSync(path.join(this.root, dir.name))) {
          const file = path.join(this.root, dir.name, name);
          const stat = fs.statSync(file);
          files.push({ file, size: stat.size, time: stat.mtimeMs });
        }
      }
      let total = files.reduce((sum, f) => sum + f.size, 0);
      if (total <= MAX_BYTES) return;
      files.sort((a, b) => a.time - b.time);
      for (const f of files) {
        if (total <= KEEP_BYTES) break;
        fs.rmSync(f.file, { force: true });
        total -= f.size;
      }
    } catch {
      /* Noch kein Zwischenspeicher vorhanden. */
    }
  }
}

const OFFLINE_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EPIPE', 'NoConnection', 'ETIMEOUT', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * Ist der Aufruf an der Verbindung gescheitert und nicht an einer Antwort des
 * Servers? Nur dann darf der Zwischenspeicher einspringen; ein falsches
 * Kennwort oder eine gelöschte Nachricht soll weiter als Fehler erscheinen.
 */
export function isConnectionError(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown; message?: unknown } | undefined, depth = 0; e && depth < 4; e = e.cause as typeof e, depth++) {
    if (typeof e.code === 'string' && OFFLINE_CODES.has(e.code)) return true;
    if (typeof e.message === 'string' && /fetch failed|getaddrinfo|socket hang up|connection (not available|closed|timed? ?out)|network/i.test(e.message)) return true;
  }
  return false;
}
