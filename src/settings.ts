// Einstellungen, die der Nutzer unter Datei → Optionen ändert. Sie liegen im
// Datenspeicher der App unter dem Schlüssel „settings“.

import { escapeHtml } from './util';

export interface Signature {
  text: string;
  /** Bei neuen Nachrichten einfügen. */
  onNew: boolean;
  /** Bei Antworten und Weiterleitungen einfügen. */
  onReply: boolean;
}

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  density: 'normal' | 'compact';
  /** Vorschauzeile unter dem Betreff in der Nachrichtenliste. */
  preview: boolean;
  /** Bilder aus dem Internet ohne Nachfrage laden. Aus, weil sich damit das Öffnen einer Nachricht verfolgen lässt. */
  autoImages: boolean;
  /** Vor dem Senden nachfragen, wenn der Text einen Anhang erwähnt und keiner angefügt ist. */
  attachReminder: boolean;
  /** Obergrenze für alle Anlagen einer Nachricht zusammen, in Megabyte. */
  maxAttachMb: number;
  /** Nachrichten eines Verlaufs in der Liste zusammenfassen. */
  conversations: boolean;
  /** Beim Start nach einer neueren Fassung suchen. Dazu wird GitHub gefragt. */
  updateCheck: boolean;
  /** Signatur je Konto. */
  signatures: Record<string, Signature>;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  density: 'normal',
  preview: true,
  autoImages: false,
  attachReminder: true,
  maxAttachMb: 25,
  conversations: false,
  updateCheck: true,
  signatures: {},
};

export const EMPTY_SIGNATURE: Signature = { text: '', onNew: true, onReply: false };

/** Gespeicherte Einstellungen können aus einer älteren Fassung stammen; fehlende Angaben werden ergänzt. */
export const withDefaults = (stored: Partial<Settings> | null | undefined): Settings => ({ ...DEFAULT_SETTINGS, ...(stored || {}) });

/** Die Signatur als HTML, wie sie in eine neue Nachricht eingesetzt wird; leer, wenn hier keine vorgesehen ist. */
export function signatureHtml(settings: Settings, accountId: string, kind: 'new' | 'reply'): string {
  const signature = settings.signatures[accountId];
  if (!signature || !signature.text.trim()) return '';
  if (kind === 'new' ? !signature.onNew : !signature.onReply) return '';
  const lines = signature.text.trim().split(/\r?\n/).map(escapeHtml).join('<br>');
  return `<p><br></p><div class="signature">${lines}</div>`;
}

/** Die Signatur eines Kontos als HTML, unabhängig davon, wo sie von selbst eingefügt wird. */
export function signatureBlock(settings: Settings, accountId: string): string {
  const text = settings.signatures[accountId]?.text.trim();
  return text ? `<div class="signature">${text.split(/\r?\n/).map(escapeHtml).join('<br>')}</div>` : '';
}

const ATTACHMENT_WORDS = /\b(anhang|anh(ä|ae)nge|anbei|angeh(ä|ae)ngt|angef(ü|ue)gt|beigef(ü|ue)gt|beiliegend|anlage|attached|attachment|attachments|enclosed)\b/i;

/** Erwähnt der selbst geschriebene Teil einer Nachricht einen Anhang? */
export const mentionsAttachment = (ownText: string) => ATTACHMENT_WORDS.test(ownText);
