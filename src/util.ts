import DOMPurify from 'dompurify';
import { useCallback, useEffect, useState } from 'react';
import { backend } from './backend';
import { locale, t } from './i18n';
import type { Address, Folder, FolderRole, MessageSummary } from './backend/types';

export const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

// ---- Ordner ---------------------------------------------------------------

const ROLE_NAMES: Record<string, string> = {
  inbox: t('Posteingang'),
  drafts: t('Entwürfe'),
  sent: t('Gesendete Elemente'),
  trash: t('Gelöschte Elemente'),
  junk: t('Junk-E-Mail'),
  archive: t('Archiv'),
};

const ROLE_ORDER: FolderRole[] = ['inbox', 'drafts', 'sent', 'trash', 'archive', 'junk'];

/** Standardordner tragen die aus Outlook gewohnten Namen, gleich wie der Server sie nennt. */
export const folderName = (folder: Folder) => (folder.role ? ROLE_NAMES[folder.role] : folder.name);

export function sortFolders(list: Folder[]): Folder[] {
  const rank = (f: Folder) => (f.role ? ROLE_ORDER.indexOf(f.role) : 100);
  return [...list].sort((a, b) => rank(a) - rank(b) || folderName(a).localeCompare(folderName(b), locale));
}

export const childrenOf = (all: Folder[], parentId: string | null) =>
  sortFolders(all.filter((f) => (parentId === null ? !f.parentId || !all.some((p) => p.id === f.parentId) : f.parentId === parentId)));

/** In Entwürfen und Gesendeten zeigt die Liste den Empfänger statt des Absenders. */
export const showsRecipient = (folder: Folder | undefined) => folder?.role === 'sent' || folder?.role === 'drafts';

// ---- Adressen -------------------------------------------------------------

export const displayName = (a: Address) => a.name || a.email;
export const formatAddress = (a: Address) => (a.name ? `${a.name} <${a.email}>` : a.email);
export const formatAddresses = (list: Address[]) => list.map(formatAddress).join('; ');

export function parseAddresses(input: string): Address[] {
  return input
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(/^(.*)<([^>]+)>$/);
      return match
        ? { name: match[1].trim().replace(/^"|"$/g, '') || undefined, email: match[2].trim() }
        : { email: part };
    });
}

export const validEmail = (email: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);

export function initials(a: Address | undefined): string {
  if (!a) return '?';
  const words = (a.name || a.email.split('@')[0]).replace(/[^\p{L}\p{N} .-]/gu, '').split(/[ .-]+/).filter(Boolean);
  return ((words[0]?.[0] || '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

const AVATAR_COLORS = ['#750b1c', '#a4262c', '#ca5010', '#986f0b', '#498205', '#038387', '#005b70', '#0078d4', '#4f6bed', '#8764b8', '#881798', '#c239b3'];

export function avatarColor(a: Address | undefined): string {
  const key = a?.email || '';
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

// ---- Datum ----------------------------------------------------------------

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
export const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();
/** Montag der Woche, in der d liegt. */
export const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));

const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long' });
const weekdayShort = new Intl.DateTimeFormat(locale, { weekday: 'short' });
const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
const shortDate = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
const longDate = new Intl.DateTimeFormat(locale, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatTime = (d: Date) => time.format(d);
export const formatDate = (d: Date) => shortDate.format(d);
export const formatLong = (iso: string) => longDate.format(new Date(iso));

/** Datumsspalte der Nachrichtenliste: heute die Uhrzeit, diese Woche der Wochentag, sonst das Datum. */
export function listDate(iso: string): string {
  const d = new Date(iso);
  const today = startOfDay(new Date());
  if (d >= today) return time.format(d);
  if (d >= addDays(today, -6)) return `${weekdayShort.format(d).replace('.', '')} ${time.format(d)}`;
  return shortDate.format(d);
}

/** Gruppenüberschrift der Nachrichtenliste, wie Outlook sie bei Sortierung nach Datum zeigt. */
export function dateGroup(iso: string): string {
  const d = new Date(iso);
  const today = startOfDay(new Date());
  if (d >= today) return t('Heute');
  if (d >= addDays(today, -1)) return t('Gestern');
  const week = startOfWeek(today);
  if (d >= week) return weekdayLong.format(d);
  if (d >= addDays(week, -7)) return t('Letzte Woche');
  if (d >= new Date(today.getFullYear(), today.getMonth(), 1)) return t('Diesen Monat');
  if (d >= new Date(today.getFullYear(), today.getMonth() - 1, 1)) return t('Letzten Monat');
  return t('Älter');
}

export function groupByDate(items: MessageSummary[]): { label: string; items: MessageSummary[] }[] {
  const groups: { label: string; items: MessageSummary[] }[] = [];
  for (const item of items) {
    const label = dateGroup(item.receivedAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

/** Wert für <input type="datetime-local"> bzw. type="date" in Ortszeit. */
export function toInputValue(d: Date, withTime = true): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${date}T${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

// ---- HTML -----------------------------------------------------------------

export const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const textToHtml = (text: string) => `<div style="white-space:pre-wrap">${escapeHtml(text)}</div>`;

/**
 * Bereinigt das HTML einer fremden Nachricht. Skripte können im Lesebereich
 * ohnehin nicht laufen (abgeschotteter Rahmen); beim Zitieren landet der Text
 * aber im Dokument der App selbst, und dort zählt allein diese Bereinigung.
 */
export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, {
    FORCE_BODY: true,
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['form', 'input', 'button', 'select', 'textarea', 'meta', 'link', 'base', 'iframe', 'object', 'embed'],
  });
}

/**
 * Bereinigt eine Nachricht für den Lesebereich. Outlook schreibt seine
 * Stilvorlage in Kommentarzeichen (<style><!-- … --></style>); DOMPurify wirft
 * eine solche Vorlage ganz weg, weil in ihrem Text „<!“ steht. Ohne sie fehlt
 * etwa „p.MsoNormal { margin: 0 }“, und jede Zeile bekommt den großen Abstand
 * eines gewöhnlichen Absatzes. Die Kommentarzeichen haben in CSS keine
 * Bedeutung und werden deshalb vorher entfernt.
 *
 * Nur für den abgeschotteten Rahmen: Im Dokument der App selbst (Verfassen)
 * würde die Vorlage der Mail die ganze Oberfläche umgestalten.
 */
export function sanitizeMail(html: string): string {
  const unwrapped = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open: string, css: string, close: string) => open + css.replace(/<!--|-->/g, '') + close);
  return sanitize(unwrapped);
}

/** Entfernt Bilder aus dem Netz, damit ein Zitat beim Antworten nichts nachlädt. */
export function stripRemoteImages(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('img').forEach((img) => {
    if (/^https?:/i.test(img.getAttribute('src') || '')) img.remove();
  });
  doc.querySelectorAll('style').forEach((style) => style.remove());
  return doc.body.innerHTML;
}

export const hasRemoteContent = (html: string) => /(src|background)\s*=\s*["']?https?:|url\(\s*["']?https?:/i.test(html);

// ---- Lokale Daten ---------------------------------------------------------

/** Zustand, der im Datenspeicher der App liegt (Kalender, Kontakte, Aufgaben, Einstellungen). */
export function useStored<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    backend.storeGet(key).then((stored) => {
      if (!alive) return;
      if (stored !== null && stored !== undefined) setValue(stored as T);
      setLoaded(true);
    }).catch(() => setLoaded(true));
    return () => { alive = false; };
  }, [key]);
  const update = useCallback((next: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      void backend.storeSet(key, resolved);
      return resolved;
    });
  }, [key]);
  return [value, update, loaded];
}
