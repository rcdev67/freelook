// Verbindung zu einem Server für Kalender und Kontakte: CalDAV (RFC 4791) und
// CardDAV (RFC 6352), beide auf WebDAV. Diese Datei kennt nur den Transport:
// finden, auflisten, lesen, schreiben, löschen. Was in einem Termin oder einer
// Visitenkarte steht, versteht electron/ical.ts.

import { promises as dns } from 'node:dns';
import { XMLParser } from 'fast-xml-parser';
import { t } from './i18n';

export type DavKind = 'caldav' | 'carddav';

export interface DavResource {
  href: string;
  etag: string;
  data: string;
}

export interface DavFolder {
  url: string;
  name: string;
  color?: string;
  readOnly: boolean;
  /** Ändert sich, sobald sich im Kalender oder Adressbuch etwas ändert. Leer, wenn der Server keine nennt. */
  ctag: string;
}

interface Answer {
  href: string;
  props: Record<string, any>;
}

const xml = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => name === 'response' || name === 'propstat' || name === 'comp' || name === 'privilege',
});

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const textOf = (value: unknown): string => (value == null ? '' : typeof value === 'object' ? String((value as Record<string, unknown>)['#text'] ?? '') : String(value));
const hrefOf = (value: any): string => {
  const href = Array.isArray(value?.href) ? value.href[0] : value?.href;
  return textOf(href).trim();
};
const withSlash = (url: string) => (url.endsWith('/') ? url : url + '/');
const samePath = (a: string, b: string) => {
  try {
    return decodeURIComponent(new URL(withSlash(a)).pathname) === decodeURIComponent(new URL(withSlash(b)).pathname);
  } catch {
    return a === b;
  }
};

/** Kennwörter gehen nur über verschlüsselte Verbindungen; der eigene Rechner ist für Tests ausgenommen. */
export function checkUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(t('Die Adresse „{url}“ ist keine gültige Internetadresse.', { url }));
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new Error(t('Die Verbindung zu {host} wäre unverschlüsselt. FreeLook überträgt Kennwörter nur über https.', { host: parsed.host }));
  }
  return parsed;
}

/**
 * Der Teil des Namens, der einen Anbieter ausmacht: „caldav.example.org“ und
 * „p12.example.org“ gehören zusammen. Bei Namen wie „example.co.uk“ zählen drei
 * Teile; Adressen aus Ziffern und einfache Namen stehen für sich.
 */
function siteOf(hostname: string): string {
  const name = hostname.toLowerCase();
  const labels = name.split('.');
  if (labels.length < 3 || /^[\d.]+$/.test(name) || name.includes(':')) return name;
  const short = labels[labels.length - 1].length === 2 && labels[labels.length - 2].length <= 3;
  return labels.slice(short ? -3 : -2).join('.');
}

/** Ergänzt eine von Hand eingegebene Adresse um das fehlende „https://“. */
export const normalizeDavUrl = (input: string): string => {
  const trimmed = input.trim();
  return !trimmed || /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

export class DavError extends Error {
  constructor(message: string, readonly status: number, options?: { cause?: unknown }) {
    super(message);
    if (options?.cause) (this as { cause?: unknown }).cause = options.cause;
  }
}

export class DavClient {
  private readonly auth: string;

  constructor(username: string, password: string) {
    this.auth = 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
  }

  /**
   * Ein Aufruf an den Server. Umleitungen werden von Hand verfolgt, damit die
   * Methode (PROPFIND, REPORT) erhalten bleibt und jede neue Adresse wieder
   * auf Verschlüsselung geprüft wird.
   */
  private async request(method: string, url: string, options: { depth?: string; body?: string; type?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; text: string; url: string; headers: Headers }> {
    let target = url;
    for (let hop = 0; hop < 6; hop++) {
      const host = checkUrl(target).host;
      let res: Response;
      try {
        res = await fetch(target, {
          method,
          redirect: 'manual',
          headers: {
            Authorization: this.auth,
            ...(options.depth !== undefined ? { Depth: options.depth } : {}),
            ...(options.body !== undefined ? { 'Content-Type': options.type || 'application/xml; charset=utf-8' } : {}),
            ...(options.headers || {}),
          },
          body: options.body,
          signal: AbortSignal.timeout(30_000),
        });
      } catch (err: any) {
        const cause = err?.cause?.code || err?.cause?.message || err?.message || t('unbekannt');
        throw new DavError(t('Der Server {host} ist nicht erreichbar ({cause}).', { host, cause }), 0, { cause: err });
      }
      if ([301, 302, 307, 308].includes(res.status) && res.headers.get('location')) {
        const next = new URL(res.headers.get('location')!, target);
        // Die Anmeldung reist mit jedem Aufruf mit. Sie darf deshalb nur einem Server desselben Anbieters folgen.
        if (siteOf(next.hostname) !== siteOf(new URL(target).hostname)) {
          throw new DavError(t('Der Server {host} leitet an einen fremden Server weiter ({other}). Wenn das stimmt, bitte dessen Adresse direkt eintragen.', { host, other: next.host }), 0);
        }
        target = next.href;
        continue;
      }
      const text = await res.text();
      if (res.status === 401 || res.status === 403) {
        throw new DavError(t('Der Server {host} hat die Anmeldung abgelehnt. Benutzername und Kennwort prüfen.', { host }), res.status);
      }
      return { status: res.status, text, url: target, headers: res.headers };
    }
    throw new DavError(t('Der Server leitet zu oft weiter.'), 0);
  }

  private async multistatus(method: 'PROPFIND' | 'REPORT', url: string, depth: string, body: string): Promise<{ answers: Answer[]; url: string }> {
    const res = await this.request(method, url, { depth, body });
    if (res.status !== 207) {
      throw new DavError(t('Der Server {host} hat unerwartet geantwortet ({status}).', { host: new URL(res.url).host, status: res.status }), res.status);
    }
    let parsed: any;
    try {
      parsed = xml.parse(res.text);
    } catch {
      throw new DavError(t('Die Antwort des Servers {host} ließ sich nicht lesen.', { host: new URL(res.url).host }), res.status);
    }
    const responses: any[] = parsed?.multistatus?.response || [];
    const answers = responses.map((r) => {
      const props: Record<string, any> = {};
      for (const stat of r.propstat || []) {
        if (/\s2\d\d(\s|$)/.test(textOf(stat.status)) && stat.prop && typeof stat.prop === 'object') Object.assign(props, stat.prop);
      }
      return { href: new URL(textOf(Array.isArray(r.href) ? r.href[0] : r.href).trim(), res.url).href, props };
    });
    return { answers, url: res.url };
  }

  private propfind(url: string, depth: string, props: string) {
    return this.multistatus('PROPFIND', url, depth,
      `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/" xmlns:i="http://apple.com/ns/ical/"><d:prop>${props}</d:prop></d:propfind>`);
  }

  /**
   * Findet zum Einstieg (Adresse des Servers oder schon des Kalenders) den
   * Ort, an dem die Kalender bzw. Adressbücher des Nutzers liegen.
   */
  async home(start: string, kind: DavKind): Promise<string> {
    const wanted = kind === 'caldav' ? 'calendar-home-set' : 'addressbook-home-set';
    const ask = `<d:current-user-principal/><c:calendar-home-set/><a:addressbook-home-set/><d:resourcetype/>`;
    const origin = new URL(start).origin;
    const tries = [start, `${origin}/.well-known/${kind}`, `${origin}/`].filter((u, i, all) => all.indexOf(u) === i);
    let lastError: Error | null = null;
    for (const url of tries) {
      try {
        const { answers, url: reached } = await this.propfind(url, '0', ask);
        const own = answers[0];
        if (!own) continue;
        const direct = hrefOf(own.props[wanted]);
        if (direct) return withSlash(new URL(direct, reached).href);
        const principal = hrefOf(own.props['current-user-principal']);
        if (principal) {
          const principalUrl = new URL(principal, reached).href;
          const second = await this.propfind(principalUrl, '0', ask);
          const home = hrefOf(second.answers[0]?.props[wanted]);
          if (home) return withSlash(new URL(home, second.url).href);
        }
        // Die Adresse zeigt schon auf einen einzelnen Kalender oder ein Adressbuch: Dann liegt die Sammlung eine Ebene höher.
        const type = own.props.resourcetype;
        if (type && typeof type === 'object' && (kind === 'caldav' ? 'calendar' in type : 'addressbook' in type)) {
          return new URL('..', withSlash(reached)).href;
        }
      } catch (err) {
        // Eine abgelehnte Anmeldung gilt für alle Versuche; alles andere darf der nächste Versuch besser machen.
        if (err instanceof DavError && (err.status === 401 || err.status === 403)) throw err;
        lastError = err as Error;
      }
    }
    throw lastError && (lastError as DavError).status === 0
      ? lastError
      : new DavError(kind === 'caldav'
        ? t('Unter {host} wurden keine Kalender gefunden. Bitte die Adresse prüfen; sie steht in der Hilfe des Anbieters unter „CalDAV“.', { host: new URL(start).host })
        : t('Unter {host} wurden keine Adressbücher gefunden. Bitte die Adresse prüfen; sie steht in der Hilfe des Anbieters unter „CardDAV“.', { host: new URL(start).host }), 404);
  }

  /** Die Kalender bzw. Adressbücher an diesem Ort. */
  async folders(home: string, kind: DavKind): Promise<DavFolder[]> {
    const { answers } = await this.propfind(home, '1',
      `<d:resourcetype/><d:displayname/><cs:getctag/><d:sync-token/><i:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/>`);
    const result: DavFolder[] = [];
    for (const { href, props } of answers) {
      const type = props.resourcetype;
      if (!type || typeof type !== 'object' || !(kind === 'caldav' ? 'calendar' in type : 'addressbook' in type)) continue;
      if (kind === 'caldav') {
        const components: any[] = props['supported-calendar-component-set']?.comp || [];
        // Nennt der Server die Arten, muss „Termin“ dabei sein; reine Aufgabenlisten bleiben außen vor.
        if (components.length && !components.some((c) => String(c?.['@_name']).toUpperCase() === 'VEVENT')) continue;
      }
      const privileges: any[] = props['current-user-privilege-set']?.privilege || [];
      const granted = new Set(privileges.flatMap((p) => (p && typeof p === 'object' ? Object.keys(p) : [])));
      const readOnly = granted.size > 0 && !['all', 'write', 'write-content', 'bind'].some((p) => granted.has(p));
      const color = textOf(props['calendar-color']).trim();
      const fallback = decodeURIComponent(new URL(href).pathname.replace(/\/$/, '').split('/').pop() || '');
      result.push({
        url: withSlash(href),
        name: textOf(props.displayname).trim() || fallback,
        color: /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : undefined,
        readOnly,
        ctag: textOf(props.getctag).trim() || textOf(props['sync-token']).trim(),
      });
    }
    return result;
  }

  private resources(answers: Answer[], field: string, collection: string): DavResource[] {
    return answers
      .filter((a) => !samePath(a.href, collection) && textOf(a.props[field]).trim())
      .map((a) => ({ href: a.href, etag: textOf(a.props.getetag).trim(), data: textOf(a.props[field]) }));
  }

  /** Alle Termine eines Kalenders, die den Zeitraum berühren. */
  async events(calendar: string, from: Date, to: Date): Promise<DavResource[]> {
    const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const { answers } = await this.multistatus('REPORT', calendar, '1',
      `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utc(from)}" end="${utc(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
    return this.resources(answers, 'calendar-data', calendar);
  }

  /** Alle Visitenkarten eines Adressbuchs: erst die Liste, dann der Inhalt in Portionen. */
  async cards(book: string): Promise<DavResource[]> {
    const { answers } = await this.propfind(book, '1', `<d:getetag/><d:resourcetype/>`);
    const hrefs = answers
      .filter((a) => !samePath(a.href, book) && !(a.props.resourcetype && typeof a.props.resourcetype === 'object' && 'collection' in a.props.resourcetype))
      .map((a) => a.href);
    const result: DavResource[] = [];
    for (let i = 0; i < hrefs.length; i += 50) {
      const part = hrefs.slice(i, i + 50).map((h) => `<d:href>${escapeXml(new URL(h).pathname)}</d:href>`).join('');
      const { answers: cards } = await this.multistatus('REPORT', book, '1',
        `<?xml version="1.0" encoding="utf-8"?><a:addressbook-multiget xmlns:d="DAV:" xmlns:a="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><a:address-data/></d:prop>${part}</a:addressbook-multiget>`);
      result.push(...this.resources(cards, 'address-data', book));
    }
    return result;
  }

  async get(url: string): Promise<DavResource> {
    const res = await this.request('GET', url);
    if (res.status === 404) throw new DavError(t('Der Eintrag ist auf dem Server nicht mehr vorhanden.'), 404);
    if (res.status >= 300) throw new DavError(t('Der Server {host} hat unerwartet geantwortet ({status}).', { host: new URL(res.url).host, status: res.status }), res.status);
    return { href: res.url, etag: res.headers.get('etag') || '', data: res.text };
  }

  /**
   * Schreibt einen Eintrag. Mit etag nur, wenn er auf dem Server noch so
   * aussieht wie beim Lesen; ohne etag nur, wenn es ihn dort noch nicht gibt.
   * So überschreibt FreeLook nie unbemerkt eine Änderung von anderswo.
   */
  async put(url: string, data: string, type: string, etag: string | null): Promise<string> {
    const res = await this.request('PUT', url, { body: data, type, headers: etag ? { 'If-Match': etag } : { 'If-None-Match': '*' } });
    if (res.status === 412) {
      throw new DavError(etag
        ? t('Der Eintrag wurde inzwischen an anderer Stelle geändert. Bitte neu laden und die Änderung wiederholen.')
        : t('Auf dem Server gibt es schon einen Eintrag mit dieser Kennung.'), 412);
    }
    if (res.status >= 300) throw new DavError(t('Der Server hat den Eintrag nicht angenommen ({status}).', { status: res.status }), res.status);
    return res.headers.get('etag') || '';
  }

  async remove(url: string, etag: string | null): Promise<void> {
    const res = await this.request('DELETE', url, { headers: etag ? { 'If-Match': etag } : {} });
    if (res.status === 404) return;
    if (res.status === 412) throw new DavError(t('Der Eintrag wurde inzwischen an anderer Stelle geändert. Bitte neu laden und die Änderung wiederholen.'), 412);
    if (res.status >= 300) throw new DavError(t('Der Server hat den Eintrag nicht gelöscht ({status}).', { status: res.status }), res.status);
  }
}

/** Bekannte Anbieter, die Kalender und Kontakte unter einem anderen Namen führen als die Post. */
const PROVIDERS: Record<string, { caldav: string; carddav?: string }> = {
  'mailbox.org': { caldav: 'https://dav.mailbox.org' },
  'posteo.de': { caldav: 'https://posteo.de:8443', carddav: 'https://posteo.de:8843' },
  'posteo.net': { caldav: 'https://posteo.de:8443', carddav: 'https://posteo.de:8843' },
  'gmx.de': { caldav: 'https://caldav.gmx.net', carddav: 'https://carddav.gmx.net' },
  'gmx.net': { caldav: 'https://caldav.gmx.net', carddav: 'https://carddav.gmx.net' },
  'web.de': { caldav: 'https://caldav.web.de', carddav: 'https://carddav.web.de' },
  'icloud.com': { caldav: 'https://caldav.icloud.com', carddav: 'https://contacts.icloud.com' },
  'me.com': { caldav: 'https://caldav.icloud.com', carddav: 'https://contacts.icloud.com' },
  'fastmail.com': { caldav: 'https://caldav.fastmail.com', carddav: 'https://carddav.fastmail.com' },
};

async function srv(name: string): Promise<string | null> {
  try {
    const records = (await dns.resolveSrv(name)).filter((r) => r.name && r.name !== '.').sort((a, b) => a.priority - b.priority);
    const first = records[0];
    return first ? `https://${first.name}${first.port === 443 ? '' : ':' + first.port}` : null;
  } catch {
    return null;
  }
}

/**
 * Schlägt zur Mail-Adresse die Adresse des Servers für Kalender und Kontakte
 * vor: bekannter Anbieter, sonst der Eintrag im DNS (RFC 6764), sonst nichts.
 * Übertragen wird dabei nur der Teil hinter dem @.
 */
export async function suggestDav(email: string): Promise<{ url: string; contactsUrl: string }> {
  const domain = email.split('@')[1]?.trim().toLowerCase() || '';
  if (!domain) return { url: '', contactsUrl: '' };
  const known = PROVIDERS[domain];
  if (known) return { url: known.caldav, contactsUrl: known.carddav || '' };
  const [cal, card] = await Promise.all([srv(`_caldavs._tcp.${domain}`), srv(`_carddavs._tcp.${domain}`)]);
  return { url: cal || card || '', contactsUrl: cal && card && card !== cal ? card : '' };
}
