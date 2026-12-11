// JMAP-Anbindung (RFC 8620 Kern, RFC 8621 Mail). Läuft im Hauptprozess:
// dort gibt es keine CORS-Schranke, und das Kennwort erreicht die Oberfläche nie.

import type {
  Address, Attachment, Draft, Folder, FolderRole, ListOptions, ListResult,
  MessageFull, MessageSummary, RawMessage,
} from '../src/backend/types';

import { categoriesOf } from '../src/categories';
import { parseSearch } from '../src/search';
import type { MailClient } from './client';
import { t } from './i18n';

const CORE = 'urn:ietf:params:jmap:core';
const MAIL = 'urn:ietf:params:jmap:mail';
const SUBMISSION = 'urn:ietf:params:jmap:submission';

type Call = [string, Record<string, unknown>, string];

const LIST_PROPERTIES = [
  'id', 'threadId', 'mailboxIds', 'keywords', 'from', 'to', 'subject',
  'receivedAt', 'preview', 'hasAttachment', 'size', 'header:Importance:asText',
];

const ROLES: FolderRole[] = ['inbox', 'drafts', 'sent', 'trash', 'junk', 'archive'];

export function normalizeUrl(url: string): string {
  let u = url.trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u.replace(/\/+$/, '');
}

function addresses(list: unknown): Address[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => a && typeof a.email === 'string')
    .map((a) => ({ name: a.name || undefined, email: a.email }));
}

function summary(e: any): MessageSummary {
  const kw = e.keywords || {};
  const imp = String(e['header:Importance:asText'] || '').trim().toLowerCase();
  return {
    id: e.id,
    threadId: e.threadId || e.id,
    folderIds: Object.keys(e.mailboxIds || {}),
    from: addresses(e.from),
    to: addresses(e.to),
    subject: e.subject || '',
    preview: e.preview || '',
    receivedAt: e.receivedAt,
    seen: !!kw.$seen,
    flagged: !!kw.$flagged,
    answered: !!kw.$answered,
    forwarded: !!kw.$forwarded,
    draft: !!kw.$draft,
    hasAttachment: !!e.hasAttachment,
    size: e.size || 0,
    importance: imp === 'high' ? 'high' : imp === 'low' ? 'low' : 'normal',
    categories: categoriesOf(Object.keys(kw)),
  };
}

export class JmapClient implements MailClient {
  private session: any = null;
  private readonly auth: string;
  private readonly base: string;
  private folderCache: Folder[] = [];

  constructor(serverUrl: string, username: string, password: string, private readonly email: string, private readonly displayName: string) {
    this.base = normalizeUrl(serverUrl);
    this.auth = 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
  }

  private async http(url: string, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { Authorization: this.auth, Accept: 'application/json', ...(init.headers || {}) },
      });
    } catch (err: any) {
      const cause = err?.cause?.code || err?.cause?.message || err?.message || t('unbekannt');
      throw Object.assign(new Error(t('Der Server {host} ist nicht erreichbar ({cause}).', { host: new URL(url).host, cause })), { cause: err });
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(t('Der Server hat die Anmeldung abgelehnt. Benutzername und Kennwort prüfen.'));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(t('Der Server antwortet mit {status}. {detail}', { status: `${res.status} ${res.statusText}`, detail: text.slice(0, 200) }));
    }
    return res;
  }

  close(): void {
    this.session = null;
  }

  async connect(): Promise<void> {
    const res = await this.http(`${this.base}/.well-known/jmap`);
    const session = await res.json().catch(() => null);
    if (!session || !session.apiUrl || !session.primaryAccounts?.[MAIL]) {
      throw new Error(t('Unter dieser Adresse antwortet kein JMAP-Server mit einem Mail-Konto.'));
    }
    this.session = session;
  }

  private async ready(): Promise<void> {
    if (!this.session) await this.connect();
  }

  private get accountId(): string {
    return this.session.primaryAccounts[MAIL];
  }

  /** Der Server nennt seine Adressen selbst; relative Angaben gelten ab der Basisadresse. */
  private absolute(url: string): string {
    return new URL(url, this.base + '/').toString();
  }

  private async call(calls: Call[], withSubmission = false): Promise<any[]> {
    await this.ready();
    const using = withSubmission ? [CORE, MAIL, SUBMISSION] : [CORE, MAIL];
    const res = await this.http(this.absolute(this.session.apiUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ using, methodCalls: calls }),
    });
    const body = await res.json();
    const responses: any[] = body.methodResponses || [];
    for (const [name, args] of responses) {
      if (name === 'error') {
        throw new Error(t('JMAP-Fehler: {detail}', { detail: `${args.type}${args.description ? ' – ' + args.description : ''}` }));
      }
    }
    return responses;
  }

  /** Wirft, wenn Email/set oder Mailbox/set einzelne Einträge abgelehnt hat. */
  private check(setResult: any): void {
    for (const key of ['notCreated', 'notUpdated', 'notDestroyed']) {
      const failed = setResult?.[key];
      if (failed && Object.keys(failed).length) {
        const first: any = Object.values(failed)[0];
        throw new Error(t('Der Server hat die Änderung abgelehnt: {detail}', { detail: `${first.type}${first.description ? ' – ' + first.description : ''}` }));
      }
    }
  }

  async folders(): Promise<Folder[]> {
    const [[, result]] = await this.call([['Mailbox/get', { accountId: this.accountId, ids: null }, 'm']]);
    this.folderCache = (result.list as any[]).map((m) => ({
      id: m.id,
      name: m.name,
      parentId: m.parentId || null,
      role: ROLES.includes(m.role) ? m.role : null,
      unread: m.unreadEmails || 0,
      total: m.totalEmails || 0,
      sortOrder: m.sortOrder || 0,
    }));
    return this.folderCache;
  }

  private async roleId(role: FolderRole): Promise<string | null> {
    if (!this.folderCache.length) await this.folders();
    return this.folderCache.find((f) => f.role === role)?.id || null;
  }

  async messages(folderId: string, options: ListOptions): Promise<ListResult> {
    const parsed = parseSearch(options.search || '');
    // Jede Bedingung für sich; mehrere werden mit UND verknüpft, weil ein Filter je Art nur eine fasst.
    const conditions: Record<string, unknown>[] = [];
    if (!(options.search && options.allFolders)) conditions.push({ inMailbox: folderId });
    if (parsed.text) conditions.push({ text: parsed.text });
    if (parsed.from) conditions.push({ from: parsed.from });
    if (parsed.to) conditions.push({ to: parsed.to });
    if (parsed.subject) conditions.push({ subject: parsed.subject });
    if (options.unreadOnly || parsed.unread) conditions.push({ notKeyword: '$seen' });
    if (parsed.flagged) conditions.push({ hasKeyword: '$flagged' });
    const filter = conditions.length === 1 ? conditions[0] : conditions.length ? { operator: 'AND', conditions } : undefined;
    const property = { date: 'receivedAt', from: 'from', subject: 'subject', size: 'size' }[options.sort?.by || 'date'];
    const responses = await this.call([
      ['Email/query', {
        accountId: this.accountId,
        filter,
        sort: [{ property, isAscending: !!options.sort?.ascending }],
        position: options.position,
        limit: options.limit,
        calculateTotal: true,
      }, 'q'],
      ['Email/get', {
        accountId: this.accountId,
        '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
        properties: LIST_PROPERTIES,
      }, 'g'],
    ]);
    const query = responses[0][1];
    const list: any[] = responses[1][1].list || [];
    return { items: list.map(summary), total: query.total ?? list.length };
  }

  async message(id: string): Promise<MessageFull> {
    const [[, result]] = await this.call([['Email/get', {
      accountId: this.accountId,
      ids: [id],
      properties: [...LIST_PROPERTIES, 'cc', 'bcc', 'replyTo', 'messageId', 'references', 'bodyValues', 'htmlBody', 'textBody', 'attachments'],
      bodyProperties: ['partId', 'blobId', 'size', 'name', 'type', 'cid', 'disposition'],
      fetchHTMLBodyValues: true,
      fetchTextBodyValues: true,
      maxBodyValueBytes: 4 * 1024 * 1024,
    }, 'g']]);
    const e = result.list?.[0];
    if (!e) throw new Error(t('Die Nachricht ist auf dem Server nicht mehr vorhanden.'));
    const values = e.bodyValues || {};
    const join = (parts: any[], type: string) =>
      (parts || []).filter((p) => p.type === type && values[p.partId]).map((p) => values[p.partId].value).join('\n');
    const html = join(e.htmlBody, 'text/html');
    const text = join(e.textBody, 'text/plain') || join(e.htmlBody, 'text/plain');
    const attachments: Attachment[] = (e.attachments || []).map((a: any) => ({
      blobId: a.blobId,
      name: a.name || t('Anhang'),
      type: a.type || 'application/octet-stream',
      size: a.size || 0,
      cid: a.cid || null,
      inline: a.disposition === 'inline' && !!a.cid,
    }));
    return {
      ...summary(e),
      cc: addresses(e.cc),
      bcc: addresses(e.bcc),
      replyTo: addresses(e.replyTo),
      html: html || null,
      text: text || null,
      attachments,
      messageId: e.messageId || [],
      references: e.references || [],
    };
  }

  private async update(patches: Record<string, Record<string, unknown>>): Promise<void> {
    if (!Object.keys(patches).length) return;
    const [[, result]] = await this.call([['Email/set', { accountId: this.accountId, update: patches }, 's']]);
    this.check(result);
  }

  async setFlags(ids: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
    const patch: Record<string, unknown> = {};
    if (flags.seen !== undefined) patch['keywords/$seen'] = flags.seen ? true : null;
    if (flags.flagged !== undefined) patch['keywords/$flagged'] = flags.flagged ? true : null;
    await this.update(Object.fromEntries(ids.map((id) => [id, patch])));
  }

  async listForImport(folderId: string): Promise<{ id: string; messageId: string }[]> {
    const ids = await this.allIds({ inMailbox: folderId });
    const items: { id: string; messageId: string }[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const [[, result]] = await this.call([['Email/get', { accountId: this.accountId, ids: ids.slice(i, i + 500), properties: ['id', 'messageId', 'receivedAt'] }, 'g']]);
      for (const e of result.list as any[]) items.push({ id: e.id, messageId: (e.messageId || [])[0] || '' });
    }
    return items;
  }

  async raw(id: string): Promise<RawMessage> {
    const [[, result]] = await this.call([['Email/get', { accountId: this.accountId, ids: [id], properties: ['blobId', 'keywords', 'receivedAt'] }, 'g']]);
    const e = result.list?.[0];
    if (!e) throw new Error(t('Die Nachricht ist auf dem Server nicht mehr vorhanden.'));
    const kw = e.keywords || {};
    return {
      source: await this.download(e.blobId, 'nachricht.eml', 'message/rfc822'),
      seen: !!kw.$seen,
      flagged: !!kw.$flagged,
      answered: !!kw.$answered,
      draft: !!kw.$draft,
      categories: categoriesOf(Object.keys(kw)),
      date: e.receivedAt,
    };
  }

  async appendRaw(folderId: string, message: RawMessage): Promise<void> {
    const bytes = Buffer.from(message.source);
    const blob = await this.upload('nachricht.eml', 'message/rfc822', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const keywords: Record<string, boolean> = {};
    if (message.seen) keywords.$seen = true;
    if (message.flagged) keywords.$flagged = true;
    if (message.answered) keywords.$answered = true;
    if (message.draft) keywords.$draft = true;
    for (const category of message.categories) keywords[category] = true;
    const [[, result]] = await this.call([['Email/import', {
      accountId: this.accountId,
      emails: { i: { blobId: blob.blobId, mailboxIds: { [folderId]: true }, keywords, receivedAt: message.date } },
    }, 'i']]);
    this.check(result);
  }

  async setCategories(ids: string[], add: string[], remove: string[]): Promise<void> {
    const patch: Record<string, unknown> = {};
    for (const keyword of add) patch[`keywords/${keyword}`] = true;
    for (const keyword of remove) patch[`keywords/${keyword}`] = null;
    await this.update(Object.fromEntries(ids.map((id) => [id, patch])));
  }

  async move(ids: string[], folderId: string): Promise<void> {
    await this.update(Object.fromEntries(ids.map((id) => [id, { mailboxIds: { [folderId]: true } }])));
  }

  private async destroy(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      const [[, result]] = await this.call([['Email/set', { accountId: this.accountId, destroy: ids.slice(i, i + 200) }, 's']]);
      this.check(result);
    }
  }

  async remove(ids: string[], permanent: boolean): Promise<void> {
    const trash = await this.roleId('trash');
    if (permanent || !trash) await this.destroy(ids);
    else await this.move(ids, trash);
  }

  private async allIds(filter: Record<string, unknown>): Promise<string[]> {
    const ids: string[] = [];
    for (;;) {
      const [[, result]] = await this.call([['Email/query', { accountId: this.accountId, filter, position: ids.length, limit: 500 }, 'q']]);
      ids.push(...result.ids);
      if (!result.ids.length || result.ids.length < 500) return ids;
    }
  }

  async markAllRead(folderId: string): Promise<void> {
    const ids = await this.allIds({ inMailbox: folderId, notKeyword: '$seen' });
    for (let i = 0; i < ids.length; i += 200) await this.setFlags(ids.slice(i, i + 200), { seen: true });
  }

  async emptyFolder(folderId: string): Promise<void> {
    await this.destroy(await this.allIds({ inMailbox: folderId }));
  }

  private emailObject(draft: Draft, folderId: string): Record<string, unknown> {
    const email: Record<string, unknown> = {
      mailboxIds: { [folderId]: true },
      keywords: { $draft: true, $seen: true },
      from: [{ name: this.displayName || null, email: this.email }],
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      subject: draft.subject,
      textBody: [{ partId: 't', type: 'text/plain' }],
      htmlBody: [{ partId: 'h', type: 'text/html' }],
      bodyValues: { t: { value: draft.text }, h: { value: draft.html } },
      attachments: draft.attachments.map((a) => ({ blobId: a.blobId, type: a.type, name: a.name, disposition: 'attachment' })),
    };
    if (draft.requestReceipt) email['header:Disposition-Notification-To:asText'] = this.email;
    if (draft.inReplyTo?.length) email.inReplyTo = draft.inReplyTo;
    if (draft.references?.length) email.references = draft.references;
    if (draft.importance && draft.importance !== 'normal') {
      email['header:Importance:asText'] = draft.importance === 'high' ? 'High' : 'Low';
    }
    return email;
  }

  async saveDraft(draft: Draft): Promise<string> {
    const drafts = (await this.roleId('drafts')) || (await this.roleId('inbox'));
    if (!drafts) throw new Error(t('Auf dem Server gibt es keinen Ordner für Entwürfe.'));
    const [[, result]] = await this.call([['Email/set', {
      accountId: this.accountId,
      create: { d: this.emailObject(draft, drafts) },
      ...(draft.draftId ? { destroy: [draft.draftId] } : {}),
    }, 's']]);
    if (result.notCreated?.d) this.check({ notCreated: result.notCreated });
    return result.created.d.id;
  }

  async send(draft: Draft): Promise<void> {
    if (draft.calendar) {
      // Der Kalenderteil einer Besprechung geht hier als Anlage mit; die Angabe der Methode steht in der Datei selbst.
      const data = Buffer.from(draft.calendar.ics, 'utf8');
      const blob = await this.upload('invite.ics', 'text/calendar', data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
      draft = { ...draft, attachments: [...draft.attachments, blob], calendar: undefined };
    }
    const drafts = (await this.roleId('drafts')) || (await this.roleId('inbox'));
    const sent = await this.roleId('sent');
    if (!drafts) throw new Error(t('Auf dem Server gibt es keinen Ordner für Entwürfe.'));

    const [[, identities]] = await this.call([['Identity/get', { accountId: this.accountId, ids: null }, 'i']], true);
    const list: any[] = identities.list || [];
    const identity = list.find((i) => String(i.email).toLowerCase() === this.email.toLowerCase()) || list[0];
    if (!identity) throw new Error(t('Für dieses Konto ist auf dem Server keine Absenderidentität eingerichtet.'));

    const afterSend: Record<string, unknown> = { 'keywords/$draft': null };
    if (sent && sent !== drafts) {
      afterSend[`mailboxIds/${drafts}`] = null;
      afterSend[`mailboxIds/${sent}`] = true;
    }
    const responses = await this.call([
      ['Email/set', { accountId: this.accountId, create: { d: this.emailObject(draft, drafts) } }, 'e'],
      ['EmailSubmission/set', {
        accountId: this.accountId,
        create: { s: { identityId: identity.id, emailId: '#d' } },
        onSuccessUpdateEmail: { '#s': afterSend },
      }, 's'],
    ], true);
    const created = responses.find((r) => r[0] === 'Email/set' && r[2] === 'e')?.[1];
    if (created?.notCreated?.d) this.check({ notCreated: created.notCreated });
    const submitted = responses.find((r) => r[0] === 'EmailSubmission/set')?.[1];
    if (submitted?.notCreated?.s) {
      // Die Nachricht bleibt dann als Entwurf liegen; das soll der Nutzer erfahren.
      const reason = submitted.notCreated.s;
      throw new Error(t('Die Nachricht wurde nicht gesendet und liegt in den Entwürfen: {detail}', { detail: `${reason.type}${reason.description ? ' – ' + reason.description : ''}` }));
    }

    // Nacharbeiten, die das Senden nicht mehr gefährden dürfen.
    const patches: Record<string, Record<string, unknown>> = {};
    if (draft.answeredId) patches[draft.answeredId] = { 'keywords/$answered': true };
    if (draft.forwardedId) patches[draft.forwardedId] = { 'keywords/$forwarded': true };
    await this.update(patches).catch(() => undefined);
    if (draft.draftId) await this.destroy([draft.draftId]).catch(() => undefined);
  }

  async createFolder(name: string, parentId: string | null): Promise<void> {
    const [[, result]] = await this.call([['Mailbox/set', { accountId: this.accountId, create: { n: { name, parentId } } }, 'm']]);
    this.check(result);
  }

  async renameFolder(folderId: string, name: string): Promise<void> {
    const [[, result]] = await this.call([['Mailbox/set', { accountId: this.accountId, update: { [folderId]: { name } } }, 'm']]);
    this.check(result);
  }

  /** Wie in Outlook: Ein Ordner wandert erst in den Papierkorb und wird dort endgültig gelöscht. */
  async deleteFolder(folderId: string): Promise<void> {
    const all = await this.folders();
    const trash = all.find((f) => f.role === 'trash')?.id || null;
    const folder = all.find((f) => f.id === folderId);
    if (!folder) return;
    if (folder.role) throw new Error(t('Standardordner können nicht gelöscht werden.'));
    const args = trash && folder.parentId !== trash
      ? { update: { [folderId]: { parentId: trash } } }
      : { destroy: [folderId], onDestroyRemoveEmails: true };
    const [[, result]] = await this.call([['Mailbox/set', { accountId: this.accountId, ...args }, 'm']]);
    this.check(result);
  }

  async download(blobId: string, name: string, type: string): Promise<Buffer> {
    await this.ready();
    const url = String(this.session.downloadUrl)
      .replace('{accountId}', encodeURIComponent(this.accountId))
      .replace('{blobId}', encodeURIComponent(blobId))
      .replace('{name}', encodeURIComponent(name || 'anhang'))
      .replace('{type}', encodeURIComponent(type || 'application/octet-stream'));
    const res = await this.http(this.absolute(url), { headers: { Accept: '*/*' } });
    return Buffer.from(await res.arrayBuffer());
  }

  async upload(name: string, type: string, data: ArrayBuffer): Promise<Attachment> {
    await this.ready();
    const url = String(this.session.uploadUrl).replace('{accountId}', encodeURIComponent(this.accountId));
    const res = await this.http(this.absolute(url), {
      method: 'POST',
      headers: { 'Content-Type': type || 'application/octet-stream' },
      body: Buffer.from(data),
    });
    const blob = await res.json();
    return { blobId: blob.blobId, name, type: blob.type || type, size: blob.size ?? data.byteLength };
  }
}
