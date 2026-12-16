import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions, net, safeStorage, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DiskCache, isConnectionError } from './cache';
import { checkUrl, DavClient, normalizeDavUrl, suggestDav } from './dav';
import { applyReply, buildContact, buildEvent, buildReply, defaultWindow, forMail, inviteForCalendar, parseContact, parseEvents, parseInvite, uidOf } from './ical';
import type { MailClient } from './client';
import { discover } from './discover';
import { setLang, t } from './i18n';
import { feedEvents, feedName, fetchFeed, normalizeFeedUrl, SUBSCRIPTION, type Subscription } from './subscribe';
import { ImapClient } from './imap';
import { openDirectory, openFiles } from './files';
import { runImport, type ImportSource } from './import';
import { JmapClient, normalizeUrl } from './jmap';
import { exportableData, mergeBundle, seal, unseal, type Bundle, type ExportedAccount } from './transfer';
import { checkUpdate, downloadAndRun, REPOSITORY } from './update';
import type { Attendee, CalEvent, Contact, DavCollection, DavInfo, DavSettings, DavSnapshot, InviteAnswer } from '../src/backend/types';
import type { AccountInfo, Attachment, Draft, Folder, ImportRequest, ListOptions, ListResult, MessageFull, NewAccount, ServerSettings, TransferSummary, UpdateInfo } from '../src/backend/types';

interface StoredAccount extends AccountInfo {
  settings: ServerSettings;
  /** Kennwort, mit dem Schlüsselspeicher des Betriebssystems verschlüsselt (Base64). */
  secret: string | null;
  /** Der Server für Kalender und Kontakte, wenn das Konto mit einem verbunden ist. */
  dav?: StoredDav;
}

interface StoredDav {
  url: string;
  contactsUrl: string;
  username: string;
  /** Eigenes Kennwort, verschlüsselt wie das des Mailkontos; null: das Kennwort des Mailkontos gilt auch hier. */
  secret: string | null;
  /** Wo die Kalender und Adressbücher liegen; beim Verbinden ermittelt. Leer, wenn der Server das eine oder andere nicht anbietet. */
  calendarHome: string;
  contactsHome: string;
}

let win: BrowserWindow | null = null;
const clients = new Map<string, MailClient>();
/** Exportdateien, die für einen Import geöffnet sind. */
const importSources = new Map<string, ImportSource>();
let importRunning = false;
let importCancelled = false;
/** Kennwörter, die sich auf diesem System nicht verschlüsselt ablegen lassen, gelten nur bis zum Beenden. */
const sessionPasswords = new Map<string, string>();

const file = (name: string) => path.join(app.getPath('userData'), name);

/** Exportdateien mit Konten, die für einen Import gewählt sind. */
const transferFiles = new Map<string, string>();

// ---- Zwischenspeicher für die Arbeit ohne Verbindung -----------------------
const cache = new DiskCache(file('zwischenspeicher'));
/** Je Konto: wann zuletzt ein Aufruf an der Verbindung gescheitert ist. Kein Eintrag, solange der Server antwortet. */
const offlineSince = new Map<string, number>();
/** So lange nach einem gescheiterten Versuch antwortet der Zwischenspeicher sofort, statt wieder auf den Server zu warten. */
const RETRY_AFTER_MS = 20_000;

/**
 * Die Oberfläche zeigt in der Statusleiste, wenn der Stand aus dem Zwischenspeicher kommt.
 * Gemeldet wird bei jedem Aufruf: Ein neu geladenes Fenster kennt den Stand sonst nicht.
 */
function setOffline(accountId: string, next: boolean): void {
  if (!next) offlineSince.delete(accountId);
  else if (!offlineSince.has(accountId)) offlineSince.set(accountId, Date.now());
  win?.webContents.send('freelook:offline', [...offlineSince.keys()]);
}

/**
 * Fragt den Server und merkt sich die Antwort. Ist er nicht erreichbar, kommt
 * die zuletzt gemerkte Antwort zurück. Andere Fehler (falsches Kennwort,
 * gelöschte Nachricht) bleiben Fehler.
 */
async function cached<T>(accountId: string, kind: string, key: string, load: () => Promise<T>): Promise<T> {
  if (Date.now() - (offlineSince.get(accountId) || 0) < RETRY_AFTER_MS) {
    const stored = cache.get<T>(accountId, kind, key);
    if (stored !== null) {
      setOffline(accountId, true);
      return stored;
    }
  }
  try {
    const value = await load();
    cache.put(accountId, kind, key, value);
    setOffline(accountId, false);
    return value;
  } catch (err) {
    if (!net.isOnline() || isConnectionError(err)) {
      const stored = cache.get<T>(accountId, kind, key);
      setOffline(accountId, true);
      // Nach der Wartezeit soll der nächste Aufruf den Server wieder versuchen.
      offlineSince.set(accountId, Date.now());
      if (stored !== null) return stored;
      if (kind === 'list') throw new Error(t('Keine Verbindung zum Mailserver. Dieser Ordner wurde noch nicht geladen und ist deshalb ohne Verbindung nicht sichtbar.'));
      if (kind === 'message') throw new Error(t('Keine Verbindung zum Mailserver. Diese Nachricht wurde noch nicht geladen und ist deshalb ohne Verbindung nicht lesbar.'));
    }
    throw err;
  }
}

/** Nachrichten bis zu dieser Größe holt FreeLook im Hintergrund, damit sie ohne Verbindung lesbar sind. */
const PREFETCH_MAX_BYTES = 3 * 1024 * 1024;
const prefetchQueue: { accountId: string; id: string }[] = [];
let prefetching = false;

/** Lädt die Inhalte der gerade gelisteten Nachrichten nach, eine nach der anderen, damit die Arbeit im Vordergrund Vorrang behält. */
function prefetch(accountId: string, result: ListResult): void {
  for (const item of result.items) {
    if (item.size > PREFETCH_MAX_BYTES || cache.has(accountId, 'message', item.id)) continue;
    if (!prefetchQueue.some((q) => q.accountId === accountId && q.id === item.id)) prefetchQueue.push({ accountId, id: item.id });
  }
  if (prefetching) return;
  prefetching = true;
  void (async () => {
    while (prefetchQueue.length) {
      const next = prefetchQueue.shift()!;
      try {
        if (!clients.has(next.accountId)) continue;
        cache.put(next.accountId, 'message', next.id, await client(next.accountId).message(next.id));
      } catch (err) {
        // Ohne Verbindung hat der Rest keinen Sinn; beim nächsten Laden der Liste geht es weiter.
        if (!net.isOnline() || isConnectionError(err)) prefetchQueue.length = 0;
      }
      await new Promise((done) => setTimeout(done, 150));
    }
    prefetching = false;
  })();
}

/**
 * Protokoll für die Testphase: jeder gescheiterte Aufruf mit Zeit und Meldung.
 * Kennwörter und Inhalte von Nachrichten stehen nie darin.
 */
function log(line: string): void {
  try {
    const target = file('freelook.log');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Das Protokoll soll nicht unbegrenzt wachsen; ab einem Megabyte beginnt es neu.
    if (fs.existsSync(target) && fs.statSync(target).size > 1_000_000) fs.renameSync(target, target + '.alt');
    fs.appendFileSync(target, `${new Date().toISOString()} ${line.replace(/\s+/g, ' ')}\n`, 'utf8');
  } catch {
    /* Ein Protokoll, das sich nicht schreiben lässt, darf die App nicht aufhalten. */
  }
}

function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown): void {
  const target = file(name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt keine halbe Datei.
  fs.writeFileSync(target + '.neu', JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(target + '.neu', target);
}

/** Konten aus der Zeit vor IMAP kennen nur die Adresse des JMAP-Servers; sie werden beim Lesen ergänzt. */
const loadAccounts = (): StoredAccount[] =>
  readJson<StoredAccount[]>('konten.json', []).map((a) => ({
    ...a,
    protocol: a.protocol || 'jmap',
    settings: a.settings || { protocol: 'jmap', username: a.username, jmapUrl: a.serverUrl },
  }));
const publicInfo = ({ secret: _secret, settings: _settings, dav: _dav, ...info }: StoredAccount): AccountInfo => info;

function createClient(settings: ServerSettings, password: string, email: string, name: string): MailClient {
  if (settings.protocol === 'imap') {
    if (!settings.imap) throw new Error(t('Für dieses Konto fehlt der Server für den Empfang.'));
    return new ImapClient(settings.imap, settings.smtp, settings.username, password, email, name);
  }
  return new JmapClient(settings.jmapUrl || '', settings.username, password, email, name);
}

/**
 * Probiert die ermittelten Zugänge der Reihe nach durch und liefert den ersten,
 * an dem die Anmeldung gelingt. JMAP hat Vorrang, weil es mehr kann.
 */
async function autoSetup(input: NewAccount): Promise<{ settings: ServerSettings; client: MailClient }> {
  const found = await discover(input.email);
  const candidates: ServerSettings[] = [];
  for (const username of found.usernames) {
    if (found.jmapUrl) candidates.push({ protocol: 'jmap', username, jmapUrl: found.jmapUrl });
  }
  for (const username of found.usernames) {
    if (found.imap) candidates.push({ protocol: 'imap', username, imap: found.imap, smtp: found.smtp || undefined });
  }
  if (!candidates.length) {
    throw new Error(t('Für {domain} ließ sich kein Mailserver ermitteln. Bitte die Servereinstellungen von Hand eintragen.', { domain: found.domain || input.email }));
  }
  let lastError: Error | null = null;
  for (const settings of candidates) {
    const candidate = createClient(settings, input.password, input.email, input.name);
    try {
      await candidate.connect();
      return { settings, client: candidate };
    } catch (err) {
      candidate.close();
      lastError = err as Error;
    }
  }
  throw new Error([lastError?.message, found.hint].filter(Boolean).join(' '));
}

function passwordOf(account: StoredAccount): string {
  const fromSession = sessionPasswords.get(account.id);
  if (fromSession) return fromSession;
  if (account.secret && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(account.secret, 'base64'));
  }
  throw new Error(t('Für das Konto {email} ist kein Kennwort gespeichert. Bitte das Konto neu hinzufügen.', { email: account.email }));
}

/** Lässt sich der Server melden, wenn sich im Posteingang etwas ändert, erfährt es die Oberfläche sofort. */
function watch(accountId: string, mailClient: MailClient): void {
  mailClient.watch?.(() => win?.webContents.send('freelook:changed', accountId));
}

function client(accountId: string): MailClient {
  const existing = clients.get(accountId);
  if (existing) return existing;
  const account = loadAccounts().find((a) => a.id === accountId);
  if (!account) throw new Error(t('Dieses Konto gibt es nicht mehr.'));
  const created = createClient(account.settings, passwordOf(account), account.email, account.name);
  clients.set(accountId, created);
  watch(accountId, created);
  return created;
}

// ---- Kalender und Kontakte auf dem Server (CalDAV, CardDAV) -----------------

const accountOf = (accountId: string): StoredAccount => {
  const account = loadAccounts().find((a) => a.id === accountId);
  if (!account) throw new Error(t('Dieses Konto gibt es nicht mehr.'));
  return account;
};

/** Kennwörter für Kalender und Kontakte, die sich nicht verschlüsselt ablegen lassen; sie gelten bis zum Beenden. */
const davSessionPasswords = new Map<string, string>();

function davPassword(account: StoredAccount): string {
  const fromSession = davSessionPasswords.get(account.id);
  if (fromSession) return fromSession;
  if (account.dav?.secret && safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(Buffer.from(account.dav.secret, 'base64'));
  return passwordOf(account);
}

function dav(accountId: string): { account: StoredAccount; settings: StoredDav; client: DavClient } {
  const account = accountOf(accountId);
  if (!account.dav) throw new Error(t('Das Konto {email} ist noch nicht mit einem Server für Kalender und Kontakte verbunden.', { email: account.email }));
  return { account, settings: account.dav, client: new DavClient(account.dav.username, davPassword(account)) };
}

const davInfo = (account: StoredAccount): DavInfo => ({
  accountId: account.id,
  url: account.dav!.url,
  contactsUrl: account.dav!.contactsUrl,
  username: account.dav!.username,
  mailPassword: !account.dav!.secret && !davSessionPasswords.has(account.id),
});

/** Die Kennung eines Kalenders oder Adressbuchs besteht aus dem Konto und seiner Adresse auf dem Server. */
const collectionId = (accountId: string, url: string) => `${accountId}\n${url}`;

/**
 * Die Adresse zu einer Kennung. Geprüft wird, dass sie auf dem Server des Kontos
 * liegt: Die Kennung kommt aus der Oberfläche zurück, und dorthin, wohin sie
 * zeigt, geht das Kennwort.
 */
function collectionUrl(accountId: string, settings: StoredDav, id: string | undefined): string {
  const [owner, url] = String(id || '').split('\n');
  const allowed = [settings.calendarHome, settings.contactsHome, settings.url, settings.contactsUrl].filter(Boolean).map((u) => new URL(u).origin);
  if (owner !== accountId || !url || !allowed.includes(checkUrl(url).origin)) throw new Error(t('Dieser Kalender oder dieses Adressbuch gehört nicht zu dem Konto.'));
  return url;
}

function itemUrl(accountId: string, settings: StoredDav, id: string | undefined, href: string | undefined): string {
  const folder = collectionUrl(accountId, settings, id);
  if (!href || checkUrl(href).origin !== new URL(folder).origin) throw new Error(t('Der Eintrag gehört nicht zu diesem Kalender oder Adressbuch.'));
  return href;
}

/** Was beim letzten Lesen in einem Kalender oder Adressbuch lag. Solange der Server keinen neuen Stand meldet, wird nicht neu geladen. */
const davMemo = new Map<string, { ctag: string; events: CalEvent[]; contacts: Contact[] }>();

async function davSnapshot(accountId: string): Promise<DavSnapshot> {
  const { settings, client: davClient } = dav(accountId);
  const snapshot: DavSnapshot = { collections: [], events: [], contacts: [], errors: [] };
  const window = defaultWindow();
  for (const kind of ['calendar', 'contacts'] as const) {
    const home = kind === 'calendar' ? settings.calendarHome : settings.contactsHome;
    if (!home) continue;
    const folders = await davClient.folders(home, kind === 'calendar' ? 'caldav' : 'carddav');
    for (const folder of folders) {
      const id = collectionId(accountId, folder.url);
      const collection: DavCollection = { id, accountId, kind, name: folder.name, color: folder.color, readOnly: folder.readOnly };
      snapshot.collections.push(collection);
      try {
        let memo = davMemo.get(id);
        if (!memo || !folder.ctag || memo.ctag !== folder.ctag) {
          memo = { ctag: folder.ctag, events: [], contacts: [] };
          if (kind === 'calendar') {
            for (const item of await davClient.events(folder.url, window.from, window.to)) {
              try {
                memo.events.push(...parseEvents(item.data, { calendarId: id, href: item.href, etag: item.etag }, window));
              } catch (err) {
                // Ein einzelner Termin, den FreeLook nicht versteht, darf den Rest des Kalenders nicht ausblenden.
                log(`Kalender ${folder.name}: Termin nicht lesbar (${(err as Error).message})`);
              }
            }
          } else {
            for (const item of await davClient.cards(folder.url)) {
              const contact = parseContact(item.data, { bookId: id, href: item.href, etag: item.etag });
              if (contact) memo.contacts.push(contact);
            }
          }
          davMemo.set(id, memo);
        }
        snapshot.events.push(...memo.events);
        snapshot.contacts.push(...memo.contacts);
      } catch (err) {
        snapshot.errors.push(`${folder.name}: ${(err as Error).message}`);
      }
    }
  }
  return snapshot;
}

/** Schreibt einen Termin in einen Kalender des Servers und liefert ihn, wie er danach dort steht. */
async function putEvent(accountId: string, calendarId: string, href: string | null, build: (existing?: string) => string): Promise<CalEvent> {
  const { settings, client: davClient } = dav(accountId);
  const folder = collectionUrl(accountId, settings, calendarId);
  let target: string;
  if (href) {
    target = itemUrl(accountId, settings, calendarId, href);
    const existing = await davClient.get(target);
    await davClient.put(target, build(existing.data), 'text/calendar; charset=utf-8', existing.etag || null);
  } else {
    const ics = build();
    target = new URL(encodeURIComponent(uidOf(ics) || randomUUID()) + '.ics', folder).href;
    await davClient.put(target, ics, 'text/calendar; charset=utf-8', null);
  }
  davMemo.delete(calendarId);
  // Noch einmal lesen: Mancher Server ergänzt oder ändert beim Speichern, und nur er kennt die neue Fassung.
  const stored = await davClient.get(target);
  const events = parseEvents(stored.data, { calendarId, href: target, etag: stored.etag });
  if (!events.length) throw new Error(t('Der Termin wurde gespeichert, liegt aber außerhalb des angezeigten Zeitraums.'));
  return events[0];
}

const me = (account: StoredAccount) => ({ name: account.name, email: account.email });

const when = (event: { start: string; end: string; allDay: boolean }): string => {
  const start = new Date(event.start);
  const end = new Date(event.end);
  const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (event.allDay) return day(start) === day(end) ? day(start) : `${day(start)} – ${day(end)}`;
  return day(start) === day(end) ? `${day(start)}, ${time(start)} – ${time(end)}` : `${day(start)}, ${time(start)} – ${day(end)}, ${time(end)}`;
};

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Der Text einer Mail zu einer Besprechung: für alle lesbar, deren Programm den Kalenderteil nicht auswertet. */
function meetingBody(lead: string, event: { title: string; start: string; end: string; allDay: boolean; location: string; notes?: string }): { text: string; html: string } {
  const lines = [lead, '', `${t('Betreff')}: ${event.title || t('(Kein Betreff)')}`, `${t('Wann')}: ${when(event)}`];
  if (event.location) lines.push(`${t('Ort')}: ${event.location}`);
  if (event.notes) lines.push('', event.notes);
  return { text: lines.join('\n'), html: lines.map((line) => (line ? `<p>${escapeText(line).replace(/\n/g, '<br>')}</p>` : '')).join('') };
}

const emptyDraft = { cc: [], bcc: [], attachments: [] };

// Alles, was die Oberfläche aufrufen darf. Die Namen entsprechen der
// Schnittstelle Backend in src/backend/types.ts.
const api: Record<string, (...args: any[]) => Promise<unknown>> = {
  async setLanguage(lang: 'de' | 'en') {
    setLang(lang);
  },

  discover: async (email: string) => discover(email),

  async accounts() {
    return loadAccounts().map(publicInfo);
  },

  async addAccount(input: NewAccount) {
    let settings: ServerSettings;
    let probe: MailClient;
    if (input.settings) {
      settings = input.settings.protocol === 'jmap'
        ? { protocol: 'jmap', username: input.settings.username, jmapUrl: normalizeUrl(input.settings.jmapUrl || '') }
        : input.settings;
      probe = createClient(settings, input.password, input.email, input.name);
      await probe.connect();
    } else {
      ({ settings, client: probe } = await autoSetup(input));
    }
    // Der Empfang steht. Klappt der Versand nicht, soll das jetzt auffallen und nicht bei der ersten Antwort.
    if (probe instanceof ImapClient) {
      if (!settings.smtp) {
        probe.close();
        throw new Error(t('Der Empfang klappt, aber für den Versand ließ sich kein Server ermitteln. Bitte den Postausgangsserver von Hand eintragen.'));
      }
      try {
        await probe.verifySmtp();
      } catch (err) {
        probe.close();
        throw new Error(t('Der Empfang klappt, der Versand aber nicht: {detail}', { detail: (err as Error).message }));
      }
    }
    const id = randomUUID();
    const canEncrypt = safeStorage.isEncryptionAvailable();
    const account: StoredAccount = {
      id,
      name: input.name,
      email: input.email,
      protocol: settings.protocol,
      serverUrl: settings.protocol === 'jmap' ? settings.jmapUrl || '' : settings.imap!.host,
      username: settings.username,
      settings,
      secret: canEncrypt ? safeStorage.encryptString(input.password).toString('base64') : null,
    };
    if (!canEncrypt) sessionPasswords.set(id, input.password);
    writeJson('konten.json', [...loadAccounts(), account]);
    clients.set(id, probe);
    watch(id, probe);
    return publicInfo(account);
  },

  async removeAccount(accountId: string) {
    writeJson('konten.json', loadAccounts().filter((a) => a.id !== accountId));
    clients.get(accountId)?.close();
    clients.delete(accountId);
    sessionPasswords.delete(accountId);
    davSessionPasswords.delete(accountId);
    for (const key of [...davMemo.keys()]) if (key.startsWith(accountId + '\n')) davMemo.delete(key);
    offlineSince.delete(accountId);
    cache.drop(accountId);
  },

  folders: async (accountId: string) => cached<Folder[]>(accountId, 'folders', '', () => client(accountId).folders()),

  async messages(accountId: string, folderId: string, options: ListOptions) {
    // Suchergebnisse werden nicht gemerkt; ohne Verbindung gibt es die Liste des Ordners, wie sie zuletzt aussah.
    if (options.search) return client(accountId).messages(folderId, options);
    const key = `${folderId}\n${options.unreadOnly ? 'u' : 'a'}\n${options.sort ? `${options.sort.by}${options.sort.ascending ? '+' : '-'}` : ''}`;
    let live = false;
    const result = await cached<ListResult>(accountId, 'list', key, async () => {
      const fresh = await client(accountId).messages(folderId, options);
      live = true;
      return fresh;
    });
    if (live) prefetch(accountId, result);
    // Aus dem Zwischenspeicher gibt es nur, was damals geladen war; mehr lässt sich nicht nachladen.
    return live ? result : { items: result.items, total: result.items.length };
  },

  message: async (accountId: string, id: string) => cached<MessageFull>(accountId, 'message', id, () => client(accountId).message(id)),
  setFlags: async (accountId: string, ids: string[], flags: { seen?: boolean; flagged?: boolean }) => client(accountId).setFlags(ids, flags),
  setCategories: async (accountId: string, ids: string[], add: string[], remove: string[]) => client(accountId).setCategories(ids, add, remove),
  move: async (accountId: string, ids: string[], folderId: string) => client(accountId).move(ids, folderId),
  remove: async (accountId: string, ids: string[], permanent: boolean) => client(accountId).remove(ids, permanent),
  markAllRead: async (accountId: string, folderId: string) => client(accountId).markAllRead(folderId),
  emptyFolder: async (accountId: string, folderId: string) => client(accountId).emptyFolder(folderId),
  send: async (accountId: string, draft: Draft) => client(accountId).send(draft),
  saveDraft: async (accountId: string, draft: Draft) => client(accountId).saveDraft(draft),
  createFolder: async (accountId: string, name: string, parentId: string | null) => client(accountId).createFolder(name, parentId),
  renameFolder: async (accountId: string, folderId: string, name: string) => client(accountId).renameFolder(folderId, name),
  deleteFolder: async (accountId: string, folderId: string) => client(accountId).deleteFolder(folderId),

  async blobDataUrl(accountId: string, blobId: string, type: string) {
    // Eingebettete Bilder gehören zum Inhalt einer Nachricht und sollen ohne Verbindung ebenfalls erscheinen.
    return cached<string>(accountId, 'blob', blobId, async () => {
      const data = await client(accountId).download(blobId, 'inhalt', type);
      return `data:${type || 'application/octet-stream'};base64,${data.toString('base64')}`;
    });
  },

  async saveAttachment(accountId: string, attachment: Attachment) {
    if (!win) return;
    const safeName = path.basename(attachment.name || 'anhang').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const choice = await dialog.showSaveDialog(win, {
      title: t('Anlage speichern'),
      defaultPath: path.join(app.getPath('downloads'), safeName),
    });
    if (choice.canceled || !choice.filePath) return;
    const data = await client(accountId).download(attachment.blobId, safeName, attachment.type);
    fs.writeFileSync(choice.filePath, data);
  },

  /**
   * Zeigt eine PDF-Anlage in einem eigenen Fenster. Die Datei wird dafür in
   * den Ordner für Zwischenablagen geschrieben und beim Schließen gelöscht.
   * Angezeigt wird sie vom eingebauten PDF-Betrachter; ausgeführt wird nichts.
   */
  async previewPdf(accountId: string, attachment: Attachment) {
    const data = await client(accountId).download(attachment.blobId, attachment.name, attachment.type);
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(t('Diese Anlage ist keine PDF-Datei und lässt sich nicht anzeigen.'));
    const folder = path.join(app.getPath('temp'), 'FreeLook-Vorschau');
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, `${randomUUID()}.pdf`);
    fs.writeFileSync(target, data);
    const viewer = new BrowserWindow({
      width: 1000,
      height: 800,
      parent: win || undefined,
      title: path.basename(attachment.name || 'PDF').replace(/[\x00-\x1f]/g, ''),
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true },
    });
    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    viewer.webContents.on('will-navigate', (event) => event.preventDefault());
    viewer.on('closed', () => fs.rm(target, { force: true }, () => undefined));
    await viewer.loadFile(target);
  },

  /**
   * Zeigt die Seitenansicht eines fertigen HTML-Dokuments. Der Druckdialog von
   * Windows bietet für Programme wie dieses keine Vorschau; deshalb erzeugt
   * FreeLook die Seiten selbst als PDF und zeigt sie in einem eigenen Fenster.
   * Gedruckt wird von dort aus, und die Seiten lassen sich als PDF speichern.
   */
  async printHtml(title: string, html: string) {
    const folder = path.join(app.getPath('temp'), 'FreeLook-Druck');
    fs.mkdirSync(folder, { recursive: true });
    const base = path.join(folder, randomUUID());
    fs.writeFileSync(base + '.html', html, 'utf8');
    // Das Dokument wird ohne Skripte in einem unsichtbaren Fenster geladen; von ihm stammen die Seiten und der Ausdruck.
    const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const cleanUp = () => {
      if (!page.isDestroyed()) page.destroy();
      for (const ending of ['.html', '.pdf']) fs.rm(base + ending, { force: true }, () => undefined);
    };
    try {
      await page.loadFile(base + '.html');
      fs.writeFileSync(base + '.pdf', await page.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }));
    } catch (err) {
      cleanUp();
      throw err;
    }
    const name = String(title).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'FreeLook';
    const viewer = new BrowserWindow({
      width: 980,
      height: 860,
      parent: win || undefined,
      title: t('Seitenansicht – {title}', { title: name }),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true },
    });
    // Die Menüleiste des Fensters dient als Werkzeugleiste: drei Befehle, jeder ein Klick.
    viewer.setMenu(Menu.buildFromTemplate([
      { label: t('Drucken …'), accelerator: 'CmdOrCtrl+P', click: () => { if (!page.isDestroyed()) page.webContents.print({ printBackground: true }); } },
      {
        label: t('Als PDF speichern …'),
        accelerator: 'CmdOrCtrl+S',
        click: async () => {
          const choice = await dialog.showSaveDialog(viewer, {
            title: t('Als PDF speichern'),
            defaultPath: path.join(app.getPath('documents'), name + '.pdf'),
            filters: [{ name: 'PDF', extensions: ['pdf'] }],
          });
          if (!choice.canceled && choice.filePath) fs.copyFileSync(base + '.pdf', choice.filePath);
        },
      },
      { label: t('Schließen'), accelerator: 'Esc', click: () => viewer.close() },
    ]));
    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    viewer.webContents.on('will-navigate', (event) => event.preventDefault());
    viewer.on('closed', cleanUp);
    await viewer.loadFile(base + '.pdf');
  },

  async saveAllAttachments(accountId: string, attachments: Attachment[]) {
    if (!win || !attachments.length) return 0;
    const choice = await dialog.showOpenDialog(win, {
      title: t('Alle Anlagen speichern'),
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    const folder = choice.filePaths[0];
    if (choice.canceled || !folder) return 0;
    let saved = 0;
    for (const attachment of attachments) {
      const safeName = path.basename(attachment.name || 'anhang').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      const { name, ext } = path.parse(safeName);
      // Vorhandene Dateien werden nicht überschrieben; die neue bekommt eine Nummer.
      let target = path.join(folder, safeName);
      for (let n = 2; fs.existsSync(target); n++) target = path.join(folder, `${name} (${n})${ext}`);
      fs.writeFileSync(target, await client(accountId).download(attachment.blobId, safeName, attachment.type));
      saved++;
    }
    return saved;
  },

  uploadAttachment: async (accountId: string, name: string, type: string, data: ArrayBuffer) => client(accountId).upload(name, type, data),

  /**
   * Lässt den Nutzer eine Exportdatei wählen und liest, welche Ordner darin
   * liegen. Die Datei bleibt geöffnet, bis der Import-Dialog sie schließt.
   */
  async openImportFiles(mode: 'files' | 'folder') {
    if (!win) return null;
    const choice = await dialog.showOpenDialog(win, mode === 'folder'
      ? { title: t('Ordner mit .eml-Dateien wählen'), properties: ['openDirectory'] }
      : {
        title: t('Exportdatei wählen'),
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: t('Exportdateien (Outlook, mbox, EML)'), extensions: ['pst', 'ost', 'mbox', 'mbx', 'eml'] },
          { name: t('Alle Dateien'), extensions: ['*'] },
        ],
      });
    if (choice.canceled || !choice.filePaths.length) return null;
    const source = mode === 'folder' ? openDirectory(choice.filePaths[0]) : openFiles(choice.filePaths);
    const token = randomUUID();
    importSources.set(token, source);
    return { token, name: source.label, folders: await source.folders() };
  },

  async closeImportSource(token: string) {
    importSources.get(token)?.close();
    importSources.delete(token);
  },

  /** Übernimmt Ordner aus einer geöffneten Exportdatei in ein Konto. Den Fortschritt erfährt die Oberfläche laufend über eine Meldung. */
  async startImport(request: ImportRequest) {
    if (importRunning) throw new Error(t('Es läuft bereits ein Import.'));
    const source = importSources.get(request.sourceToken);
    if (!source) throw new Error(t('Die Exportdatei ist nicht mehr geöffnet. Bitte noch einmal wählen.'));
    importRunning = true;
    importCancelled = false;
    try {
      const summary = await runImport(
        source,
        client(request.targetAccountId),
        request,
        (progress) => win?.webContents.send('freelook:import', progress),
        () => importCancelled,
      );
      log(`Import: ${summary.copied} kopiert, ${summary.skipped} übersprungen, ${summary.failed} gescheitert${summary.cancelled ? ', abgebrochen' : ''}`);
      for (const line of summary.errors) log(`Import: ${line}`);
      return summary;
    } finally {
      importRunning = false;
    }
  },

  async cancelImport() {
    importCancelled = true;
  },

  /**
   * Schreibt alle Konten samt Kennwörtern und die lokalen Daten in eine Datei,
   * verschlüsselt mit dem Kennwort, das der Nutzer dafür vergibt. Liefert den
   * Namen der Datei oder null, wenn er abbricht.
   */
  async exportAccounts(password: string) {
    if (!win) return null;
    const accounts = loadAccounts();
    if (!accounts.length) throw new Error(t('Es gibt noch kein Konto, das sich exportieren ließe.'));
    const exported: ExportedAccount[] = accounts.map(({ secret: _secret, dav: davSettings, ...rest }) => {
      let plain: string | null = null;
      try {
        plain = passwordOf({ ...rest, secret: _secret });
      } catch {
        /* Ohne gespeichertes Kennwort wandert das Konto ohne Kennwort in die Datei. */
      }
      // Auch das eigene Kennwort für Kalender und Kontakte ist an diesen Rechner gebunden und geht im Klartext in die verschlüsselte Datei.
      let davExport: Record<string, unknown> | undefined;
      if (davSettings) {
        const { secret: davSecret, ...davRest } = davSettings;
        let davPlain: string | null = null;
        try {
          if (davSecret || davSessionPasswords.has(rest.id)) davPlain = davPassword({ ...rest, secret: _secret, dav: davSettings });
        } catch {
          /* Dann gilt auf dem anderen Rechner das Kennwort des Mailkontos. */
        }
        davExport = { ...davRest, password: davPlain };
      }
      return { ...rest, password: plain, ...(davExport ? { dav: davExport } : {}) };
    });
    const bundle: Bundle = {
      created: new Date().toISOString(),
      app: app.getVersion(),
      accounts: exported,
      data: exportableData(readJson<Record<string, unknown>>('daten.json', {})),
    };
    // Erst verschlüsseln: Ein zu kurzes Kennwort soll auffallen, bevor nach dem Speicherort gefragt wird.
    const sealed = seal(bundle, password);
    const choice = await dialog.showSaveDialog(win, {
      title: t('Konten exportieren'),
      defaultPath: path.join(app.getPath('documents'), `FreeLook-Konten-${new Date().toISOString().slice(0, 10)}.freelook`),
      filters: [{ name: t('FreeLook-Konten'), extensions: ['freelook'] }],
    });
    if (choice.canceled || !choice.filePath) return null;
    fs.writeFileSync(choice.filePath, sealed, 'utf8');
    log(`Konten exportiert: ${accounts.length}`);
    return path.basename(choice.filePath);
  },

  /** Lässt den Nutzer eine Exportdatei mit Konten wählen. Gelesen wird sie erst mit dem Kennwort. */
  async openAccountsFile() {
    if (!win) return null;
    const choice = await dialog.showOpenDialog(win, {
      title: t('Exportdatei mit Konten wählen'),
      properties: ['openFile'],
      filters: [{ name: t('FreeLook-Konten'), extensions: ['freelook'] }, { name: t('Alle Dateien'), extensions: ['*'] }],
    });
    if (choice.canceled || !choice.filePaths.length) return null;
    const token = randomUUID();
    transferFiles.set(token, choice.filePaths[0]);
    return { token, name: path.basename(choice.filePaths[0]) };
  },

  /** Legt an, was in der Exportdatei steht: Konten mit Kennwörtern, dazu Einstellungen, Signaturen, Regeln und die lokalen Daten. */
  async importAccounts(token: string, password: string): Promise<TransferSummary> {
    const source = transferFiles.get(token);
    if (!source) throw new Error(t('Die Exportdatei ist nicht mehr gewählt. Bitte noch einmal wählen.'));
    if (fs.statSync(source).size > 200 * 1024 * 1024) throw new Error(t('Das ist keine Exportdatei von FreeLook.'));
    const bundle = unseal<Bundle>(fs.readFileSync(source, 'utf8'), password);
    if (!bundle || !Array.isArray(bundle.accounts)) throw new Error(t('Das ist keine Exportdatei von FreeLook.'));
    const existing = loadAccounts();
    const plan = mergeBundle(existing, readJson<Record<string, unknown>>('daten.json', {}), bundle);
    const canEncrypt = safeStorage.isEncryptionAvailable();
    let withoutPassword = 0;
    const added: StoredAccount[] = plan.add.map(({ password: plain, dav: davImported, ...rest }) => {
      if (!plain) withoutPassword++;
      else if (!canEncrypt) sessionPasswords.set(rest.id, plain);
      let davStored: StoredDav | undefined;
      if (davImported && typeof davImported === 'object') {
        const { password: davPlain, ...davRest } = davImported as Omit<StoredDav, 'secret'> & { password: string | null };
        if (davPlain && !canEncrypt) davSessionPasswords.set(rest.id, davPlain);
        davStored = { ...davRest, secret: davPlain && canEncrypt ? safeStorage.encryptString(davPlain).toString('base64') : null };
      }
      return {
        ...(rest as unknown as AccountInfo & { settings: ServerSettings }),
        secret: plain && canEncrypt ? safeStorage.encryptString(plain).toString('base64') : null,
        ...(davStored ? { dav: davStored } : {}),
      };
    });
    writeJson('konten.json', [...existing, ...added]);
    writeJson('daten.json', plan.data);
    transferFiles.delete(token);
    log(`Konten importiert: ${added.length} angelegt, ${plan.skipped.length} schon vorhanden`);
    return { added: added.map((a) => a.email), skipped: plan.skipped, dataReplaced: plan.dataReplaced, withoutPassword };
  },

  async davSuggest(accountId: string) {
    const account = accountOf(accountId);
    return { ...(await suggestDav(account.email)), username: account.username || account.email };
  },

  /** Prüft die Anmeldung, sucht Kalender und Adressbücher und merkt sich die Verbindung beim Konto. */
  async davConnect(accountId: string, input: DavSettings): Promise<DavInfo> {
    const account = accountOf(accountId);
    const url = normalizeDavUrl(input.url);
    const contactsUrl = normalizeDavUrl(input.contactsUrl || '');
    if (!url && !contactsUrl) throw new Error(t('Bitte die Adresse des Servers für Kalender und Kontakte eintragen.'));
    // Vorab prüfen, damit eine unverschlüsselte Adresse eine klare Meldung gibt und nicht als „nichts gefunden“ endet.
    if (url) checkUrl(url);
    if (contactsUrl) checkUrl(contactsUrl);
    const username = input.username.trim() || account.username;
    const password = input.password || passwordOf(account);
    const probe = new DavClient(username, password);
    let calendarHome = '';
    let contactsHome = '';
    let calendarError: Error | null = null;
    if (url) {
      try {
        calendarHome = await probe.home(url, 'caldav');
      } catch (err) {
        calendarError = err as Error;
      }
    }
    try {
      contactsHome = await probe.home(contactsUrl || url, 'carddav');
    } catch (err) {
      // Ein Server nur für Kalender oder nur für Kontakte ist in Ordnung; scheitert beides, stimmt etwas nicht.
      if (!calendarHome) throw calendarError || err;
    }
    const canEncrypt = safeStorage.isEncryptionAvailable();
    const stored: StoredDav = {
      url,
      contactsUrl,
      username,
      secret: input.password && canEncrypt ? safeStorage.encryptString(input.password).toString('base64') : null,
      calendarHome,
      contactsHome,
    };
    if (input.password && !canEncrypt) davSessionPasswords.set(accountId, input.password);
    else davSessionPasswords.delete(accountId);
    writeJson('konten.json', loadAccounts().map((a) => (a.id === accountId ? { ...a, dav: stored } : a)));
    log(`Kalender und Kontakte verbunden: ${account.email} (Kalender ${calendarHome ? 'ja' : 'nein'}, Kontakte ${contactsHome ? 'ja' : 'nein'})`);
    return davInfo({ ...account, dav: stored });
  },

  async davDisconnect(accountId: string) {
    writeJson('konten.json', loadAccounts().map(({ dav: _dav, ...rest }) => (rest.id === accountId ? rest : { ...rest, ...(_dav ? { dav: _dav } : {}) })));
    davSessionPasswords.delete(accountId);
    for (const key of [...davMemo.keys()]) if (key.startsWith(accountId + '\n')) davMemo.delete(key);
  },

  async davAccounts() {
    return loadAccounts().filter((a) => a.dav).map(davInfo);
  },

  davSync: async (accountId: string) => davSnapshot(accountId),

  /**
   * Abonniert einen Kalender über seine Adresse im iCal-Format. Die Datei wird
   * gleich geholt: So zeigt sich eine falsche Adresse sofort, und ihr Name
   * dient als Vorschlag.
   */
  async subscribeCalendar(input: { url: string; name: string; category: string }): Promise<DavSnapshot> {
    const url = normalizeFeedUrl(input.url);
    if (!url) throw new Error(t('Bitte die Adresse des Kalenders eintragen.'));
    const list = subscriptions();
    if (list.some((s) => s.url === url)) throw new Error(t('Dieser Kalender ist schon abonniert.'));
    const ics = await fetchFeed(url);
    let fallback = '';
    try {
      fallback = new URL(url).hostname;
    } catch { /* checkUrl hat die Adresse schon geprüft */ }
    const subscription: Subscription = { id: randomUUID(), url, name: input.name.trim() || feedName(ics) || fallback, category: input.category || 'green' };
    api.storeSet('calSubscriptions', [...list, subscription]);
    feedMemo.set(subscription.id, { at: Date.now(), events: feedEvents(ics, subscription, defaultWindow()) });
    return subscriptionSnapshot(false);
  },

  async unsubscribeCalendar(collectionId: string): Promise<void> {
    const id = collectionId.split('\n')[1];
    api.storeSet('calSubscriptions', subscriptions().filter((s) => s.id !== id));
    feedMemo.delete(id);
  },

  /** Die Termine aller abonnierten Kalender; mit force werden sie auf jeden Fall neu geholt. */
  syncSubscriptions: async (force: boolean) => subscriptionSnapshot(force),

  async davSaveEvent(accountId: string, event: CalEvent) {
    if (event.recurring) throw new Error(t('Serientermine lassen sich in FreeLook noch nicht ändern.'));
    const account = accountOf(accountId);
    const withOrganizer: CalEvent = event.attendees?.length ? { ...event, organizer: event.organizer || me(account) } : event;
    return putEvent(accountId, event.calendarId || '', event.href || null, (existing) => buildEvent(withOrganizer, existing));
  },

  async davDeleteEvent(accountId: string, event: CalEvent) {
    const { settings, client: davClient } = dav(accountId);
    // Ohne Prüfung der Fassung: Löschen soll auch gelingen, wenn der Termin inzwischen anderswo geändert wurde.
    await davClient.remove(itemUrl(accountId, settings, event.calendarId, event.href), null);
    davMemo.delete(event.calendarId || '');
  },

  async davSaveContact(accountId: string, contact: Contact) {
    const { settings, client: davClient } = dav(accountId);
    const bookId = contact.bookId || '';
    const folder = collectionUrl(accountId, settings, bookId);
    let target: string;
    if (contact.href) {
      target = itemUrl(accountId, settings, bookId, contact.href);
      const existing = await davClient.get(target);
      await davClient.put(target, buildContact(contact, existing.data), 'text/vcard; charset=utf-8', existing.etag || null);
    } else {
      target = new URL(`${randomUUID()}.vcf`, folder).href;
      await davClient.put(target, buildContact(contact), 'text/vcard; charset=utf-8', null);
    }
    davMemo.delete(bookId);
    const stored = await davClient.get(target);
    const saved = parseContact(stored.data, { bookId, href: target, etag: stored.etag });
    if (!saved) throw new Error(t('Der Server hat den Kontakt in einer Form zurückgegeben, die FreeLook nicht lesen kann.'));
    return saved;
  },

  async davDeleteContact(accountId: string, contact: Contact) {
    const { settings, client: davClient } = dav(accountId);
    await davClient.remove(itemUrl(accountId, settings, contact.bookId, contact.href), null);
    davMemo.delete(contact.bookId || '');
  },

  async readInvite(accountId: string, blobId: string) {
    const data = await client(accountId).download(blobId, 'invite.ics', 'text/calendar');
    return data.length > 2_000_000 ? null : parseInvite(data.toString('utf8'));
  },

  /**
   * Beantwortet eine Besprechungsanfrage. Erst geht die Antwort an den
   * Einladenden, dann kommt der Termin in den Kalender (oder verschwindet bei
   * einer Absage daraus). Scheitert der zweite Schritt, weiß der Einladende
   * trotzdem Bescheid.
   */
  async answerInvite(accountId: string, blobId: string, answer: InviteAnswer, calendarId: string | null): Promise<CalEvent | null> {
    const account = accountOf(accountId);
    const ics = (await client(accountId).download(blobId, 'invite.ics', 'text/calendar')).toString('utf8');
    const invite = parseInvite(ics);
    if (!invite || invite.method !== 'REQUEST') throw new Error(t('Diese Nachricht enthält keine Besprechungsanfrage, die sich beantworten ließe.'));
    if (!invite.organizer) throw new Error(t('In der Besprechungsanfrage steht nicht, wer einlädt; eine Antwort lässt sich deshalb nicht zustellen.'));
    const lead = answer === 'accepted' ? t('{name} hat zugesagt.', { name: account.name || account.email })
      : answer === 'tentative' ? t('{name} hat mit Vorbehalt zugesagt.', { name: account.name || account.email })
        : t('{name} hat abgesagt.', { name: account.name || account.email });
    const prefix = answer === 'accepted' ? t('Zugesagt') : answer === 'tentative' ? t('Mit Vorbehalt') : t('Abgesagt');
    await client(accountId).send({
      ...emptyDraft,
      to: [invite.organizer],
      subject: `${prefix}: ${invite.title}`,
      ...meetingBody(lead, invite),
      calendar: { method: 'REPLY', ics: buildReply(ics, me(account), answer) },
    });
    const uid = invite.uid || uidOf(ics);
    if (calendarId) {
      const { settings, client: davClient } = dav(accountId);
      const target = new URL(encodeURIComponent(uid) + '.ics', collectionUrl(accountId, settings, calendarId)).href;
      const existing = await davClient.get(target).catch(() => null);
      davMemo.delete(calendarId);
      if (answer === 'declined') {
        if (existing) await davClient.remove(target, null);
        return null;
      }
      await davClient.put(target, inviteForCalendar(ics, account.email, answer), 'text/calendar; charset=utf-8', existing ? existing.etag || null : null).catch(async (err) => {
        // Liegt der Termin schon da und der Server nennt keine Fassung, wird er ersetzt.
        if (!existing) throw err;
        await davClient.remove(target, null);
        await davClient.put(target, inviteForCalendar(ics, account.email, answer), 'text/calendar; charset=utf-8', null);
      });
      const stored = await davClient.get(target);
      return parseEvents(stored.data, { calendarId, href: target, etag: stored.etag })[0] || null;
    }
    if (answer === 'declined') return null;
    const attendees: Attendee[] = invite.attendees.map((a) => (a.email.toLowerCase() === account.email.toLowerCase() ? { ...a, status: answer } : a));
    return {
      id: `einladung:${uid}`, uid, title: invite.title, start: invite.start, end: invite.end, allDay: invite.allDay,
      location: invite.location, notes: invite.notes, category: 'blue', organizer: invite.organizer, attendees,
    };
  },

  async applyInviteReply(accountId: string, blobId: string, event: CalEvent): Promise<Attendee[] | null> {
    const ics = (await client(accountId).download(blobId, 'invite.ics', 'text/calendar')).toString('utf8');
    const reply = parseInvite(ics);
    const answered = reply?.attendees[0];
    if (!reply || reply.method !== 'REPLY' || !answered) return null;
    if (event.calendarId && event.href) {
      const { settings, client: davClient } = dav(accountId);
      const target = itemUrl(accountId, settings, event.calendarId, event.href);
      const existing = await davClient.get(target);
      const changed = applyReply(existing.data, ics);
      if (!changed) return null;
      await davClient.put(target, changed, 'text/calendar; charset=utf-8', existing.etag || null);
      davMemo.delete(event.calendarId);
      return parseInvite(changed)?.attendees || null;
    }
    if (!event.attendees?.some((a) => a.email.toLowerCase() === answered.email.toLowerCase())) return null;
    return event.attendees.map((a) => (a.email.toLowerCase() === answered.email.toLowerCase() ? { ...a, status: answered.status } : a));
  },

  /** Schickt den Teilnehmern die Einladung oder die Absage per Mail, mit dem Termin als Kalenderteil. */
  async sendMeeting(accountId: string, event: CalEvent, method: 'REQUEST' | 'CANCEL') {
    const account = accountOf(accountId);
    const to = (event.attendees || []).filter((a) => a.email.toLowerCase() !== account.email.toLowerCase()).map(({ name, email }) => ({ name, email }));
    if (!to.length) return;
    const complete: CalEvent = { ...event, organizer: event.organizer || me(account) };
    let ics = buildEvent(complete);
    if (event.calendarId && event.href && method === 'REQUEST') {
      // Was auf dem Server liegt, ist die gültige Fassung, samt Kennung und Zähler der Änderungen.
      const { settings, client: davClient } = dav(accountId);
      ics = (await davClient.get(itemUrl(accountId, settings, event.calendarId, event.href))).data;
    }
    const lead = method === 'REQUEST'
      ? t('{name} lädt Sie zu einer Besprechung ein.', { name: account.name || account.email })
      : t('{name} hat die Besprechung abgesagt.', { name: account.name || account.email });
    await client(accountId).send({
      ...emptyDraft,
      to,
      subject: `${method === 'REQUEST' ? t('Einladung') : t('Abgesagt')}: ${event.title || t('(Kein Betreff)')}`,
      ...meetingBody(lead, event),
      calendar: { method, ics: forMail(ics, method) },
    });
  },

  version: async () => app.getVersion(),

  checkUpdate: async () => checkUpdate(app.getVersion()),

  async installUpdate(info: UpdateInfo) {
    await downloadAndRun(info, path.join(app.getPath('temp'), 'FreeLook-Update'));
    log(`Update auf ${info.version} gestartet`);
    // Der Installer ersetzt die Programmdateien; dafür muss FreeLook beendet sein.
    setTimeout(() => app.quit(), 500);
  },

  async openUpdatePage(info: UpdateInfo) {
    // Nur Seiten dieses Projekts, gleich was die Oberfläche übergibt.
    if (info.page.startsWith(`https://github.com/${REPOSITORY}/releases/`)) await shell.openExternal(info.page);
  },

  /** Zeigt die Protokolldatei im Dateimanager, damit sie sich für eine Fehlermeldung mitschicken lässt. */
  async openLog() {
    const target = file('freelook.log');
    if (!fs.existsSync(target)) log('Protokoll angelegt');
    shell.showItemInFolder(target);
  },

  async storeGet(key: string) {
    return readJson<Record<string, unknown>>('daten.json', {})[key] ?? null;
  },

  async storeSet(key: string, value: unknown) {
    writeJson('daten.json', { ...readJson<Record<string, unknown>>('daten.json', {}), [key]: value });
  },
};

const subscriptions = (): Subscription[] => {
  const stored = readJson<Record<string, unknown>>('daten.json', {}).calSubscriptions;
  return Array.isArray(stored) ? (stored as Subscription[]) : [];
};

/** Was zuletzt geholt wurde. Ohne Anlass wird ein Kalender höchstens alle 15 Minuten neu geholt. */
const feedMemo = new Map<string, { at: number; events: CalEvent[] }>();
const FEED_INTERVAL = 15 * 60_000;

async function subscriptionSnapshot(force: boolean): Promise<DavSnapshot> {
  const snapshot: DavSnapshot = { collections: [], events: [], contacts: [], errors: [] };
  const window = defaultWindow();
  await Promise.all(subscriptions().map(async (subscription) => {
    snapshot.collections.push({ id: `${SUBSCRIPTION}\n${subscription.id}`, accountId: SUBSCRIPTION, kind: 'calendar', name: subscription.name, category: subscription.category, readOnly: true });
    const memo = feedMemo.get(subscription.id);
    if (memo && !force && Date.now() - memo.at < FEED_INTERVAL) return void snapshot.events.push(...memo.events);
    try {
      const events = feedEvents(await fetchFeed(subscription.url), subscription, window);
      feedMemo.set(subscription.id, { at: Date.now(), events });
      snapshot.events.push(...events);
    } catch (err) {
      // Die Adresse selbst kommt nicht ins Protokoll: Bei privaten Kalendern ist sie das Geheimnis.
      log(`Abonnierter Kalender „${subscription.name}“: ${(err as Error).message}`);
      snapshot.errors.push(`${subscription.name}: ${(err as Error).message}`);
      // Lieber der letzte bekannte Stand als gar keiner. Gibt es seit dem Start noch keinen, lässt die Oberfläche stehen, was sie zuletzt gezeigt hat.
      if (memo) snapshot.events.push(...memo.events);
      else snapshot.kept = [...(snapshot.kept || []), `${SUBSCRIPTION}\n${subscription.id}`];
    }
  }));
  // Die Reihenfolge soll nicht davon abhängen, welcher Server zuerst antwortet.
  const order = subscriptions().map((s) => `${SUBSCRIPTION}\n${s.id}`);
  snapshot.collections.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return snapshot;
}

function openExternal(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  else if (/^mailto:/i.test(url)) win?.webContents.send('freelook:mailto', url);
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'FreeLook',
    backgroundColor: '#f5f5f5',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f6cbd', symbolColor: '#ffffff', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Nachrichten können Verweise enthalten. Keiner davon darf das Fenster
  // selbst oder den Rahmen des Lesebereichs auf eine fremde Seite führen.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !event.url.startsWith('about:')) {
      event.preventDefault();
      openExternal(event.url);
    }
  });

  // Rechtsklick in einem Eingabefeld: Vorschläge der Rechtschreibprüfung und die üblichen Befehle.
  // Die eigenen Kontextmenüs der Oberfläche (Nachrichten, Ordner) sind davon nicht berührt.
  win.webContents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        items.push({ label: suggestion, click: () => win?.webContents.replaceMisspelling(suggestion) });
      }
      if (!params.dictionarySuggestions.length) items.push({ label: t('Keine Vorschläge'), enabled: false });
      items.push({ label: t('Zum Wörterbuch hinzufügen'), click: () => win?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: 'separator' });
    }
    if (params.isEditable) {
      items.push(
        { label: t('Ausschneiden'), role: 'cut', enabled: params.editFlags.canCut },
        { label: t('Kopieren'), role: 'copy', enabled: params.editFlags.canCopy },
        { label: t('Einfügen'), role: 'paste', enabled: params.editFlags.canPaste },
        { label: t('Alles markieren'), role: 'selectAll' },
      );
    } else if (params.selectionText.trim()) {
      items.push({ label: t('Kopieren'), role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win || undefined });
  });
  try {
    // Geprüft wird in beiden Sprachen der Oberfläche; fehlt eine auf dem System, bleibt die andere.
    win.webContents.session.setSpellCheckerLanguages(['de-DE', 'en-US']);
  } catch {
    /* Die Rechtschreibprüfung ist Beiwerk. */
  }

  // F12 öffnet die Entwicklerwerkzeuge, auch im installierten Programm: In der Testphase hilft das bei der Fehlersuche.
  win.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools();
  });

  const devUrl = process.env.FREELOOK_DEV_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.handle('freelook:call', async (event, method: string, args: unknown[]) => {
  if (event.sender !== win?.webContents) throw new Error(t('Unbekannter Absender.'));
  if (!Object.prototype.hasOwnProperty.call(api, method)) throw new Error(`Unbekannter Aufruf: ${method}`);
  try {
    return await api[method](...(Array.isArray(args) ? args : []));
  } catch (err) {
    log(`${method}: ${(err as Error)?.message || err}`);
    throw err;
  }
});

// Der Lesebereich zeigt jede Nachricht in einem abgeschotteten Rahmen (sandbox,
// keine Skripte, eigener Ursprung). Chromium lagert solche Rahmen zusätzlich in
// einen eigenen Prozess aus. Auf manchen Grafikchips (gesehen mit AMD Radeon
// 780M) wird dieser Prozess nie gezeichnet: Der Text ist geladen, die Fläche
// bleibt weiß, mal gelegentlich, mal immer. Der Rahmen bleibt deshalb im
// Prozess der Oberfläche; Sandbox, eigener Ursprung und Inhaltsrichtlinie
// gelten unverändert.
app.commandLine.appendSwitch('disable-features', 'IsolateSandboxedIframes');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  // Ohne diese Kennung zeigt Windows keine Benachrichtigungen an.
  app.setAppUserModelId('org.freelook.app');
  void app.whenReady().then(() => {
    log(`FreeLook ${app.getVersion()} gestartet (${process.platform}, Electron ${process.versions.electron})`);
    Menu.setApplicationMenu(null);
    cache.prune();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
