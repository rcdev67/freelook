// Gemeinsame Datentypen von Oberfläche und Hauptprozess.
// Die Oberfläche kennt nur diese Schnittstelle; ob dahinter JMAP, später
// IMAP/SMTP oder die Beispieldaten stehen, ist ihr gleich.

export interface Address {
  name?: string;
  email: string;
}

export type Protocol = 'jmap' | 'imap';

export interface ServerEndpoint {
  host: string;
  port: number;
  /** tls: von Anfang an verschlüsselt; starttls: Verschlüsselung wird nach dem Verbinden eingeschaltet. */
  security: 'tls' | 'starttls' | 'none';
}

/** Wie ein Konto den Server erreicht. Bei JMAP genügt die Adresse, bei IMAP braucht es Empfang und Versand. */
export interface ServerSettings {
  protocol: Protocol;
  username: string;
  jmapUrl?: string;
  imap?: ServerEndpoint;
  smtp?: ServerEndpoint;
}

export interface AccountInfo {
  id: string;
  name: string;
  email: string;
  protocol: Protocol;
  /** Zur Anzeige: Adresse des JMAP-Servers oder Name des IMAP-Servers. */
  serverUrl: string;
  username: string;
  demo?: boolean;
}

export interface NewAccount {
  name: string;
  email: string;
  password: string;
  /** Fehlt die Angabe, ermittelt FreeLook die Einstellungen aus der Adresse. */
  settings?: ServerSettings;
}

/** Was sich aus einer E-Mail-Adresse über ihren Server herausfinden ließ. */
export interface Discovery {
  domain: string;
  jmapUrl: string | null;
  imap: ServerEndpoint | null;
  smtp: ServerEndpoint | null;
  /** Mögliche Benutzernamen, der wahrscheinlichste zuerst. */
  usernames: string[];
  /** Name des Anbieters, wenn er bekannt ist. */
  provider: string | null;
  /** Woher die Angaben stammen: vom Anbieter selbst, aus dem Verzeichnis, aus dem DNS oder geraten. */
  source: 'provider' | 'directory' | 'dns' | 'guess' | 'none';
  /** Hinweis in der Sprache der Oberfläche, etwa auf ein nötiges App-Passwort. */
  hint: string | null;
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
  /** Farbkategorien, als Schlüsselwörter des Servers ($label1 bis $label5). */
  categories: string[];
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
  /** Den Empfänger um eine Lesebestätigung bitten. */
  requestReceipt?: boolean;
  /** Ein vorhandener Entwurf, den diese Nachricht ersetzt. */
  draftId?: string;
  /** Die Nachricht, auf die geantwortet bzw. die weitergeleitet wurde. */
  answeredId?: string;
  forwardedId?: string;
}

export interface SortOrder {
  by: 'date' | 'from' | 'subject' | 'size';
  ascending: boolean;
}

export interface ListOptions {
  position: number;
  limit: number;
  search?: string;
  unreadOnly?: boolean;
  /** Reihenfolge der Liste; ohne Angabe die neuesten zuerst. */
  sort?: SortOrder;
  /** Suche über alle Ordner statt nur im gewählten. */
  allFolders?: boolean;
}

export interface ListResult {
  items: MessageSummary[];
  total: number;
}

/** Auftrag, Ordner eines Kontos in ein anderes zu übernehmen. */
export interface ImportRequest {
  /** Die Quelle ist ein Konto, das in FreeLook eingerichtet ist … */
  sourceAccountId?: string;
  /** … oder ein Postfach, das nur für den Import verbunden wurde (siehe openImportSource). */
  sourceToken?: string;
  targetAccountId: string;
  /** Die Ordner der Quelle, die übernommen werden. */
  folderIds: string[];
  /** Nachrichten überspringen, die im Ziel schon liegen (erkannt an der Message-ID). */
  skipExisting: boolean;
}

export interface ImportProgress {
  /** Der Ordner, der gerade an der Reihe ist. */
  folder: string;
  done: number;
  total: number;
  copied: number;
  skipped: number;
  failed: number;
}

export interface ImportSummary {
  copied: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
  /** Die ersten Fehlermeldungen, je mit dem Namen des Ordners. */
  errors: string[];
}

/** Eine Nachricht, wie sie auf dem Server liegt, mit dem, was beim Kopieren erhalten bleiben soll. */
export interface RawMessage {
  source: Uint8Array;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  draft: boolean;
  categories: string[];
  date: string;
}

/** Eine neuere Fassung von FreeLook, wie sie die Suche nach Updates meldet. */
export interface UpdateInfo {
  version: string;
  /** Der Text des Releases: was neu ist. */
  notes: string;
  /** Die Seite des Releases im Netz. */
  page: string;
  asset: { name: string; url: string; size: number; digest: string | null } | null;
  /** Kann das Programm das Update selbst herunterladen und einrichten? */
  installable: boolean;
}

export interface Backend {
  /** Teilt dem Hauptprozess die Sprache der Oberfläche mit, damit seine Meldungen dazu passen. */
  setLanguage(lang: 'de' | 'en'): Promise<void>;
  accounts(): Promise<AccountInfo[]>;
  discover(email: string): Promise<Discovery>;
  addAccount(account: NewAccount): Promise<AccountInfo>;
  removeAccount(accountId: string): Promise<void>;
  folders(accountId: string): Promise<Folder[]>;
  messages(accountId: string, folderId: string, options: ListOptions): Promise<ListResult>;
  message(accountId: string, id: string): Promise<MessageFull>;
  setFlags(accountId: string, ids: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void>;
  /** Setzt und entfernt Farbkategorien. */
  setCategories(accountId: string, ids: string[], add: string[], remove: string[]): Promise<void>;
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
  /** Zeigt eine PDF-Anlage in einem eigenen Fenster. */
  previewPdf(accountId: string, attachment: Attachment): Promise<void>;
  /** Druckt ein fertiges HTML-Dokument über den Druckdialog des Systems. */
  printHtml(title: string, html: string): Promise<void>;
  saveAttachment(accountId: string, attachment: Attachment): Promise<void>;
  /** Fragt nach einem Ordner und legt alle Anlagen dort ab. Liefert die Zahl der gespeicherten Dateien. */
  saveAllAttachments(accountId: string, attachments: Attachment[]): Promise<number>;
  uploadAttachment(accountId: string, name: string, type: string, data: ArrayBuffer): Promise<Attachment>;
  /**
   * Verbindet ein altes Postfach nur für einen Import. Es wird kein Konto daraus, und seine Zugangsdaten
   * werden nicht gespeichert. Ohne Servereinstellungen ermittelt FreeLook sie aus der Adresse.
   */
  openImportSource(input: { email: string; password: string; settings?: ServerSettings }): Promise<{ token: string; folders: Folder[] }>;
  closeImportSource(token: string): Promise<void>;
  /** Übernimmt Ordner eines Kontos in ein anderes. Läuft, bis alles kopiert oder abgebrochen ist. */
  startImport(request: ImportRequest): Promise<ImportSummary>;
  cancelImport(): Promise<void>;
  /** Die laufende Version des Programms. */
  version(): Promise<string>;
  /** Sucht nach einer neueren Fassung; null, wenn es keine gibt. */
  checkUpdate(): Promise<UpdateInfo | null>;
  /** Lädt das Update, startet den Installer und beendet das Programm. */
  installUpdate(info: UpdateInfo): Promise<void>;
  /** Öffnet die Seite des Releases im Browser. */
  openUpdatePage(info: UpdateInfo): Promise<void>;
  /** Zeigt die Protokolldatei im Dateimanager. */
  openLog(): Promise<void>;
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
