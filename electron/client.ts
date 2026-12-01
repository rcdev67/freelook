// Was jede Anbindung an einen Mailserver können muss. JMAP und IMAP/SMTP
// erfüllen dieselben Aufrufe; der Rest der App weiß nicht, welche dahintersteht.

import type { Attachment, Draft, Folder, ListOptions, ListResult, MessageFull, RawMessage } from '../src/backend/types';

export interface MailClient {
  /** Baut die Verbindung auf und meldet sich an. Wirft mit einer verständlichen Meldung, wenn das scheitert. */
  connect(): Promise<void>;
  folders(): Promise<Folder[]>;
  messages(folderId: string, options: ListOptions): Promise<ListResult>;
  message(id: string): Promise<MessageFull>;
  setFlags(ids: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void>;
  setCategories(ids: string[], add: string[], remove: string[]): Promise<void>;
  move(ids: string[], folderId: string): Promise<void>;
  remove(ids: string[], permanent: boolean): Promise<void>;
  markAllRead(folderId: string): Promise<void>;
  emptyFolder(folderId: string): Promise<void>;
  send(draft: Draft): Promise<void>;
  saveDraft(draft: Draft): Promise<string>;
  createFolder(name: string, parentId: string | null): Promise<void>;
  renameFolder(folderId: string, name: string): Promise<void>;
  deleteFolder(folderId: string): Promise<void>;
  download(blobId: string, name: string, type: string): Promise<Buffer>;
  upload(name: string, type: string, data: ArrayBuffer): Promise<Attachment>;
  /** Alle Nachrichten eines Ordners mit ihrer Message-ID, die ältesten zuerst; für den Import. */
  listForImport(folderId: string): Promise<{ id: string; messageId: string }[]>;
  /** Die Nachricht, wie sie auf dem Server liegt. */
  raw(id: string): Promise<RawMessage>;
  /** Legt eine Nachricht unverändert in einem Ordner ab, mit Datum und Kennzeichen. */
  appendRaw(folderId: string, message: RawMessage): Promise<void>;
  /** Meldet Änderungen im Posteingang, sobald der Server sie mitteilt. Fehlt die Möglichkeit, bleibt es bei der Abfrage in Abständen. */
  watch?(onChange: () => void): void;
  /** Beendet die Verbindung, etwa wenn das Konto entfernt wird. */
  close(): void;
}
