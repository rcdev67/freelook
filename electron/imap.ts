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
  Address, Attachment, Draft, Folder, FolderRole, ListOptions, ListResult, MessageFull, MessageSummary, ServerEndpoint,
} from '../src/backend/types';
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

function summary(path: string, m: FetchMessageObject, preview: string): MessageSummary {
  const env = m.envelope || {};
  const flags = m.flags || new Set<string>();
  const id = messageId(path, m.uid);
  return {
    id,
    threadId: env.messageId || id,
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
  };
}

const LIST_QUERY = { uid: true, envelope: true, flags: true, bodyStructure: true, size: true, internalDate: true, headers: ['importance', 'x-priority'] };

export class ImapClient implements MailClient {
  private conn: ImapFlow | null = null;
  private connecting: Promise<ImapFlow> | null = null;
  private folderCache: Folder[] = [];
  private meta = new Map<string, FolderMeta>();
  /** Anlagen zuletzt gelesener Nachrichten, damit Speichern und Weiterleiten nicht neu laden müssen. */
  private parts = new Map<string, { name: string; type: string; content: Buffer }[]>();
  private uploads = new Map<string, Buffer>();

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
    return new Error(t('Der Server {host} ist nicht erreichbar ({cause}).', { host, cause: String(cause) }));
  }

  private connection(): Promise<ImapFlow> {
    if (this.conn?.usable) return Promise.resolve(this.conn);
    if (!this.connecting) {
      const client = new ImapFlow({
        host: this.imap.host,
        port: this.imap.port,
        secure: this.imap.security === 'tls',
        doSTARTTLS: this.imap.security === 'starttls' ? true : this.imap.security === 'none' ? false : undefined,
        auth: { user: this.username, pass: this.password },
        logger: false,
      });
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

  async messages(folderId: string, options: ListOptions): Promise<ListResult> {
    return this.withBox(folderId, async (client) => {
      const query: SearchObject = {};
      if (options.unreadOnly) query.seen = false;
      if (options.search) query.text = options.search;
      if (!Object.keys(query).length) query.all = true;
      const found = (await client.search(query, { uid: true })) || [];
      // Die UID steigt mit dem Eingang; die höchsten sind die neuesten.
      const uids = [...found].sort((a, b) => b - a);
      const page = uids.slice(options.position, options.position + options.limit);
      if (!page.length) return { items: [], total: uids.length };

      const fetched = await client.fetchAll(page.join(','), LIST_QUERY, { uid: true });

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
          const parts = await client.fetchAll(entries.map((e) => e.uid).join(','), { uid: true, bodyParts: [{ key, start: 0, maxLength: 1200 }] }, { uid: true });
          for (const p of parts) {
            const data = p.bodyParts ? [...p.bodyParts.values()][0] : undefined;
            const node = entries.find((e) => e.uid === p.uid)?.node;
            if (data && node) previews.set(p.uid, decodePart(data, node));
          }
        } catch {
          // Die Vorschau ist Beiwerk; ohne sie bleibt die Liste benutzbar.
        }
      }

      const items = fetched
        .map((m) => summary(folderId, m, previews.get(m.uid) || ''))
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      return { items, total: uids.length };
    });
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
    };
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
    const attachments = await Promise.all(
      draft.attachments.map(async (a) => ({ filename: a.name, contentType: a.type, content: await this.download(a.blobId) })),
    );
    const mail = new MailComposer({
      from: { name: this.displayName || '', address: this.email },
      to: draft.to.map(person),
      cc: draft.cc.map(person),
      bcc: draft.bcc.map(person),
      subject: draft.subject,
      text: draft.text,
      html: draft.html,
      attachments,
      messageId: id,
      date,
      inReplyTo: draft.inReplyTo?.[0] ? `<${draft.inReplyTo[0]}>` : undefined,
      references: draft.references?.map((r) => `<${r}>`),
      priority: draft.importance === 'high' ? 'high' : draft.importance === 'low' ? 'low' : undefined,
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
