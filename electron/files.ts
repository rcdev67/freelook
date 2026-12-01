// Liest alte Post aus Exportdateien anderer Mail-Programme, damit sie sich in
// ein Konto übernehmen lässt:
//
//   .pst / .ost   Outlook-Datendatei (Datei → Öffnen und Exportieren → In Datei exportieren)
//   mbox          eine Datei je Ordner; Thunderbird, Apple Mail, Google Takeout
//   .eml          eine Datei je Nachricht, einzeln gewählt oder als Ordner mit Unterordnern
//
// Jede Quelle zeigt sich als Baum von Ordnern mit ihren Nachrichten. Gelesen
// wird nur; die Dateien bleiben unverändert.

import * as fs from 'node:fs';
import * as path from 'node:path';
import MailComposer from 'nodemailer/lib/mail-composer';
import { PSTFile, PSTFolder, PSTMessage } from 'pst-extractor';
import type { Folder, FolderRole, RawMessage } from '../src/backend/types';
import { t } from './i18n';
import type { ImportItem, ImportSource } from './import';

interface SourceFolder {
  folder: Folder;
  items: () => AsyncIterable<ImportItem>;
}

// Namen, unter denen die Standardordner in Exportdateien üblicherweise stehen.
const ROLE_NAMES: [RegExp, FolderRole][] = [
  [/^(posteingang|inbox)$/i, 'inbox'],
  [/^(entw(ü|ue)rfe|drafts?)$/i, 'drafts'],
  [/^(gesendet|gesendete (objekte|elemente)|sent( items| messages)?|sent-1)$/i, 'sent'],
  [/^(papierkorb|gel(ö|oe)schte (objekte|elemente)|trash|deleted( items| messages)?)$/i, 'trash'],
  [/^(spam|junk|junk-e-mail|junk e-?mail)$/i, 'junk'],
  [/^(archiv|archive|archives)$/i, 'archive'],
];

const guessRole = (name: string): FolderRole => ROLE_NAMES.find(([pattern]) => pattern.test(name.trim()))?.[1] || null;

const bare = (id: string) => id.trim().replace(/^<|>$/g, '');

/** Der Wert einer Kopfzeile; umbrochene Zeilen werden zusammengezogen. */
function header(headers: string, name: string): string {
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ');
  return unfolded.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'im'))?.[1].trim() || '';
}

/** Trennt den Kopf einer Nachricht vom Text; gelesen wird nur der Anfang. */
function headersOf(start: Buffer): string {
  const text = start.toString('latin1');
  const end = text.search(/\r?\n\r?\n/);
  return end < 0 ? text : text.slice(0, end);
}

function dateOf(headers: string): string {
  const parsed = Date.parse(header(headers, 'Date'));
  return new Date(Number.isNaN(parsed) ? Date.now() : parsed).toISOString();
}

/** Liest einen Abschnitt einer Datei. */
function readRange(file: string, start: number, length: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, start);
    return read === length ? buffer : buffer.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

// ---- mbox ------------------------------------------------------------------

/**
 * Sucht in einer mbox-Datei die Anfänge der Nachrichten. Jede beginnt mit
 * einer Zeile „From …“; eine solche Zeile im Text einer Nachricht ist beim
 * Schreiben mit „>“ entschärft worden. Die Datei wird stückweise gelesen, sie
 * kann mehrere Gigabyte groß sein.
 */
function indexMbox(file: string): { start: number; end: number }[] {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  const starts: number[] = [];
  try {
    const step = 8 * 1024 * 1024;
    const needle = Buffer.from('\nFrom ');
    // Das Stück reicht ein wenig in das nächste hinein, damit ein Anfang an der Nahtstelle nicht verloren geht.
    const chunk = Buffer.alloc(step + needle.length);
    const first = Buffer.alloc(5);
    if (fs.readSync(fd, first, 0, 5, 0) === 5 && first.toString('latin1') === 'From ') starts.push(0);
    for (let offset = 0; offset < size; offset += step) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, offset);
      const view = chunk.subarray(0, read);
      for (let at = view.indexOf(needle); at >= 0 && at < step; at = view.indexOf(needle, at + 1)) starts.push(offset + at + 1);
    }
  } finally {
    fs.closeSync(fd);
  }
  return starts.map((start, i) => ({ start, end: i + 1 < starts.length ? starts[i + 1] : size }));
}

function mboxFolder(file: string, id: string, name: string): SourceFolder {
  const index = indexMbox(file);
  return {
    folder: { id, name, parentId: null, role: guessRole(name), unread: 0, total: index.length, sortOrder: 0 },
    async *items() {
      for (const { start, end } of index) {
        const head = readRange(file, start, Math.min(end - start, 64 * 1024));
        // Die erste Zeile ist die Trennzeile „From …“ und gehört nicht zur Nachricht.
        const lineEnd = head.indexOf(0x0a);
        if (lineEnd < 0) continue;
        const headers = headersOf(head.subarray(lineEnd + 1));
        // Thunderbird behält gelöschte Nachrichten in der Datei, bis der Ordner komprimiert wird; sie tragen ein Kennzeichen.
        const mozilla = parseInt(header(headers, 'X-Mozilla-Status'), 16);
        const known = !Number.isNaN(mozilla);
        if (known && mozilla & 0x0008) continue;
        const status = header(headers, 'Status');
        yield {
          messageId: bare(header(headers, 'Message-ID')),
          async load(): Promise<RawMessage> {
            const body = readRange(file, start + lineEnd + 1, end - start - lineEnd - 1);
            // Entschärfte Zeilen wiederherstellen: „>From “ wird „From “.
            const text = body.toString('latin1').replace(/^>(>*From )/gm, '$1').replace(/(\r?\n)+$/, '\r\n');
            return {
              source: Buffer.from(text, 'latin1'),
              // Ohne Angabe gilt alte Post als gelesen; ein Postfach voller ungelesener alter Mails hilft niemandem.
              seen: known ? !!(mozilla & 0x0001) : status ? /R/.test(status) : true,
              flagged: known ? !!(mozilla & 0x0004) : /F/.test(header(headers, 'X-Status')),
              answered: known ? !!(mozilla & 0x0002) : /A/.test(header(headers, 'X-Status')),
              draft: false,
              categories: [],
              date: dateOf(headers),
            };
          },
        };
      }
    },
  };
}

// ---- EML -------------------------------------------------------------------

function emlFolder(files: string[], id: string, name: string, parentId: string | null): SourceFolder {
  return {
    folder: { id, name, parentId, role: parentId ? null : guessRole(name), unread: 0, total: files.length, sortOrder: 0 },
    async *items() {
      for (const file of files) {
        const headers = headersOf(readRange(file, 0, 64 * 1024));
        yield {
          messageId: bare(header(headers, 'Message-ID')),
          async load(): Promise<RawMessage> {
            return { source: fs.readFileSync(file), seen: true, flagged: false, answered: false, draft: false, categories: [], date: dateOf(headers) };
          },
        };
      }
    },
  };
}

/** Ein Ordner auf der Festplatte mit .eml-Dateien; Unterordner werden zu Unterordnern. */
function emlTree(dir: string, id: string, parentId: string | null, out: SourceFolder[]): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = entries.filter((e) => e.isFile() && /\.eml$/i.test(e.name)).map((e) => path.join(dir, e.name));
  const before = out.length;
  const own = emlFolder(files, id, path.basename(dir), parentId);
  out.push(own);
  for (const entry of entries.filter((e) => e.isDirectory())) emlTree(path.join(dir, entry.name), `${id}/${entry.name}`, id, out);
  // Ein Ordner ohne Nachrichten, auch in seinen Unterordnern, wird nicht angeboten.
  if (!files.length && out.length === before + 1) out.pop();
}

// ---- Outlook-Datendatei ------------------------------------------------------

const validAddress = (address: string) => /^[^\s@<>]+@[^\s@<>]+$/.test(address);

/**
 * Baut aus einer Nachricht der Outlook-Datendatei eine gewöhnliche Mail.
 * Outlook speichert keine fertige Nachricht, sondern ihre Bestandteile;
 * übernommen werden Absender, Empfänger, Betreff, Datum, Text, HTML und Anlagen.
 */
async function pstToMime(message: PSTMessage): Promise<Buffer> {
  const headers = message.transportMessageHeaders || '';
  // Bei Exchange steht statt der Adresse ein interner Name; dann hilft die Kopfzeile der Nachricht oder ein Platzhalter.
  const address = (candidate: string, fallback = '') => (validAddress(candidate) ? candidate : validAddress(fallback) ? fallback : 'unbekannt@invalid');
  const fromHeader = header(headers, 'From').match(/<([^>]+)>/)?.[1] || '';
  const to: { name: string; address: string }[] = [];
  const cc: { name: string; address: string }[] = [];
  const bcc: { name: string; address: string }[] = [];
  for (let i = 0; i < message.numberOfRecipients; i++) {
    const recipient = message.getRecipient(i);
    if (!recipient) continue;
    const entry = { name: recipient.displayName || '', address: address(recipient.smtpAddress, recipient.emailAddress) };
    (recipient.recipientType === 2 ? cc : recipient.recipientType === 3 ? bcc : to).push(entry);
  }
  const attachments: { filename: string; contentType?: string; content: Buffer; cid?: string; contentDisposition?: 'inline' | 'attachment' }[] = [];
  for (let i = 0; i < message.numberOfAttachments; i++) {
    const attachment = message.getAttachment(i);
    const stream = attachment.fileInputStream;
    // Eingebettete Nachrichten haben keinen Dateiinhalt; sie werden ausgelassen.
    if (!stream || attachment.filesize <= 0) continue;
    const content = Buffer.alloc(attachment.filesize);
    stream.readCompletely(content);
    const inline = !!attachment.contentId && attachment.isAttachmentInvisibleInHtml;
    attachments.push({
      filename: attachment.longFilename || attachment.filename || t('Anhang'),
      contentType: attachment.mimeTag || undefined,
      content,
      cid: attachment.contentId || undefined,
      contentDisposition: inline ? 'inline' : 'attachment',
    });
  }
  const references = header(headers, 'References');
  const mail = new MailComposer({
    from: { name: message.senderName || '', address: address(message.senderEmailAddress, fromHeader) },
    to,
    cc,
    bcc,
    subject: message.subject || '',
    date: message.messageDeliveryTime || message.clientSubmitTime || message.creationTime || new Date(),
    messageId: message.internetMessageId || undefined,
    inReplyTo: message.inReplyToId || undefined,
    references: references || undefined,
    text: message.body || '',
    html: message.bodyHTML || undefined,
    attachments,
    priority: message.importance === 2 ? 'high' : message.importance === 0 ? 'low' : undefined,
  }).compile();
  (mail as unknown as { keepBcc: boolean }).keepBcc = true;
  return mail.build();
}

function pstFolders(file: string, prefix: string, out: SourceFolder[], handles: PSTFile[]): void {
  const pst = new PSTFile(file);
  handles.push(pst);
  const walk = (folder: PSTFolder, trail: string, parentId: string | null, depth: number) => {
    const kind = folder.containerClass || '';
    const mail = kind === '' || kind.startsWith('IPF.Note');
    let ownId = parentId;
    // Angeboten werden Ordner mit Post. Leere Ordner und die Hüllen um das Postfach herum fallen weg;
    // ihre Unterordner hängen dann eine Ebene höher.
    if (mail && folder.contentCount > 0) {
      ownId = `${prefix}${trail}`;
      const name = folder.displayName || path.basename(file);
      out.push({
        folder: { id: ownId, name, parentId, role: parentId ? null : guessRole(name), unread: 0, total: folder.contentCount, sortOrder: 0 },
        async *items() {
          folder.moveChildCursorTo(0);
          for (let child = folder.getNextChild(); child; child = folder.getNextChild()) {
            // Kalender, Kontakte und Aufgaben liegen in derselben Datei; übernommen werden nur Nachrichten.
            if (!(child instanceof PSTMessage) || !child.messageClass.startsWith('IPM.Note')) continue;
            const message: PSTMessage = child;
            yield {
              messageId: bare(message.internetMessageId || ''),
              async load(): Promise<RawMessage> {
                return {
                  source: await pstToMime(message),
                  seen: message.isRead,
                  flagged: false,
                  answered: false,
                  draft: message.isUnsent,
                  categories: [],
                  date: (message.messageDeliveryTime || message.clientSubmitTime || message.creationTime || new Date()).toISOString(),
                };
              },
            };
          }
        },
      });
    }
    if (folder.hasSubfolders && depth < 40) {
      folder.getSubFolders().forEach((child, index) => walk(child, `${trail}/${index}`, ownId, depth + 1));
    }
  };
  walk(pst.getRootFolder(), '', null, 0);
}

// ---- Zusammenbau -------------------------------------------------------------

class FileSource implements ImportSource {
  constructor(private readonly list: SourceFolder[], private readonly handles: PSTFile[], readonly label: string) {}

  async folders(): Promise<Folder[]> {
    return this.list.map((entry) => entry.folder);
  }

  async count(folderId: string): Promise<number> {
    return this.list.find((entry) => entry.folder.id === folderId)?.folder.total || 0;
  }

  items(folderId: string): AsyncIterable<ImportItem> {
    const entry = this.list.find((e) => e.folder.id === folderId);
    return entry ? entry.items() : (async function* () { /* unbekannter Ordner: nichts */ })();
  }

  close(): void {
    for (const pst of this.handles) {
      try {
        pst.close();
      } catch {
        /* Die Datei war schon geschlossen. */
      }
    }
  }
}

/** Öffnet gewählte Dateien: Outlook-Datendateien, einzelne Nachrichten (.eml) und alles Übrige als mbox. */
export function openFiles(files: string[]): FileSource {
  const list: SourceFolder[] = [];
  const handles: PSTFile[] = [];
  const messages = files.filter((f) => /\.eml$/i.test(f));
  if (messages.length) list.push(emlFolder(messages, 'eml', t('Importierte Nachrichten'), null));
  files.filter((f) => !/\.eml$/i.test(f)).forEach((file, index) => {
    if (/\.(pst|ost)$/i.test(file)) pstFolders(file, `pst${index}`, list, handles);
    else list.push(mboxFolder(file, `mbox${index}`, path.basename(file).replace(/\.(mbox|mbx)$/i, '')));
  });
  // Eine Datei, in der sich keine Nachricht findet, ist keine Exportdatei.
  const found = list.filter((entry) => entry.folder.total > 0);
  if (!found.length) {
    for (const pst of handles) pst.close();
    throw new Error(t('In der gewählten Datei wurden keine Nachrichten gefunden. Unterstützt werden Outlook-Datendateien (.pst), mbox-Dateien und .eml-Dateien.'));
  }
  return new FileSource(found, handles, files.length === 1 ? path.basename(files[0]) : t('{count} Dateien', { count: files.length }));
}

/** Öffnet einen Ordner auf der Festplatte, in dem .eml-Dateien liegen. */
export function openDirectory(dir: string): FileSource {
  const list: SourceFolder[] = [];
  emlTree(dir, 'dir', null, list);
  if (!list.some((entry) => entry.folder.total > 0)) {
    throw new Error(t('In diesem Ordner und seinen Unterordnern liegen keine .eml-Dateien.'));
  }
  return new FileSource(list, [], path.basename(dir));
}
