// Beispieldaten im Arbeitsspeicher. Sie dienen dazu, die Oberfläche ohne
// Server anzusehen – im Browser während der Entwicklung und in der App,
// solange noch kein Konto eingerichtet ist. Nichts davon wird gespeichert.

import type {
  AccountInfo, Attachment, Backend, Draft, Folder, ListOptions, MessageFull, NewAccount,
} from './types';
import { t } from '../i18n';
import { compareMessages, matchesSearch, parseSearch } from '../search';

export const DEMO_ACCOUNT: AccountInfo = {
  id: 'demo',
  name: 'Alex Beispiel',
  email: 'alex@beispiel.example',
  protocol: 'jmap',
  serverUrl: t('Beispieldaten'),
  username: 'alex',
  demo: true,
};

const folders: Folder[] = [
  { id: 'inbox', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0, sortOrder: 1 },
  { id: 'drafts', name: 'Drafts', parentId: null, role: 'drafts', unread: 0, total: 0, sortOrder: 2 },
  { id: 'sent', name: 'Sent', parentId: null, role: 'sent', unread: 0, total: 0, sortOrder: 3 },
  { id: 'trash', name: 'Trash', parentId: null, role: 'trash', unread: 0, total: 0, sortOrder: 4 },
  { id: 'junk', name: 'Junk', parentId: null, role: 'junk', unread: 0, total: 0, sortOrder: 5 },
  { id: 'archive', name: 'Archive', parentId: null, role: 'archive', unread: 0, total: 0, sortOrder: 6 },
  { id: 'projekte', name: t('Projekte'), parentId: null, role: null, unread: 0, total: 0, sortOrder: 10 },
  { id: 'umbau', name: t('Umbau Werkstatt'), parentId: 'projekte', role: null, unread: 0, total: 0, sortOrder: 11 },
  { id: 'rechnungen', name: t('Rechnungen'), parentId: null, role: null, unread: 0, total: 0, sortOrder: 12 },
];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
let counter = 100;
const nextId = () => 'm' + ++counter;

function mail(partial: Omit<Partial<MessageFull>, 'from'> & { subject: string; html: string; from: [string, string] | MessageFull['from'] }, folder: string, hours: number): MessageFull {
  const from = Array.isArray(partial.from) && typeof partial.from[0] === 'string'
    ? [{ name: partial.from[0] as string, email: partial.from[1] as string }]
    : (partial.from as MessageFull['from']);
  const text = partial.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const id = nextId();
  return {
    threadId: id,
    to: [{ name: DEMO_ACCOUNT.name, email: DEMO_ACCOUNT.email }],
    cc: [], bcc: [], replyTo: [],
    seen: true, flagged: false, answered: false, forwarded: false, draft: false,
    hasAttachment: !!partial.attachments?.length,
    size: text.length * 3 + 2000,
    importance: 'normal',
    categories: [],
    attachments: [],
    messageId: [`${id}@beispiel.example`],
    references: [],
    text,
    preview: text.slice(0, 200),
    ...partial,
    from,
    id,
    folderIds: [folder],
    receivedAt: hoursAgo(hours),
  };
}

const pdf: Attachment = { blobId: 'b1', name: t('Angebot_2026-114.pdf'), type: 'application/pdf', size: 184_320 };
const xlsx: Attachment = { blobId: 'b2', name: t('Zeitplan.xlsx'), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 42_100 };

let messages: MessageFull[] = [
  mail({ from: ['Miriam Voss', 'm.voss@werkhaus.example'], subject: t('Angebot für die neue Absauganlage'), seen: false, importance: 'high', attachments: [pdf],
    html: t('<p>Hallo Alex,</p><p>anbei das Angebot für die Absauganlage, wie am Dienstag besprochen. Die Lieferzeit liegt derzeit bei <b>drei Wochen</b>. Wenn wir bis Freitag bestellen, hält der Hersteller den Preis.</p><p>Gib mir bitte kurz Bescheid, ob die Variante mit dem größeren Filter passt.</p><p>Viele Grüße<br>Miriam</p>') }, 'inbox', 1),
  mail({ from: ['Jonas Kettler', 'jonas@kettler-elektro.example'], subject: t('Termin Zählerschrank'), seen: false,
    html: t('<p>Guten Morgen,</p><p>ich könnte am Donnerstag um 8 Uhr kommen und den Zählerschrank umbauen. Der Strom wäre dann etwa zwei Stunden weg. Passt das?</p><p>Gruß<br>Jonas Kettler</p>') }, 'inbox', 3),
  mail({ from: ['Mailserver', 'postmaster@mail.beispiel.example'], subject: t('Wöchentlicher Bericht des Mailservers'),
    html: t('<p>Zugestellt: 412 Nachrichten<br>Abgewiesen: 37 Nachrichten<br>In Quarantäne: 2 Nachrichten</p><p>Der Speicher des Kontos ist zu 18&nbsp;% belegt.</p>') }, 'inbox', 6),
  mail({ from: ['Sabine Roth', 'sabine.roth@roth-steuer.example'], subject: t('Unterlagen für das dritte Quartal'), flagged: true, attachments: [xlsx],
    html: t('<p>Sehr geehrter Herr Beispiel,</p><p>für die Voranmeldung fehlen mir noch die Eingangsrechnungen aus dem September. Eine Übersicht, was schon da ist, hängt an.</p><p>Mit freundlichen Grüßen<br>Sabine Roth</p>') }, 'inbox', 26),
  mail({ from: ['Tobias Lang', 'tobias.lang@lang-holz.example'], subject: t('AW: Eichenbohlen, 52 mm'), answered: true,
    html: t('<p>Hallo Alex,</p><p>die Bohlen sind getrocknet und liegen bereit. Du kannst sie ab Montag abholen, wir sind von 7 bis 16 Uhr da.</p><blockquote>Am Montag schrieb Alex Beispiel:<br>Sind die Eichenbohlen schon aus der Kammer?</blockquote><p>Gruß Tobias</p>') }, 'inbox', 30),
  mail({ from: ['Verein Offene Werkstatt', 'info@offene-werkstatt.example'], subject: t('Einladung zur Mitgliederversammlung'),
    html: t('<p>Liebe Mitglieder,</p><p>die Mitgliederversammlung findet am 12. Dezember um 19 Uhr im Vereinsheim statt. Auf der Tagesordnung stehen die Wahl des Vorstands und der Haushalt für das kommende Jahr.</p><ul><li>Bericht des Vorstands</li><li>Kassenbericht</li><li>Wahlen</li><li>Verschiedenes</li></ul><p>Wir freuen uns auf euch.</p>') }, 'inbox', 75),
  mail({ from: ['Lena Brandt', 'lena@brandt-design.example'], subject: t('Entwürfe für das Türschild'), seen: false,
    html: t('<p>Hi Alex,</p><p>ich habe drei Entwürfe gemacht. Mir gefällt der zweite am besten, er ist auch aus der Entfernung gut lesbar. Schau sie dir in Ruhe an.</p><p>Liebe Grüße<br>Lena</p>') }, 'inbox', 100),
  mail({ from: ['Paketdienst', 'noreply@paket.example'], subject: t('Ihre Sendung wird morgen zugestellt'),
    html: t('<p>Guten Tag,</p><p>Ihre Sendung mit der Nummer 0034 0434 1161 wird voraussichtlich morgen zwischen 10 und 13 Uhr zugestellt.</p>') }, 'inbox', 170),
  mail({ from: ['Miriam Voss', 'm.voss@werkhaus.example'], subject: t('Maße der Halle'),
    html: t('<p>Hallo Alex,</p><p>hier die Maße: 12,40 m × 8,10 m, lichte Höhe 3,85 m. Das Tor ist 3,00 m breit.</p><p>Gruß Miriam</p>') }, 'umbau', 200),
  mail({ from: ['Stadtwerke', 'service@stadtwerke.example'], subject: t('Ihre Abrechnung für Oktober'), attachments: [{ ...pdf, blobId: 'b3', name: t('Abrechnung_Oktober.pdf') }],
    html: t('<p>Guten Tag,</p><p>Ihre Abrechnung für Oktober steht bereit. Der Betrag wird zum Monatsende abgebucht.</p>') }, 'rechnungen', 400),
  mail({ from: [{ name: DEMO_ACCOUNT.name, email: DEMO_ACCOUNT.email }], to: [{ name: 'Tobias Lang', email: 'tobias.lang@lang-holz.example' }], subject: t('Eichenbohlen, 52 mm'),
    html: t('<p>Hallo Tobias,</p><p>sind die Eichenbohlen schon aus der Kammer? Ich würde sie gern nächste Woche abholen.</p><p>Gruß Alex</p>') }, 'sent', 50),
  mail({ from: [{ name: DEMO_ACCOUNT.name, email: DEMO_ACCOUNT.email }], to: [{ name: 'Jonas Kettler', email: 'jonas@kettler-elektro.example' }], subject: t('Rückfrage zum Zählerschrank'), draft: true,
    html: t('<p>Hallo Herr Kettler,</p><p>bevor Sie kommen, noch eine Frage: </p>') }, 'drafts', 2),
  mail({ from: ['Gewinnspiel', 'gewinn@unbekannt.example'], subject: t('Sie haben gewonnen!!!'), seen: false,
    html: t('<p>Herzlichen Glückwunsch! Klicken Sie hier, um Ihren Gewinn abzuholen.</p>') }, 'junk', 20),
];

function recount(): void {
  for (const f of folders) {
    const inFolder = messages.filter((m) => m.folderIds.includes(f.id));
    f.total = inFolder.length;
    f.unread = inFolder.filter((m) => !m.seen).length;
  }
}

const wait = <T,>(value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 60));
const store = new Map<string, unknown>();

export const demoBackend: Backend = {
  setLanguage: () => Promise.resolve(),
  startImport: () => Promise.reject(new Error(t('Der Import geht nur in der installierten App.'))),
  cancelImport: () => Promise.resolve(),
  openImportFiles: () => Promise.reject(new Error(t('Der Import geht nur in der installierten App.'))),
  closeImportSource: () => Promise.resolve(),
  exportAccounts: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  openAccountsFile: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  importAccounts: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  davSuggest: () => Promise.resolve({ url: '', contactsUrl: '', username: '' }),
  davConnect: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  davDisconnect: () => Promise.resolve(),
  davAccounts: () => Promise.resolve([]),
  davSync: () => Promise.resolve({ collections: [], events: [], contacts: [], errors: [] }),
  subscribeCalendar: () => Promise.reject(new Error(t('Kalender lassen sich nur in der App abonnieren.'))),
  unsubscribeCalendar: () => Promise.resolve(),
  syncSubscriptions: () => Promise.resolve({ collections: [], events: [], contacts: [], errors: [] }),
  davSaveEvent: (_accountId, event) => Promise.resolve(event),
  davDeleteEvent: () => Promise.resolve(),
  davSaveContact: (_accountId, contact) => Promise.resolve(contact),
  davDeleteContact: () => Promise.resolve(),
  readInvite: () => Promise.resolve(null),
  answerInvite: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  applyInviteReply: () => Promise.resolve(null),
  sendMeeting: () => Promise.reject(new Error(t('Das geht nur in der installierten App.'))),
  version: () => Promise.resolve('0.0.0'),
  checkUpdate: () => Promise.resolve(null),
  installUpdate: () => Promise.resolve(),
  openUpdatePage: () => Promise.resolve(),
  openLog: () => Promise.reject(new Error(t('Ein Protokoll gibt es nur in der installierten App.'))),
  accounts: () => wait([DEMO_ACCOUNT]),
  discover: (email) =>
    wait({ domain: email.split('@')[1] || '', jmapUrl: null, imap: null, smtp: null, usernames: [email], provider: null, source: 'none' as const, hint: null }),
  addAccount: (_account: NewAccount) => Promise.reject(new Error(t('Ein echtes Konto lässt sich nur in der installierten App einrichten, nicht in der Vorschau im Browser.'))),
  removeAccount: () => wait(undefined),

  folders() {
    recount();
    return wait(folders);
  },

  messages(_accountId, folderId, options: ListOptions) {
    const query = parseSearch(options.search || '');
    let list = messages;
    if (!(options.search && options.allFolders)) list = list.filter((m) => m.folderIds.includes(folderId));
    if (options.unreadOnly) list = list.filter((m) => !m.seen);
    if (options.search) list = list.filter((m) => matchesSearch(query, m, m.text || ''));
    list = [...list].sort(compareMessages(options.sort));
    return wait({ items: list.slice(options.position, options.position + options.limit), total: list.length });
  },

  message(_accountId, id) {
    const found = messages.find((m) => m.id === id);
    return found ? wait(found) : Promise.reject(new Error(t('Die Nachricht ist nicht mehr vorhanden.')));
  },

  setFlags(_accountId, ids, flags) {
    for (const m of messages) if (ids.includes(m.id)) Object.assign(m, flags);
    return wait(undefined);
  },

  setCategories(_accountId, ids, add, remove) {
    for (const m of messages) {
      if (ids.includes(m.id)) m.categories = [...new Set([...m.categories.filter((c) => !remove.includes(c)), ...add])].sort();
    }
    return wait(undefined);
  },

  move(_accountId, ids, folderId) {
    for (const m of messages) if (ids.includes(m.id)) m.folderIds = [folderId];
    return wait(undefined);
  },

  remove(_accountId, ids, permanent) {
    if (permanent) messages = messages.filter((m) => !ids.includes(m.id));
    else for (const m of messages) if (ids.includes(m.id)) m.folderIds = ['trash'];
    return wait(undefined);
  },

  markAllRead(_accountId, folderId) {
    for (const m of messages) if (m.folderIds.includes(folderId)) m.seen = true;
    return wait(undefined);
  },

  emptyFolder(_accountId, folderId) {
    messages = messages.filter((m) => !m.folderIds.includes(folderId));
    return wait(undefined);
  },

  send(_accountId, draft: Draft) {
    messages = messages.filter((m) => m.id !== draft.draftId);
    messages.push(mail({ from: [{ name: DEMO_ACCOUNT.name, email: DEMO_ACCOUNT.email }], to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, html: draft.html, attachments: draft.attachments }, 'sent', 0));
    for (const m of messages) {
      if (m.id === draft.answeredId) m.answered = true;
      if (m.id === draft.forwardedId) m.forwarded = true;
    }
    return wait(undefined);
  },

  saveDraft(_accountId, draft: Draft) {
    messages = messages.filter((m) => m.id !== draft.draftId);
    const saved = mail({ from: [{ name: DEMO_ACCOUNT.name, email: DEMO_ACCOUNT.email }], to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, html: draft.html, attachments: draft.attachments, draft: true }, 'drafts', 0);
    messages.push(saved);
    return wait(saved.id);
  },

  createFolder(_accountId, name, parentId) {
    folders.push({ id: 'f' + ++counter, name, parentId, role: null, unread: 0, total: 0, sortOrder: 50 });
    return wait(undefined);
  },

  renameFolder(_accountId, folderId, name) {
    const folder = folders.find((f) => f.id === folderId);
    if (folder) folder.name = name;
    return wait(undefined);
  },

  deleteFolder(_accountId, folderId) {
    const folder = folders.find((f) => f.id === folderId);
    if (!folder) return wait(undefined);
    if (folder.role) return Promise.reject(new Error(t('Standardordner können nicht gelöscht werden.')));
    if (folder.parentId !== 'trash') folder.parentId = 'trash';
    else {
      folders.splice(folders.indexOf(folder), 1);
      messages = messages.filter((m) => !m.folderIds.includes(folderId));
    }
    return wait(undefined);
  },

  blobDataUrl: () => wait('data:,'),
  previewPdf: () => Promise.reject(new Error(t('Die Beispieldaten enthalten keine echten Anlagen.'))),
  printHtml: () => Promise.reject(new Error(t('Drucken geht nur in der installierten App.'))),
  saveAllAttachments: () => Promise.reject(new Error(t('Die Beispieldaten enthalten keine echten Anlagen.'))),
  saveAttachment: () => Promise.reject(new Error(t('Die Beispieldaten enthalten keine echten Anlagen.'))),
  uploadAttachment: (_accountId, name, type, data) => wait({ blobId: 'u' + ++counter, name, type, size: data.byteLength }),

  storeGet(key) {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('freelook:' + key) : null;
    return wait(raw ? JSON.parse(raw) : store.get(key) ?? null);
  },

  storeSet(key, value) {
    store.set(key, value);
    if (typeof localStorage !== 'undefined') localStorage.setItem('freelook:' + key, JSON.stringify(value));
    return wait(undefined);
  },
};
