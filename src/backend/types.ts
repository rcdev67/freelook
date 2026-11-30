// Gemeinsame Datentypen von Oberfläche und Hauptprozess.
// Die Oberfläche kennt nur diese Schnittstelle; ob dahinter JMAP, später
// IMAP/SMTP oder die Beispieldaten stehen, ist ihr gleich.

export interface Address {
  name?: string;
  email: string;
}

export interface AccountInfo {
  id: string;
  name: string;
  email: string;
  serverUrl: string;
  username: string;
  demo?: boolean;
}

export interface NewAccount {
  name: string;
  email: string;
  serverUrl: string;
  username: string;
  password: string;
}

export type FolderRole = 'inbox' | 'drafts' | 'sent' | 'trash' | 'junk' | 'archive' | null;

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  role: FolderRole;
  unread: number;
  total: number;
  sortOrder: number;
}

export interface MessageSummary {
  id: string;
  threadId: string;
  folderIds: string[];
  from: Address[];
  to: Address[];
  subject: string;
  preview: string;
  receivedAt: string;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  forwarded: boolean;
  draft: boolean;
  hasAttachment: boolean;
  size: number;
  importance: 'high' | 'low' | 'normal';
}

export interface Attachment {
  blobId: string;
  name: string;
  type: string;
  size: number;
  cid?: string | null;
  inline?: boolean;
}

export interface MessageFull extends MessageSummary {
  cc: Address[];
  bcc: Address[];
  replyTo: Address[];
  html: string | null;
  text: string | null;
  attachments: Attachment[];
  messageId: string[];
  references: string[];
}

export interface Draft {
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  text: string;
  importance?: 'high' | 'low' | 'normal';
  inReplyTo?: string[];
  references?: string[];
  attachments: Attachment[];
  /** Ein vorhandener Entwurf, den diese Nachricht ersetzt. */
  draftId?: string;
  /** Die Nachricht, auf die geantwortet bzw. die weitergeleitet wurde. */
  answeredId?: string;
  forwardedId?: string;
}

export interface ListOptions {
  position: number;
  limit: number;
  search?: string;
  unreadOnly?: boolean;
  /** Suche über alle Ordner statt nur im gewählten. */
  allFolders?: boolean;
}

export interface ListResult {
  items: MessageSummary[];
  total: number;
}

export interface Backend {
  /** Teilt dem Hauptprozess die Sprache der Oberfläche mit, damit seine Meldungen dazu passen. */
  setLanguage(lang: 'de' | 'en'): Promise<void>;
  accounts(): Promise<AccountInfo[]>;
  addAccount(account: NewAccount): Promise<AccountInfo>;
  removeAccount(accountId: string): Promise<void>;
  folders(accountId: string): Promise<Folder[]>;
  messages(accountId: string, folderId: string, options: ListOptions): Promise<ListResult>;
  message(accountId: string, id: string): Promise<MessageFull>;
  setFlags(accountId: string, ids: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void>;
  move(accountId: string, ids: string[], folderId: string): Promise<void>;
  /** Verschiebt in den Papierkorb; mit permanent wird endgültig gelöscht. */
  remove(accountId: string, ids: string[], permanent: boolean): Promise<void>;
  markAllRead(accountId: string, folderId: string): Promise<void>;
  emptyFolder(accountId: string, folderId: string): Promise<void>;
  send(accountId: string, draft: Draft): Promise<void>;
  saveDraft(accountId: string, draft: Draft): Promise<string>;
  createFolder(accountId: string, name: string, parentId: string | null): Promise<void>;
  renameFolder(accountId: string, folderId: string, name: string): Promise<void>;
  deleteFolder(accountId: string, folderId: string): Promise<void>;
  /** Liefert einen Anhang als data:-URL, etwa für eingebettete Bilder. */
  blobDataUrl(accountId: string, blobId: string, type: string): Promise<string>;
  saveAttachment(accountId: string, attachment: Attachment): Promise<void>;
  uploadAttachment(accountId: string, name: string, type: string, data: ArrayBuffer): Promise<Attachment>;
  storeGet(key: string): Promise<unknown>;
  storeSet(key: string, value: unknown): Promise<void>;
}

// Lokale Daten der Module Kalender, Personen und Aufgaben. Der Abgleich mit
// dem Server (JMAP für Kalender und Kontakte) ist eine spätere Stufe.

export interface CalEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  notes: string;
  category: string;
}

export interface Contact {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
}

export interface Task {
  id: string;
  title: string;
  due: string | null;
  done: boolean;
  important: boolean;
  notes: string;
}
