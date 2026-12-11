// Abonnierte Kalender: eine Adresse im Netz, hinter der eine Kalenderdatei
// (iCalendar) liegt. So geben Google, Nextcloud, Schulen oder Vereine einen
// Kalender zum Mitlesen heraus. FreeLook holt die Datei regelmäßig neu und
// zeigt ihre Termine an; ändern lässt sich daran nichts.

import { checkUrl } from './dav';
import { parseEvents, type Window } from './ical';
import { t } from './i18n';
import type { CalEvent } from '../src/backend/types';

/** Unter dieser Kennung stehen abonnierte Kalender dort, wo sonst das Konto steht. */
export const SUBSCRIPTION = 'abo';

/** Größer wird keine ehrliche Kalenderdatei; die Grenze schützt vor einer falschen Adresse. */
const MAX_BYTES = 20 * 1024 * 1024;

export interface Subscription {
  id: string;
  name: string;
  /** Die Adresse ist bei privaten Kalendern selbst das Geheimnis; sie bleibt im Hauptprozess. */
  url: string;
  /** Eine der Kategorien der Oberfläche; in ihrer Farbe erscheinen die Termine. */
  category: string;
}

/** Macht aus der Eingabe eine Adresse: „webcal://“ ist nur ein anderer Name für https. */
export function normalizeFeedUrl(input: string): string {
  const trimmed = input.trim().replace(/^webcals?:\/\//i, 'https://');
  return !trimmed || /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** Der Rechnername, für Meldungen. Die ganze Adresse gehört nicht in eine Meldung oder ins Protokoll. */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Holt die Kalenderdatei. Umleitungen werden von Hand verfolgt, damit jede Station verschlüsselt ist. */
export async function fetchFeed(url: string): Promise<string> {
  let target = url;
  for (let hop = 0; hop < 6; hop++) {
    const host = hostOf(target);
    try {
      checkUrl(target);
    } catch (err) {
      // Hier geht kein Kennwort über die Leitung, aber die Adresse selbst ist bei privaten Kalendern das Geheimnis.
      if (/^http:/i.test(target)) throw new Error(t('Die Verbindung zu {host} wäre unverschlüsselt. FreeLook ruft Kalender nur über https ab.', { host }));
      throw err;
    }
    let res: Response;
    try {
      res = await fetch(target, { redirect: 'manual', headers: { Accept: 'text/calendar, */*;q=0.5' }, signal: AbortSignal.timeout(30_000) });
    } catch (err: any) {
      const cause = err?.cause?.code || err?.cause?.message || err?.message || t('unbekannt');
      throw new Error(t('Der Server {host} ist nicht erreichbar ({cause}).', { host, cause }), { cause: err });
    }
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
      target = new URL(res.headers.get('location')!, target).href;
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new Error(t('Unter dieser Adresse gibt {host} keinen Kalender heraus ({status}). Bitte die Adresse prüfen; bei privaten Kalendern muss es die geheime Adresse sein.', { host, status: res.status }));
    }
    if (!res.ok) throw new Error(t('Der Server {host} hat unerwartet geantwortet ({status}).', { host, status: res.status }));
    if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error(t('Die Kalenderdatei von {host} ist zu groß.', { host }));
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_BYTES) throw new Error(t('Die Kalenderdatei von {host} ist zu groß.', { host }));
    const text = data.toString('utf8').replace(/^﻿/, '');
    if (!/^\s*BEGIN:VCALENDAR/i.test(text)) {
      throw new Error(t('Unter dieser Adresse liegt bei {host} keine Kalenderdatei. Gebraucht wird die Adresse im iCal-Format, nicht die der Webseite.', { host }));
    }
    return text;
  }
  throw new Error(t('Der Server leitet zu oft weiter.'));
}

/** Der Name, den die Datei für den Kalender nennt; leer, wenn sie keinen nennt. */
export function feedName(ics: string): string {
  const line = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).find((l) => /^X-WR-CALNAME[;:]/i.test(l));
  if (!line) return '';
  return line.slice(line.indexOf(':') + 1).replace(/\\([\\;,])/g, '$1').replace(/\\n/gi, ' ').trim();
}

/**
 * Die Termine der Datei im Zeitraum. Jeder bekommt eine Kennung aus Kalender
 * und Termin, damit sie über jeden neuen Abruf hinweg dieselbe bleibt.
 */
export function feedEvents(ics: string, subscription: Pick<Subscription, 'id' | 'category'>, window: Window): CalEvent[] {
  const calendarId = `${SUBSCRIPTION}\n${subscription.id}`;
  const seen = new Set<string>();
  return parseEvents(ics, { calendarId, href: '', etag: '' }, window).map((event, index) => {
    let id = `${calendarId}\n${event.uid || index}${event.recurring ? '\n' + event.start : ''}`;
    // Fehlerhafte Dateien nennen dieselbe Kennung zweimal; die Oberfläche braucht eindeutige.
    if (seen.has(id)) id += `\n${index}`;
    seen.add(id);
    return { ...event, id, category: subscription.category };
  });
}
