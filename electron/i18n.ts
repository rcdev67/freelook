// Sprache des Hauptprozesses. Die Oberfläche teilt sie beim Start mit
// (Aufruf setLanguage); bis dahin gilt die Sprache des Systems.

import { translate, type Lang, type Params } from '../src/i18n/translate';

let lang: Lang = 'de';

export function setLang(next: Lang): void {
  lang = next === 'en' ? 'en' : 'de';
}

export const t = (text: string, params?: Params): string => translate(lang, text, params);
