// Sprache der Oberfläche. Sie steht beim Laden fest und ändert sich danach
// nicht mehr: Ein Wechsel lädt das Fenster neu. Dadurch dürfen auch Tabellen,
// die beim Laden eines Moduls entstehen, t() benutzen.

import { translate, type Lang, type Params } from './translate';

export { LANGUAGES, type Lang } from './translate';

const STORAGE_KEY = 'freelook.lang';

function detect(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'de' || stored === 'en') return stored;
  } catch {
    /* kein Speicher verfügbar: die Sprache des Systems gilt */
  }
  return navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export const lang: Lang = detect();

/** Für Datum, Uhrzeit und Sortierung. Englisch folgt der Region des Systems, sonst der britischen Schreibweise. */
export const locale = lang === 'de' ? 'de-DE' : navigator.language.toLowerCase().startsWith('en') ? navigator.language : 'en-GB';

export const t = (text: string, params?: Params): string => translate(lang, text, params);

export function setLanguage(next: Lang): void {
  if (next === lang) return;
  localStorage.setItem(STORAGE_KEY, next);
  location.reload();
}

document.documentElement.lang = lang;
