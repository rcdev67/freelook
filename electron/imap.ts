// Anbindung über IMAP (Empfang, Ordner) und SMTP (Versand). Erfüllt dieselben
// Aufrufe wie die JMAP-Anbindung.
//
// Kennungen: Ein Ordner heißt wie sein IMAP-Pfad, eine Nachricht
// „<UID>:<Pfad>“. Eine Anlage heißt „<Nachricht>#<Nummer>“; eine für den
// Versand hochgeladene Datei „up:<Nummer>“ und liegt nur im Arbeitsspeicher.

import { randomUUID } from 'node:crypto';
import { ImapFlow, type FetchMessageObject, type MessageAddressObject, type MessageStructureObject, type SearchObject } from 'imapflow';
import { simpleParser, type AddressObject } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import type {
  Address, Attachment, Draft, EmbeddedMessage, Folder, FolderRole, ListOptions, ListResult, MessageFull, MessageSummary, RawMessage, ServerEndpoint, SortOrder,
} from '../src/backend/types';
import { categoriesOf } from '../src/categories';
import { compareMessages, parseSearch, type SearchQuery } from '../src/search';
import type { MailClient } from './client';
import { t } from './i18n';

const SPECIAL_USE: Record<string, FolderRole> = {
  '\\Inbox': 'inbox', '\\Drafts': 'drafts', '\\Sent': 'sent', '\\Trash': 'trash', '\\Junk': 'junk', '\\Archive': 'archive',
};

// Viele Server kennzeichnen ihre Standardordner nicht. Dann hilft nur der Name.
const NAME_ROLES: [RegExp, FolderRole][] = [
  [/^(entw(ü|ue)rfe|drafts?)$/i, 'drafts'],
  [/^(gesendet|gesendete (objekte|elemente)|sent( items| messages)?)$/i, 'sent'],
  [/^(papierkorb|gel(ö|oe)scht|gel(ö|oe)schte (objekte|elemente)|trash|deleted( items| messages)?)$/i, 'trash'],
  [/^(spam|junk|junk-e-mail|spamverdacht|unerw(ü|ue)nscht)$/i, 'junk'],
  [/^(archiv|archive)$/i, 'archive'],
];

interface FolderMeta {
  delimiter: string;
  parentPath: string;
  name: string;
}

const messageId = (path: string, uid: number) => `${uid}:${path}`;

function splitId(id: string): { uid: number; path: string } {
  const cut = id.indexOf(':');
  return { uid: Number(id.slice(0, cut)), path: id.slice(cut + 1) };
}

function byFolder(ids: string[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const id of ids) {
    const { uid, path } = splitId(id);
    if (!Number.isFinite(uid) || !path) continue;
    groups.set(path, [...(groups.get(path) || []), uid]);
  }
  return groups;
}

const addresses = (list: MessageAddressObject[] | undefined): Address[] =>
  (list || []).filter((a) => a.address).map((a) => ({ name: a.name || undefined, email: a.address! }));

const parsedAddresses = (value: AddressObject | AddressObject[] | undefined): Address[] =>
  (Array.isArray(value) ? value : value ? [value] : [])
    .flatMap((group) => group.value)
    .filter((a) => a.address)
    .map((a) => ({ name: a.name || undefined, email: a.address! }));

const bare = (id: string) => id.trim().replace(/^<|>$/g, '');

function leaves(node: MessageStructureObject | undefined): MessageStructureObject[] {
  if (!node) return [];
  return node.childNodes?.length ? node.childNodes.flatMap(leaves) : [node];
}

const isAttachment = (node: MessageStructureObject) =>
  node.disposition === 'attachment' || (!node.type.startsWith('text/') && !node.id);

/** Der Teil, aus dem die Vorschau der Nachrichtenliste entsteht: reiner Text, sonst HTML. */
function previewPart(structure: MessageStructureObject | undefined): MessageStructureObject | undefined {
  const texts = leaves(structure).filter((n) => n.type.startsWith('text/') && n.disposition !== 'attachment');
  return texts.find((n) => n.type === 'text/plain') || texts.find((n) => n.type === 'text/html');
}

function decodePart(data: Buffer, node: MessageStructureObject): string {
  let bytes = data;
  const encoding = (node.encoding || '').toLowerCase();
  if (encoding === 'base64') {
    const clean = data.toString('ascii').replace(/[^A-Za-z0-9+/]/g, '');
    bytes = Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), 'base64');
  } else if (encoding === 'quoted-printable') {
    bytes = Buffer.from(
      data.toString('latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))),
      'latin1',
    );
  }
  let text: string;
  try {
    text = new TextDecoder(node.parameters?.charset || 'utf-8').decode(bytes);
  } catch {
    text = bytes.toString('latin1');
  }
  if (node.type === 'text/html') {
    text = text.replace(/<(style|script|head)[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<[^>]*>?/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }
  // Ein abgeschnittenes Mehrbyte-Zeichen am Ende wird zum Ersatzzeichen; das soll nicht in der Liste stehen.
  return text.replace(/�+$/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function importance(headers: Buffer | undefined): MessageSummary['importance'] {
  const text = headers?.toString('latin1') || '';
  if (/^importance:\s*high/im.test(text) || /^x-priority:\s*[12]/im.test(text)) return 'high';
  if (/^importance:\s*low/im.test(text) || /^x-priority:\s*[45]/im.test(text)) return 'low';
  return 'normal';
}

/**
 * Die Nachricht, mit der ein Verlauf begann: die erste Kennung aus „References“,
 * sonst die aus „In-Reply-To“, sonst die eigene. Nachrichten mit derselben
 * Wurzel gehören zu einer Unterhaltung.
 */
function threadRoot(headers: Buffer | undefined, ownId: string | undefined): string {
  // Lange Kopfzeilen sind umbrochen; die Fortsetzung beginnt mit einem Leerzeichen.
  const text = (headers?.toString('latin1') || '').replace(/\r?\n[ \t]+/g, ' ');
  const first = (name: string) => text.match(new RegExp(`^${name}:.*?<([^>]+)>`, 'im'))?.[1];
  return first('references') || first('in-reply-to') || (ownId ? bare(ownId) : '');
}

/** Fasst aufeinanderfolgende Nummern zu Bereichen zusammen (1,2,3,7 wird 1:3,7), damit der Befehl an den Server kurz bleibt. */
function ranges(uids: number[]): string {
  const sorted = [...uids].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? String(start) : `${start}:${sorted[i]}`);
  }
  return parts.join(',');
}

function summary(path: string, m: FetchMessageObject, preview: string): MessageSummary {
  const env = m.envelope || {};
  const flags = m.flags || new Set<string>();
  const id = messageId(path, m.uid);
  return {
    id,
    threadId: threadRoot(m.headers, env.messageId) || id,
    folderIds: [path],
    from: addresses(env.from),
    to: addresses(env.to),
    subject: env.subject || '',
    preview,
    receivedAt: new Date(m.internalDate || env.date || Date.now()).toISOString(),
    seen: flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    answered: flags.has('\\Answered'),
    forwarded: flags.has('$Forwarded'),
    draft: flags.has('\\Draft'),
    hasAttachment: leaves(m.bodyStructure).some(isAttachment),
    size: m.size || 0,
    importance: importance(m.headers),
    categories: categoriesOf(flags),
  };
}

const LIST_QUERY = { uid: true, envelope: true, flags: true, bodyStructure: true, size: true, internalDate: true, headers: ['importance', 'x-priority', 'references', 'in-reply-to'] };

export class ImapClient implements MailClient {
  private conn: ImapFlow | null = null;
  private connecting: Promise<ImapFlow> | null = null;
  private folderCache: Folder[] = [];
  private meta = new Map<string, FolderMeta>();
  /** Anlagen zuletzt gelesener Nachrichten, damit Speichern und Weiterleiten nicht neu laden müssen. */
  private parts = new Map<string, { name: string; type: string; content: Buffer }[]>();
  private uploads = new Map<string, Buffer>();
  /** Je Ordner das Datum des Eingangs der Nachrichten, siehe arrivalDates. */
  private dates = new Map<string, { validity: string; dates: Map<number, number> }>();
  private watcher: ImapFlow | null = null;
  private watchTimer: NodeJS.Timeout | undefined;
  private onChange: (() => void) | undefined;
  private closed = false;

  constructor(
    private readonly imap: ServerEndpoint,
    private readonly smtp: ServerEndpoint | undefined,
    private readonly username: string,
    private readonly password: string,
    private readonly email: string,
    private readonly displayName: string,
  ) {}

  /** Übersetzt die Fehler der Bibliothek in Meldungen, mit denen ein Nutzer etwas anfangen kann. */
  private friendly(err: any, host: string): Error {
    if (err?.authenticationFailed || /auth|login|credentials|535/i.test(String(err?.responseText || err?.response || ''))) {
      return new Error(t('Der Server {host} hat die Anmeldung abgelehnt. Benutzername und Kennwort prüfen.', { host }));
    }
    const cause = err?.code || err?.responseText || err?.message || t('unbekannt');
    // Der ursprüngliche Fehler bleibt angehängt: Daran erkennt der Zwischenspeicher, ob die Verbindung fehlt.
    return Object.assign(new Error(t('Der Server {host} ist nicht erreichbar ({cause}).', { host, cause: String(cause) })), { cause: err });
  }

  private create(): ImapFlow {
    return new ImapFlow({
      host: this.imap.host,
      port: this.imap.port,
      secure: this.imap.security === 'tls',
      doSTARTTLS: this.imap.security === 'starttls' ? true : this.imap.security === 'none' ? false : undefined,
      auth: { user: this.username, pass: this.password },
      logger: false,
    });
  }

  /**
   * Hält eine zweite Verbindung auf dem Posteingang offen. Der Server meldet
   * darüber von sich aus, wenn Post kommt oder sich etwas ändert (IDLE), und
   * die Oberfläche muss nicht im Minutentakt nachfragen. Reißt die Verbindung
   * ab, wird sie nach einer halben Minute neu aufgebaut.
   */
  watch(onChange: () => void): void {
    this.onChange = onChange;
    void this.startWatch();
  }

  private async startWatch(): Promise<void> {
    if (this.closed || this.watcher) return;
    const watcher = this.create();
    this.watcher = watcher;
    const again = () => {
      if (this.watcher !== watcher) return;
      this.watcher = null;
      if (!this.closed) this.watchTimer = setTimeout(() => void this.startWatch(), 30_000);
    };
    const notify = () => this.onChange?.();
    watcher.on('error', () => undefined);
    watcher.on('close', again);
    watcher.on('exists', notify);
    watcher.on('expunge', notify);
    watcher.on('flags', notify);
    try {
      await watcher.connect();
      await watcher.mailboxOpen('INBOX');
      // Die Bibliothek beginnt erst nach einer Viertelminute Ruhe von selbst zu lauschen; hier soll es sofort gelten.
      void (async () => {
        while (this.watcher === watcher && watcher.usable) {
          try {
            await watcher.idle();
          } catch {
            return;
          }
          // Kehrt das Lauschen sofort zurück (Server ohne IDLE), soll daraus keine Dauerschleife werden.
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      })();
    } catch {
      watcher.close();
      again();
    }
  }

  private connection(): Promise<ImapFlow> {
    if (this.conn?.usable) return Promise.resolve(this.conn);
    if (!this.connecting) {
      const client = this.create();
      // Ohne diesen Empfänger beendet ein Verbindungsabbruch den ganzen Hauptprozess.
      client.on('error', () => undefined);
      client.on('close', () => {
        if (this.conn === client) this.conn = null;
      });
      this.connecting = client
        .connect()
        .then(() => {
          this.conn = client;
          return client;
        })
        .catch((err) => {
          throw this.friendly(err, this.imap.host);
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting;
  }

  async connect(): Promise<void> {
    await this.connection();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.watchTimer);
    this.watcher?.close();
    this.watcher = null;
    this.conn?.close();
    this.conn = null;
  }

  private async withBox<T>(path: string, work: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = await this.connection();
    const lock = await client.getMailboxLock(path);
    try {
      return await work(client);
    } finally {
      lock.release();
    }
  }

  async folders(): Promise<Folder[]> {
    const client = await this.connection();
    const list = (await client.list({ statusQuery: { messages: true, unseen: true } })).filter((f) => !f.flags.has('\\Noselect'));
    const taken = new Set<FolderRole>();
    const role = (candidate: FolderRole): FolderRole => {
      if (!candidate || taken.has(candidate)) return null;
      taken.add(candidate);
      return candidate;
    };
    this.meta.clear();
    // Erst die vom Server gekennzeichneten Ordner, dann die nach dem Namen erkannten.
    const marked = new Map<string, FolderRole>();
    for (const f of list) {
      const direct = f.path.toUpperCase() === 'INBOX' ? 'inbox' : f.specialUseSource !== 'name' ? SPECIAL_USE[f.specialUse || ''] : null;
      if (direct) marked.set(f.path, role(direct));
    }
    for (const f of list) {
      if (marked.has(f.path)) continue;
      const guessed = SPECIAL_USE[f.specialUse || ''] || NAME_ROLES.find(([pattern]) => pattern.test(f.name))?.[1] || null;
      marked.set(f.path, role(guessed));
    }
    this.folderCache = list.map((f, index) => {
      this.meta.set(f.path, { delimiter: f.delimiter || '/', parentPath: f.parentPath || '', name: f.name });
      return {
        id: f.path,
        name: f.name,
        parentId: f.parentPath || null,
        role: marked.get(f.path) || null,
        unread: f.status?.unseen || 0,
        total: f.status?.messages || 0,
        sortOrder: index,
      };
    });
    return this.folderCache;
  }

  private async roleId(role: FolderRole): Promise<string | null> {
    if (!this.folderCache.length) await this.folders();
    return this.folderCache.find((f) => f.role === role)?.id || null;
  }

  private criteria(query: SearchQuery, options: ListOptions): SearchObject {
    const criteria: SearchObject = {};
    if (options.unreadOnly || query.unread) criteria.seen = false;
    if (query.flagged) criteria.flagged = true;
    if (query.from) criteria.from = query.from;
    if (query.to) criteria.to = query.to;
    if (query.subject) criteria.subject = query.subject;
    if (query.text) criteria.text = query.text;
    if (!Object.keys(criteria).length) criteria.all = true;
    return criteria;
  }

  /** Die Nummern der passenden Nachrichten in der gewünschten Reihenfolge. */
  private async orderedUids(client: ImapFlow, folderId: string, criteria: SearchObject, sort: SortOrder | undefined): Promise<number[]> {
    const found = (await client.search(criteria, { uid: true })) || [];
    const by = sort?.by || 'date';
    const ascending = !!sort?.ascending;
    // Sehr große Ordner werden nur nach Datum geordnet, sonst müsste von jeder Nachricht der Kopf gelesen werden.
    if (by === 'date' || !found.length || found.length > 20_000) {
      // Nach dem Datum des Eingangs, nicht nach der Nummer auf dem Server: Die Nummer steigt mit dem Ablegen,
      // und eine nachträglich übernommene alte Nachricht stünde sonst als neueste oben.
      const dates = await this.arrivalDates(client, folderId, found);
      const direction = ascending ? 1 : -1;
      return [...found].sort((x, y) => ((dates.get(x) || 0) - (dates.get(y) || 0) || x - y) * direction);
    }
    const meta = await client.fetchAll(ranges(found), { uid: true, envelope: true, size: true, internalDate: true }, { uid: true });
    const compare = compareMessages(sort);
    return meta
      .map((m) => ({
        uid: m.uid,
        from: addresses(m.envelope?.from),
        subject: m.envelope?.subject || '',
        size: m.size || 0,
        receivedAt: new Date(m.internalDate || m.envelope?.date || 0).toISOString(),
      }))
      .sort(compare)
      .map((m) => m.uid);
  }

  /**
   * Das Datum des Eingangs je Nachricht. Es ändert sich nie; einmal gelesen,
   * bleibt es deshalb im Speicher, und nur neue Nachrichten werden nachgefragt.
   */
  private async arrivalDates(client: ImapFlow, folderId: string, uids: number[]): Promise<Map<number, number>> {
    // Vergibt der Server die Nummern neu, gilt das Gemerkte nicht mehr.
    const validity = client.mailbox ? String(client.mailbox.uidValidity) : '';
    let cached = this.dates.get(folderId);
    if (!cached || cached.validity !== validity) {
      cached = { validity, dates: new Map() };
      this.dates.set(folderId, cached);
    }
    const missing = uids.filter((uid) => !cached.dates.has(uid));
    if (missing.length) {
      for (const m of await client.fetchAll(ranges(missing), { uid: true, internalDate: true }, { uid: true })) {
        cached.dates.set(m.uid, new Date(m.internalDate || 0).getTime());
      }
    }
    return cached.dates;
  }

  /** Liest die Zeilen der Liste für die genannten Nachrichten, in deren Reihenfolge. */
  private async load(client: ImapFlow, folderId: string, page: number[]): Promise<MessageSummary[]> {
    if (!page.length) return [];
    const fetched = await client.fetchAll(ranges(page), LIST_QUERY, { uid: true });

    // Vorschautexte: je Lage des Textteils ein Abruf für alle betroffenen Nachrichten.
    const previews = new Map<number, string>();
    const groups = new Map<string, { node: MessageStructureObject; uid: number }[]>();
    for (const m of fetched) {
      const node = previewPart(m.bodyStructure);
      if (!node) continue;
      const key = node.part || '1';
      groups.set(key, [...(groups.get(key) || []), { node, uid: m.uid }]);
    }
    for (const [key, entries] of groups) {
      try {
        const parts = await client.fetchAll(ranges(entries.map((e) => e.uid)), { uid: true, bodyParts: [{ key, start: 0, maxLength: 1200 }] }, { uid: true });
        for (const p of parts) {
          const data = p.bodyParts ? [...p.bodyParts.values()][0] : undefined;
          const node = entries.find((e) => e.uid === p.uid)?.node;
          if (data && node) previews.set(p.uid, decodePart(data, node));
        }
      } catch {
        // Die Vorschau ist Beiwerk; ohne sie bleibt die Liste benutzbar.
      }
    }
    const byUid = new Map(fetched.map((m) => [m.uid, summary(folderId, m, previews.get(m.uid) || '')]));
    return page.map((uid) => byUid.get(uid)).filter((m): m is MessageSummary => !!m);
  }

  async messages(folderId: string, options: ListOptions): Promise<ListResult> {
    const query = parseSearch(options.search || '');
    if (options.search && options.allFolders) return this.searchEverywhere(query, options);
    return this.withBox(folderId, async (client) => {
      const uids = await this.orderedUids(client, folderId, this.criteria(query, options), options.sort);
      return { items: await this.load(client, folderId, uids.slice(options.position, options.position + options.limit)), total: uids.length };
    });
  }

  /**
   * Sucht in allen Ordnern außer Papierkorb und Junk. IMAP kennt keine Suche
   * über Ordnergrenzen; jeder Ordner wird deshalb einzeln gefragt und das
   * Ergebnis zusammengeführt.
   */
  private async searchEverywhere(query: SearchQuery, options: ListOptions): Promise<ListResult> {
    const folders = (await this.folders()).filter((f) => f.role !== 'trash' && f.role !== 'junk' && f.total > 0);
    const wanted = options.position + options.limit;
    const criteria = this.criteria(query, options);
    const hits: MessageSummary[] = [];
    let total = 0;
    for (const folder of folders) {
      try {
        await this.withBox(folder.id, async (client) => {
          const uids = await this.orderedUids(client, folder.id, criteria, options.sort);
          total += uids.length;
          hits.push(...(await this.load(client, folder.id, uids.slice(0, wanted))));
        });
      } catch {
        // Ein Ordner, der sich nicht öffnen lässt, soll die Suche in den übrigen nicht verhindern.
      }
    }
    return { items: hits.sort(compareMessages(options.sort)).slice(options.position, wanted), total };
  }

  async message(id: string): Promise<MessageFull> {
    const { uid, path } = splitId(id);
    const fetched = await this.withBox(path, (client) => client.fetchOne(String(uid), { ...LIST_QUERY, source: true }, { uid: true }));
    if (!fetched || !fetched.source) throw new Error(t('Die Nachricht ist auf dem Server nicht mehr vorhanden.'));
    // Bilder bleiben als cid:-Verweise stehen; die Oberfläche setzt sie selbst ein.
    const parsed = await simpleParser(fetched.source, { skipImageLinks: true, skipTextToHtml: true });
    const files = parsed.attachments.map((a) => ({
      name: a.filename || t('Anhang'),
      type: a.contentType || 'application/octet-stream',
      content: a.content,
      cid: a.cid || null,
      inline: a.contentDisposition === 'inline' && !!a.cid,
    }));
    this.parts.set(id, files);
    if (this.parts.size > 25) this.parts.delete(this.parts.keys().next().value!);
    const attachments: Attachment[] = files.map((f, index) => ({
      blobId: `${id}#${index}`, name: f.name, type: f.type, size: f.content.length, cid: f.cid, inline: f.inline,
    }));
    // Als Anlage weitergeleitete Nachrichten: Ohne sie bliebe der Lesebereich bei manchem Weiterleiten aus Outlook leer.
    const embedded: EmbeddedMessage[] = [];
    for (const part of parsed.attachments) {
      if (part.contentType !== 'message/rfc822' || part.content.length > 20_000_000 || embedded.length >= 10) continue;
      try {
        const inner = await simpleParser(part.content, { skipImageLinks: true, skipTextToHtml: true });
        embedded.push({
          subject: inner.subject || '',
          from: parsedAddresses(inner.from),
          to: parsedAddresses(inner.to),
          cc: parsedAddresses(inner.cc),
          date: inner.date ? inner.date.toISOString() : null,
          html: inner.html || null,
          text: inner.text || null,
          attachments: inner.attachments.map((a) => a.filename || t('Anhang')),
        });
      } catch {
        // Unlesbar: Sie bleibt eine gewöhnliche Anlage, die sich speichern lässt.
      }
    }
    const references = parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [];
    const base = summary(path, fetched, (parsed.text || '').replace(/\s+/g, ' ').trim().slice(0, 200));
    return {
      ...base,
      from: parsedAddresses(parsed.from).length ? parsedAddresses(parsed.from) : base.from,
      to: parsedAddresses(parsed.to).length ? parsedAddresses(parsed.to) : base.to,
      cc: parsedAddresses(parsed.cc),
      bcc: parsedAddresses(parsed.bcc),
      replyTo: parsedAddresses(parsed.replyTo),
      html: parsed.html || null,
      text: parsed.text || null,
      attachments,
      messageId: parsed.messageId ? [bare(parsed.messageId)] : [],
      references: references.map(bare),
      embedded,
    };
  }

  async listForImport(folderId: string): Promise<{ id: string; messageId: string }[]> {
    return this.withBox(folderId, async (client) => {
      if (!client.mailbox || !client.mailbox.exists) return [];
      const all = await client.fetchAll('1:*', { uid: true, envelope: true });
      return all.sort((a, b) => a.uid - b.uid).map((m) => ({ id: messageId(folderId, m.uid), messageId: bare(m.envelope?.messageId || '') }));
    });
  }

  async raw(id: string): Promise<RawMessage> {
    const { uid, path } = splitId(id);
    const m = await this.withBox(path, (client) => client.fetchOne(String(uid), { uid: true, source: true, flags: true, internalDate: true }, { uid: true }));
    if (!m || !m.source) throw new Error(t('Die Nachricht ist auf dem Server nicht mehr vorhanden.'));
    const flags = m.flags || new Set<string>();
    return {
      source: m.source,
      seen: flags.has('\\Seen'),
      flagged: flags.has('\\Flagged'),
      answered: flags.has('\\Answered'),
      draft: flags.has('\\Draft'),
      categories: categoriesOf(flags),
      date: new Date(m.internalDate || Date.now()).toISOString(),
    };
  }

  async appendRaw(folderId: string, message: RawMessage): Promise<void> {
    const client = await this.connection();
    const flags = [
      ...(message.seen ? ['\\Seen'] : []),
      ...(message.flagged ? ['\\Flagged'] : []),
      ...(message.answered ? ['\\Answered'] : []),
      ...(message.draft ? ['\\Draft'] : []),
      ...message.categories,
    ];
    const result = await client.append(folderId, Buffer.from(message.source), flags, new Date(message.date));
    if (!result) throw new Error(t('Der Server hat die Nachricht nicht angenommen.'));
  }

  async setFlags(ids: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
    for (const [path, uids] of byFolder(ids)) {
      await this.withBox(path, async (client) => {
        const range = uids.join(',');
        if (flags.seen !== undefined) await (flags.seen ? client.messageFlagsAdd(range, ['\\Seen'], { uid: true }) : client.messageFlagsRemove(range, ['\\Seen'], { uid: true }));
        if (flags.flagged !== undefined) await (flags.flagged ? client.messageFlagsAdd(range, ['\\Flagged'], { uid: true }) : client.messageFlagsRemove(range, ['\\Flagged'], { uid: true }));
      });
    }
  }

  async setCategories(ids: string[], add: string[], remove: string[]): Promise<void> {
    for (const [path, uids] of byFolder(ids)) {
      await this.withBox(path, async (client) => {
        // Nicht jeder Server speichert eigene Schlüsselwörter; dann lehnt er das Setzen ab.
        if (add.length && !(await client.messageFlagsAdd(ranges(uids), add, { uid: true }).catch(() => false))) {
          throw new Error(t('Dieser Mailserver speichert keine Kategorien.'));
        }
        if (remove.length) await client.messageFlagsRemove(ranges(uids), remove, { uid: true }).catch(() => false);
      });
    }
  }

  async move(ids: string[], folderId: string): Promise<void> {
    for (const [path, uids] of byFolder(ids)) {
      if (path === folderId) continue;
      await this.withBox(path, (client) => client.messageMove(uids.join(','), folderId, { uid: true }));
    }
  }

  async remove(ids: string[], permanent: boolean): Promise<void> {
    const trash = await this.roleId('trash');
    for (const [path, uids] of byFolder(ids)) {
      await this.withBox(path, async (client) => {
        if (permanent || !trash || path === trash) await client.messageDelete(uids.join(','), { uid: true });
        else await client.messageMove(uids.join(','), trash, { uid: true });
      });
    }
  }

  async markAllRead(folderId: string): Promise<void> {
    await this.withBox(folderId, (client) => client.messageFlagsAdd({ seen: false }, ['\\Seen']));
  }

  async emptyFolder(folderId: string): Promise<void> {
    await this.withBox(folderId, async (client) => {
      if (client.mailbox && client.mailbox.exists) await client.messageDelete('1:*');
    });
  }

  async download(blobId: string): Promise<Buffer> {
    const uploaded = this.uploads.get(blobId);
    if (uploaded) return uploaded;
    const cut = blobId.lastIndexOf('#');
    const id = blobId.slice(0, cut);
    const index = Number(blobId.slice(cut + 1));
    if (cut < 0 || !Number.isInteger(index)) throw new Error(t('Die Anlage ist nicht mehr verfügbar.'));
    if (!this.parts.has(id)) await this.message(id);
    const part = this.parts.get(id)?.[index];
    if (!part) throw new Error(t('Die Anlage ist nicht mehr verfügbar.'));
    return part.content;
  }

  async upload(name: string, type: string, data: ArrayBuffer): Promise<Attachment> {
    const blobId = `up:${randomUUID()}`;
    this.uploads.set(blobId, Buffer.from(data));
    return { blobId, name, type, size: data.byteLength };
  }

  /** Baut die fertige Nachricht. Für die Ablage bleibt die Bcc-Zeile erhalten, für den Versand nicht. */
  private async compose(draft: Draft, id: string, date: Date, keepBcc: boolean): Promise<Buffer> {
    const person = (a: Address) => ({ name: a.name || '', address: a.email });
    const attachments: { filename: string; contentType: string; content: Buffer; cid?: string; contentDisposition?: 'inline' }[] = await Promise.all(
      draft.attachments.map(async (a) => ({ filename: a.name, contentType: a.type, content: await this.download(a.blobId) })),
    );
    // Im Text eingefügte Bilder stehen als data:-Adresse im HTML. Viele Programme zeigen solche Bilder nicht an;
    // deshalb wird jedes zu einer Anlage, auf die der Text über ihre Kennung (cid:) verweist.
    const html = draft.html.replace(/(<img\b[^>]*?\bsrc=")data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)"/gi, (_whole, before: string, type: string, data: string) => {
      const cid = `${randomUUID()}@freelook`;
      attachments.push({ filename: `bild.${type.split('/')[1].replace('jpeg', 'jpg')}`, contentType: type, content: Buffer.from(data, 'base64'), cid, contentDisposition: 'inline' });
      return `${before}cid:${cid}"`;
    });
    const mail = new MailComposer({
      from: { name: this.displayName || '', address: this.email },
      to: draft.to.map(person),
      cc: draft.cc.map(person),
      bcc: draft.bcc.map(person),
      subject: draft.subject,
      text: draft.text,
      html,
      attachments,
      messageId: id,
      date,
      inReplyTo: draft.inReplyTo?.[0] ? `<${draft.inReplyTo[0]}>` : undefined,
      references: draft.references?.map((r) => `<${r}>`),
      priority: draft.importance === 'high' ? 'high' : draft.importance === 'low' ? 'low' : undefined,
      headers: draft.requestReceipt ? { 'Disposition-Notification-To': this.email } : undefined,
      // Einladung, Absage oder Antwort zu einer Besprechung: als eigener Teil neben dem Text, so erkennen ihn die Kalenderprogramme.
      icalEvent: draft.calendar ? { method: draft.calendar.method, content: draft.calendar.ics } : undefined,
    }).compile();
    (mail as unknown as { keepBcc: boolean }).keepBcc = keepBcc;
    return mail.build();
  }

  private newMessageId(): string {
    return `<${randomUUID()}@${this.email.split('@')[1] || 'localhost'}>`;
  }

  private transport() {
    if (!this.smtp) throw new Error(t('Für dieses Konto ist kein Server für den Versand eingerichtet.'));
    return nodemailer.createTransport({
      host: this.smtp.host,
      port: this.smtp.port,
      secure: this.smtp.security === 'tls',
      requireTLS: this.smtp.security === 'starttls',
      ignoreTLS: this.smtp.security === 'none',
      auth: { user: this.username, pass: this.password },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
    });
  }

  /** Prüft beim Einrichten, ob sich auch der Versand anmelden kann. */
  async verifySmtp(): Promise<void> {
    const transport = this.transport();
    try {
      await transport.verify();
    } catch (err) {
      throw this.friendly(err, this.smtp!.host);
    } finally {
      transport.close();
    }
  }

  async send(draft: Draft): Promise<void> {
    const id = this.newMessageId();
    const date = new Date();
    const recipients = [...draft.to, ...draft.cc, ...draft.bcc].map((a) => a.email);
    const transport = this.transport();
    try {
      await transport.sendMail({ envelope: { from: this.email, to: recipients }, raw: await this.compose(draft, id, date, false) });
    } catch (err: any) {
      const reason = err?.response || err?.message || t('unbekannt');
      throw new Error(t('Die Nachricht wurde nicht gesendet: {detail}', { detail: String(reason) }));
    } finally {
      transport.close();
    }

    // Ab hier ist die Nachricht unterwegs; was folgt, darf das Senden nicht mehr als gescheitert melden.
    try {
      const sent = await this.roleId('sent');
      // Gmail legt die gesendete Nachricht selbst ab; eine zweite Kopie wäre doppelt.
      if (sent && !/(^|\.)gmail\.com$/i.test(this.imap.host)) {
        const client = await this.connection();
        await client.append(sent, await this.compose(draft, id, date, true), ['\\Seen'], date);
      }
      if (draft.answeredId) {
        const { uid, path } = splitId(draft.answeredId);
        await this.withBox(path, (client) => client.messageFlagsAdd(String(uid), ['\\Answered'], { uid: true }));
      }
      if (draft.forwardedId) {
        const { uid, path } = splitId(draft.forwardedId);
        await this.withBox(path, (client) => client.messageFlagsAdd(String(uid), ['$Forwarded'], { uid: true }));
      }
      if (draft.draftId) await this.remove([draft.draftId], true);
    } catch {
      /* Nacharbeiten: siehe oben */
    }
  }

  async saveDraft(draft: Draft): Promise<string> {
    const drafts = await this.roleId('drafts');
    if (!drafts) throw new Error(t('Auf dem Server gibt es keinen Ordner für Entwürfe.'));
    const client = await this.connection();
    const date = new Date();
    const result = await client.append(drafts, await this.compose(draft, this.newMessageId(), date, true), ['\\Draft', '\\Seen'], date);
    if (draft.draftId) await this.remove([draft.draftId], true).catch(() => undefined);
    return result && result.uid ? messageId(drafts, result.uid) : '';
  }

  private childPath(parentPath: string, name: string): string {
    if (!parentPath) return name;
    return parentPath + (this.meta.get(parentPath)?.delimiter || '/') + name;
  }

  async createFolder(name: string, parentId: string | null): Promise<void> {
    // Trennzeichen und Elternpfad stammen aus der Ordnerliste; sie muss den neuesten Stand haben.
    await this.folders();
    const client = await this.connection();
    await client.mailboxCreate(this.childPath(parentId || '', name));
  }

  async renameFolder(folderId: string, name: string): Promise<void> {
    // Trennzeichen und Elternpfad stammen aus der Ordnerliste; sie muss den neuesten Stand haben.
    await this.folders();
    const client = await this.connection();
    await client.mailboxRename(folderId, this.childPath(this.meta.get(folderId)?.parentPath || '', name));
  }

  /** Wie in Outlook: Ein Ordner wandert erst in den Papierkorb und wird dort endgültig gelöscht. */
  async deleteFolder(folderId: string): Promise<void> {
    const all = await this.folders();
    const folder = all.find((f) => f.id === folderId);
    if (!folder) return;
    if (folder.role) throw new Error(t('Standardordner können nicht gelöscht werden.'));
    const trash = all.find((f) => f.role === 'trash')?.id;
    const client = await this.connection();
    const inTrash = !!trash && folderId.startsWith(trash + (this.meta.get(trash)?.delimiter || '/'));
    if (trash && !inTrash) {
      try {
        await client.mailboxRename(folderId, this.childPath(trash, this.meta.get(folderId)?.name || folder.name));
        return;
      } catch {
        // Manche Server erlauben unter dem Papierkorb keine Ordner; dann wird gleich gelöscht.
      }
    }
    await client.mailboxDelete(folderId);
  }
}
