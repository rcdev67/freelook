// Übersetzung ohne Abhängigkeit von Browser oder Electron, damit Oberfläche
// und Hauptprozess dieselbe Tabelle benutzen.
//
// Der deutsche Text ist zugleich der Schlüssel. Wer einen Text in den
// Quelltext schreibt, umgibt ihn mit t('…') und trägt die englische Fassung
// in en.ts ein; `npm run check:i18n` meldet jeden Text, dem sie fehlt.

import { en } from './en';

export type Lang = 'de' | 'en';
export type Params = Record<string, string | number>;

export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: 'de', name: 'Deutsch' },
  { id: 'en', name: 'English' },
];

export function translate(lang: Lang, text: string, params?: Params): string {
  const base = lang === 'en' ? en[text] ?? text : text;
  return params ? base.replace(/\{(\w+)\}/g, (whole: string, key: string) => (key in params ? String(params[key]) : whole)) : base;
}
