// Prüft den Abgleich von Kalender und Kontakten (CalDAV, CardDAV) und das
// Lesen und Schreiben von Terminen, Besprechungsanfragen und Visitenkarten.
// Der Server dazu läuft im selben Prozess und versteht gerade so viel, wie
// FreeLook braucht. Braucht weder Netz noch ein laufendes FreeLook.
//
// Aufruf: npm run test:dav

import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { checkUrl, DavClient, normalizeDavUrl } from '../electron/dav';
import {
  applyReply, buildContact, buildEvent, buildReply, defaultWindow, forMail, inviteForCalendar,
  parseContact, parseEvents, parseInvite, replyOf, uidOf,
} from '../electron/ical';
import { feedEvents, feedName, fetchFeed, normalizeFeedUrl } from '../electron/subscribe';
import type { CalEvent } from '../src/backend/types';

// ---- Der Server ------------------------------------------------------------

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const store = new Map<string, { data: string; etag: string }>();
let version = 0;
/** Jeder Aufruf, damit sich prüfen lässt, was über die Leitung ging. */
const seen: { method: string; path: string; auth: string }[] = [];

const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/" xmlns:i="http://apple.com/ns/ical/"';
const entry = (href: string, props: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const multi = (entries: string[]) => `<?xml version="1.0" encoding="utf-8"?><d:multistatus ${NS}>${entries.join('')}</d:multistatus>`;
const write = '<d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>';
const readOnly = '<d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>';

const COLLECTIONS: Record<string, string> = {
  '/dav/cal/u/': '<d:resourcetype><d:collection/></d:resourcetype>',
  '/dav/cal/u/arbeit/': `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Arbeit &amp; Termine</d:displayname><i:calendar-color>#C50F1FFF</i:calendar-color><cs:getctag>c1</cs:getctag><c:supported-calendar-component-set><c:comp name="VEVENT"/><c:comp name="VTODO"/></c:supported-calendar-component-set>${write}`,
  '/dav/cal/u/aufgaben/': `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Aufgaben</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>${write}`,
  '/dav/cal/u/feiertage/': `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>${readOnly}`,
  '/dav/card/u/': '<d:resourcetype><d:collection/></d:resourcetype>',
  '/dav/card/u/kontakte/': `<d:resourcetype><d:collection/><a:addressbook/></d:resourcetype><d:displayname>Kontakte</d:displayname>${write}`,
};

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const path = new URL(req.url || '/', 'http://x').pathname;
    const auth = req.headers.authorization || '';
    seen.push({ method: req.method || '', path, auth });
    const send = (status: number, text = '', headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/xml; charset=utf-8', ...headers });
      res.end(text);
    };
    // Die Umleitung auf einen fremden Namen kommt noch vor der Anmeldung, wie bei echten Servern.
    // Abonnierte Kalender liegen offen unter ihrer Adresse, ohne Anmeldung.
    if (path === '/abo/umweg.ics') return send(302, '', { Location: '/abo/kalender.ics' });
    if (path === '/abo/kalender.ics') return send(200, '\uFEFF' + FEED, { 'Content-Type': 'text/calendar; charset=utf-8' });
    if (path === '/abo/seite') return send(200, '<!doctype html><html><body>Kalender</body></html>', { 'Content-Type': 'text/html' });
    if (path === '/abo/geheim.ics') return send(404);
    if (path === '/fremd/') return send(302, '', { Location: `http://localhost:${(server.address() as AddressInfo).port}/dav/` });
    if (path === '/.well-known/caldav' || path === '/.well-known/carddav') return send(301, '', { Location: '/dav/' });
    if (auth !== 'Basic ' + Buffer.from('nutzer:geheim-ä').toString('base64')) return send(401);

    if (req.method === 'PROPFIND') {
      if (path === '/dav/') return send(207, multi([entry(path, '<d:current-user-principal><d:href>/dav/principals/u/</d:href></d:current-user-principal><d:resourcetype><d:collection/></d:resourcetype>')]));
      if (path === '/dav/principals/u/') return send(207, multi([entry(path, '<c:calendar-home-set><d:href>/dav/cal/u/</d:href></c:calendar-home-set><a:addressbook-home-set><d:href>/dav/card/u</d:href></a:addressbook-home-set>')]));
      if (!(path in COLLECTIONS)) return send(404);
      const entries = [entry(path, COLLECTIONS[path])];
      if (req.headers.depth === '1') {
        for (const child of Object.keys(COLLECTIONS)) {
          if (child !== path && child.startsWith(path) && child.slice(path.length).split('/').length === 2) entries.push(entry(child, COLLECTIONS[child]));
        }
        for (const [href, item] of store) {
          if (href.startsWith(path) && !href.slice(path.length).includes('/')) entries.push(entry(href, `<d:getetag>${item.etag}</d:getetag><d:resourcetype/>`));
        }
      }
      return send(207, multi(entries));
    }
    if (req.method === 'REPORT') {
      const field = body.includes('calendar-query') ? 'c:calendar-data' : 'a:address-data';
      const wanted = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]);
      const entries = [...store]
        .filter(([href]) => href.startsWith(path) && (field === 'c:calendar-data' || wanted.includes(href)))
        .map(([href, item]) => entry(href, `<d:getetag>${item.etag}</d:getetag><${field}>${escapeXml(item.data)}</${field}>`));
      return send(207, multi(entries));
    }
    if (req.method === 'PUT') {
      const current = store.get(path);
      if (req.headers['if-none-match'] === '*' && current) return send(412);
      if (req.headers['if-match'] && req.headers['if-match'] !== current?.etag) return send(412);
      if (path.startsWith('/dav/cal/u/feiertage/')) return send(403);
      const etag = `"v${++version}"`;
      store.set(path, { data: body, etag });
      return send(current ? 204 : 201, '', { ETag: etag });
    }
    if (req.method === 'GET') {
      const current = store.get(path);
      return current ? send(200, current.data, { ETag: current.etag, 'Content-Type': 'text/plain; charset=utf-8' }) : send(404);
    }
    if (req.method === 'DELETE') {
      const current = store.get(path);
      if (!current) return send(404);
      if (req.headers['if-match'] && req.headers['if-match'] !== current.etag) return send(412);
      store.delete(path);
      return send(204);
    }
    return send(405);
  });
});

let FEED = '';

const lines = (...parts: string[]) => parts.join('\r\n') + '\r\n';
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const dayStamp = (d: Date) => stamp(d).slice(0, 8);

async function main() {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const window = defaultWindow();
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setUTCHours(9, 0, 0, 0);

  // ---- Adressen ------------------------------------------------------------
  assert.equal(normalizeDavUrl(' dav.example.org/pfad '), 'https://dav.example.org/pfad');
  assert.equal(normalizeDavUrl('http://localhost:5232'), 'http://localhost:5232');
  assert.equal(normalizeDavUrl(''), '');
  assert.throws(() => checkUrl('http://dav.example.org/'), /unverschlüsselt/);
  assert.throws(() => checkUrl('kein url'), /keine gültige Internetadresse/);
  assert.equal(checkUrl('https://dav.example.org/').host, 'dav.example.org');
  console.log('Adressen: nur https, außer auf dem eigenen Rechner.');

  // ---- Anmeldung und Suche nach dem Ort --------------------------------------
  await assert.rejects(new DavClient('nutzer', 'falsch').home(base, 'caldav'), /Anmeldung abgelehnt/);
  const dav = new DavClient('nutzer', 'geheim-ä');
  // Vom bloßen Namen des Servers über die Umleitung zum Ort der Kalender; die Methode PROPFIND bleibt dabei erhalten.
  const calHome = await dav.home(base, 'caldav');
  assert.equal(calHome, `${base}/dav/cal/u/`);
  assert.ok(seen.some((r) => r.method === 'PROPFIND' && r.path === '/dav/'));
  // Der Server nennt den Ort ohne Schrägstrich am Ende; FreeLook ergänzt ihn.
  assert.equal(await dav.home(base, 'carddav'), `${base}/dav/card/u/`);
  // Die Adresse eines einzelnen Kalenders führt zum Ort, an dem er liegt.
  assert.equal(await dav.home(`${base}/dav/cal/u/arbeit/`, 'caldav'), `${base}/dav/cal/u/`);
  // Stimmt der Pfad nicht, hilft die übliche Einstiegsadresse des Servers weiter.
  assert.equal(await dav.home(`${base}/gibt-es-nicht/`, 'carddav'), `${base}/dav/card/u/`);
  // Eine Umleitung auf einen fremden Namen wird nicht verfolgt: Dorthin ginge sonst das Kennwort.
  const before = seen.length;
  await assert.rejects(dav.get(`${base}/fremd/`), /fremden Server/);
  assert.deepEqual(seen.slice(before).map((r) => r.path), ['/fremd/'], 'der fremde Server wurde nicht aufgerufen');
  console.log('Anmeldung, Suche nach dem Ort und Umleitungen stimmen.');

  // ---- Kalender und Adressbücher -----------------------------------------------
  const calendars = await dav.folders(calHome, 'caldav');
  assert.deepEqual(calendars.map((c) => [c.name, c.color, c.readOnly, c.ctag]), [['Arbeit & Termine', '#C50F1F', false, 'c1'], ['feiertage', undefined, true, '']]);
  const books = await dav.folders(`${base}/dav/card/u/`, 'carddav');
  assert.deepEqual(books.map((b) => [b.name, b.url]), [['Kontakte', `${base}/dav/card/u/kontakte/`]]);
  console.log('Kalender und Adressbücher: Aufgabenlisten bleiben außen vor, Schreibschutz wird erkannt.');

  // ---- Termine schreiben und lesen ----------------------------------------------
  const calendar = calendars[0].url;
  const event: CalEvent = {
    id: '', title: 'Prüfung Zählerschrank; Halle 2, Süd', location: 'Werkstatt', notes: 'Erste Zeile\nZweite Zeile, mit Komma; und Strichpunkt',
    start: tomorrow.toISOString(), end: new Date(tomorrow.getTime() + 3_600_000).toISOString(), allDay: false, category: 'red',
    uid: 'termin-1@freelook', sequence: 0,
    organizer: { name: 'Test Nutzer', email: 'test@example.org' },
    attendees: [{ name: 'Anna Muster', email: 'anna@example.org', status: 'needs-action' }, { email: 'jonas@example.org', status: 'needs-action' }],
  };
  const ics = buildEvent(event);
  assert.equal(uidOf(ics), 'termin-1@freelook');
  // Der Server soll keine eigenen Einladungen verschicken; das macht FreeLook per Mail.
  assert.match(ics.replace(/\r\n /g, ''), /ATTENDEE[^\r\n]*SCHEDULE-AGENT=CLIENT/);
  const href = new URL('termin-1.ics', calendar).href;
  const etag = await dav.put(href, ics, 'text/calendar; charset=utf-8', null);
  await assert.rejects(dav.put(href, ics, 'text/calendar; charset=utf-8', null), /schon einen Eintrag/);
  let listed = await dav.events(calendar, window.from, window.to);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].etag, etag);
  const read = parseEvents(listed[0].data, { calendarId: 'k', href: listed[0].href, etag }, window);
  assert.equal(read.length, 1);
  for (const key of ['title', 'location', 'notes', 'start', 'end', 'allDay', 'category', 'uid'] as const) assert.equal(read[0][key], event[key], key);
  assert.deepEqual(read[0].attendees, event.attendees);
  assert.deepEqual(read[0].organizer, event.organizer);
  assert.equal(read[0].id, 'k\n' + href);

  // Ändern zählt die Folgenummer hoch und behält, was FreeLook nicht kennt.
  const foreign = ics.replace('END:VEVENT', 'X-FREMD;X-P="a,b":bleibt\\, stehen\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nDESCRIPTION:Erinnerung\r\nEND:VALARM\r\nEND:VEVENT');
  const etag2 = await dav.put(href, foreign, 'text/calendar; charset=utf-8', etag);
  const changed = buildEvent({ ...read[0], title: 'Verschoben', start: new Date(tomorrow.getTime() + 7_200_000).toISOString(), end: new Date(tomorrow.getTime() + 9_000_000).toISOString() }, foreign);
  assert.match(changed, /X-FREMD;X-P="a,b":bleibt\\, stehen/);
  assert.match(changed, /BEGIN:VALARM/);
  assert.match(changed, /SEQUENCE:1/);
  // Wer mit dem alten Stand schreibt, überschreibt nichts.
  await assert.rejects(dav.put(href, changed, 'text/calendar; charset=utf-8', etag), /inzwischen an anderer Stelle geändert/);
  await dav.put(href, changed, 'text/calendar; charset=utf-8', etag2);
  const again = parseEvents((await dav.get(href)).data, { calendarId: 'k', href, etag: '' }, window)[0];
  assert.equal(again.title, 'Verschoben');
  assert.equal(again.sequence, 1);
  await assert.rejects(dav.put(new URL('x.ics', calendars[1].url).href, ics, 'text/calendar; charset=utf-8', null), /Anmeldung abgelehnt|nicht angenommen/);
  console.log('Termine: schreiben, lesen, ändern; fremde Angaben bleiben, alte Stände überschreiben nichts.');

  // ---- Ganztägig, Serie, Zeitzone -------------------------------------------------
  const local = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate());
  const allDay = buildEvent({ id: '', title: 'Messe', location: '', notes: '', category: 'blue', allDay: true, start: local.toISOString(), end: new Date(local.getFullYear(), local.getMonth(), local.getDate() + 1, 23, 59, 59).toISOString() });
  // Das Ende steht als erster Tag danach in der Datei.
  const after = new Date(local.getFullYear(), local.getMonth(), local.getDate() + 2);
  const pad = (n: number) => String(n).padStart(2, '0');
  assert.match(allDay, new RegExp(`DTSTART;VALUE=DATE:${local.getFullYear()}${pad(local.getMonth() + 1)}${pad(local.getDate())}`));
  assert.match(allDay, new RegExp(`DTEND;VALUE=DATE:${after.getFullYear()}${pad(after.getMonth() + 1)}${pad(after.getDate())}`));
  const whole = parseEvents(allDay, { calendarId: 'k', href: 'h', etag: '' }, window)[0];
  assert.equal(whole.allDay, true);
  assert.equal(new Date(whole.start).getTime(), local.getTime());
  assert.equal(new Date(whole.end).getDate(), new Date(local.getFullYear(), local.getMonth(), local.getDate() + 1).getDate());

  const series = lines('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//DE',
    'BEGIN:VEVENT', 'UID:serie-1', `DTSTAMP:${stamp(tomorrow)}`, `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(tomorrow.getTime() + 1_800_000))}`,
    'RRULE:FREQ=DAILY;COUNT=5', `EXDATE:${stamp(new Date(tomorrow.getTime() + 86_400_000))}`, 'SUMMARY:Frühbesprechung', 'END:VEVENT',
    // Ein Vorkommen wurde verschoben und umbenannt.
    'BEGIN:VEVENT', 'UID:serie-1', `DTSTAMP:${stamp(tomorrow)}`, `RECURRENCE-ID:${stamp(new Date(tomorrow.getTime() + 2 * 86_400_000))}`,
    `DTSTART:${stamp(new Date(tomorrow.getTime() + 2 * 86_400_000 + 3_600_000))}`, `DTEND:${stamp(new Date(tomorrow.getTime() + 2 * 86_400_000 + 5_400_000))}`, 'SUMMARY:Frühbesprechung (später)', 'END:VEVENT',
    'END:VCALENDAR');
  const occurrences = parseEvents(series, { calendarId: 'k', href: 'serie', etag: '' }, window);
  assert.equal(occurrences.length, 4, 'fünf Vorkommen, eines ausgenommen');
  assert.ok(occurrences.every((e) => e.recurring));
  assert.equal(new Set(occurrences.map((e) => e.id)).size, 4, 'jedes Vorkommen hat seine eigene Kennung');
  assert.equal(occurrences.filter((e) => e.title === 'Frühbesprechung (später)').length, 1);
  assert.equal(occurrences.find((e) => e.title.endsWith('(später)'))!.start, new Date(tomorrow.getTime() + 2 * 86_400_000 + 3_600_000).toISOString());
  // Eine Serie ohne Ende reicht nur bis zum Rand des Zeitraums.
  const endless = parseEvents(series.replace('RRULE:FREQ=DAILY;COUNT=5', 'RRULE:FREQ=WEEKLY'), { calendarId: 'k', href: 's', etag: '' }, window);
  assert.ok(endless.length > 50 && endless.length < 90, `wöchentlich über den Zeitraum: ${endless.length}`);
  assert.ok(endless.every((e) => new Date(e.start) <= window.to));

  // Eine Zeit in einer benannten Zone, deren Regeln die Datei selbst mitbringt.
  const zoned = lines('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//DE',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT', 'UID:zone-1', `DTSTAMP:${stamp(tomorrow)}`, `DTSTART;TZID=Europe/Berlin:${dayStamp(tomorrow)}T100000`, `DTEND;TZID=Europe/Berlin:${dayStamp(tomorrow)}T110000`, 'SUMMARY:Zone', 'END:VEVENT', 'END:VCALENDAR');
  const inZone = parseEvents(zoned, { calendarId: 'k', href: 'z', etag: '' }, window)[0];
  const summer = tomorrow.getUTCMonth() > 2 && tomorrow.getUTCMonth() < 9;
  if (summer || tomorrow.getUTCMonth() < 2 || tomorrow.getUTCMonth() > 9) {
    assert.equal(new Date(inZone.start).getUTCHours(), summer ? 8 : 9, 'zehn Uhr in Berlin');
  }
  // Was außerhalb des Zeitraums liegt, wird nicht gezeigt.
  assert.equal(parseEvents(ics.replace(/DTSTART:\d{8}/, 'DTSTART:19990101').replace(/DTEND:\d{8}/, 'DTEND:19990101'), { calendarId: 'k', href: 'alt', etag: '' }, window).length, 0);
  // Unlesbares bringt den Abgleich nicht zu Fall.
  assert.deepEqual(parseEvents('kein Kalender', { calendarId: 'k', href: 'x', etag: '' }, window), []);
  console.log('Ganztägige Termine, Serien mit Ausnahmen und Zeitzonen stimmen.');

  // ---- Besprechungsanfragen ----------------------------------------------------------
  const request = forMail(changed, 'REQUEST');
  assert.match(request, /METHOD:REQUEST/);
  assert.doesNotMatch(request, /SCHEDULE-AGENT/);
  assert.doesNotMatch(request, /BEGIN:VALARM/, 'die eigene Erinnerung geht die Teilnehmer nichts an');
  const invite = parseInvite(request)!;
  assert.equal(invite.method, 'REQUEST');
  assert.equal(invite.title, 'Verschoben');
  assert.equal(invite.organizer?.email, 'test@example.org');
  assert.equal(invite.attendees.length, 2);

  // Anna sagt zu: Ihre Antwort nennt nur sie selbst und geht an den Organisator.
  const reply = buildReply(request, { name: 'Anna Muster', email: 'ANNA@example.org' }, 'accepted');
  assert.match(reply, /METHOD:REPLY/);
  assert.equal((reply.match(/ATTENDEE/g) || []).length, 1);
  assert.match(reply, /PARTSTAT=ACCEPTED/);
  assert.equal(uidOf(reply), 'termin-1@freelook');
  assert.deepEqual(replyOf(reply), { name: 'Anna Muster', email: 'ANNA@example.org', status: 'accepted' });
  assert.equal(parseInvite(reply)!.method, 'REPLY');
  // Beim Organisator wird die Antwort im gespeicherten Termin vermerkt.
  const noted = applyReply(changed, reply)!;
  const afterReply = parseEvents(noted, { calendarId: 'k', href, etag: '' }, window)[0];
  assert.deepEqual(afterReply.attendees!.map((a) => a.status), ['accepted', 'needs-action']);
  assert.match(noted, /X-FREMD/);
  // Wer nicht eingeladen war, kann nichts vermerken lassen.
  assert.equal(applyReply(changed, buildReply(request, { name: 'Fremd', email: 'fremd@example.org' }, 'declined')), null);

  // Bei Anna kommt der Termin mit ihrer Antwort in den eigenen Kalender.
  const forAnna = inviteForCalendar(request, 'anna@example.org', 'tentative');
  assert.doesNotMatch(forAnna, /^METHOD:/m, 'im Kalender steht keine Methode');
  const annas = parseEvents(forAnna, { calendarId: 'a', href: 'a', etag: '' }, window)[0];
  assert.equal(annas.attendees!.find((a) => a.email === 'anna@example.org')!.status, 'tentative');
  assert.equal(annas.organizer!.email, 'test@example.org');

  const cancel = forMail(changed, 'CANCEL');
  assert.match(cancel, /METHOD:CANCEL/);
  assert.match(cancel, /STATUS:CANCELLED/);
  assert.match(cancel, /SEQUENCE:2/, 'die Absage zählt als neue Fassung');
  assert.equal(parseInvite(cancel)!.method, 'CANCEL');
  assert.equal(parseInvite('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'), null);
  assert.equal(parseInvite('Unsinn'), null);
  console.log('Besprechungen: Anfrage, Antwort, Vermerk beim Organisator und Absage stimmen.');

  // ---- Abonnierte Kalender ---------------------------------------------------------
  assert.equal(normalizeFeedUrl(' webcal://kalender.example.org/a.ics '), 'https://kalender.example.org/a.ics');
  assert.equal(normalizeFeedUrl('kalender.example.org/a.ics'), 'https://kalender.example.org/a.ics');
  await assert.rejects(fetchFeed('http://kalender.example.org/a.ics'), /unverschlüsselt. FreeLook ruft Kalender nur über https ab/);
  FEED = lines('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//DE', 'X-WR-CALNAME:Familie\\, privat',
    'BEGIN:VEVENT', 'UID:a1', `DTSTAMP:${stamp(tomorrow)}`, `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(tomorrow.getTime() + 3_600_000))}`, 'SUMMARY:Zahnarzt', 'CATEGORIES:Rote Kategorie', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a2', `DTSTAMP:${stamp(tomorrow)}`, `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(tomorrow.getTime() + 1_800_000))}`, 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Training', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a3', `DTSTAMP:${stamp(tomorrow)}`, `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(tomorrow)}`, 'SUMMARY:Alt', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a4', `DTSTAMP:${stamp(tomorrow)}`, 'DTSTART:19990101T100000Z', 'DTEND:19990101T110000Z', 'SUMMARY:Längst vorbei', 'END:VEVENT',
    'END:VCALENDAR');
  // Über eine Umleitung, ohne Anmeldung, mit Markierung am Dateianfang.
  const requests = seen.length;
  const feed = await fetchFeed(`${base}/abo/umweg.ics`);
  assert.ok(seen.slice(requests).every((r) => !r.auth), 'ein Abo schickt keine Anmeldung mit');
  assert.equal(feedName(feed), 'Familie, privat');
  const subscribed = feedEvents(feed, { id: 's1', category: 'purple' }, window);
  assert.deepEqual(subscribed.map((e) => e.title).sort(), ['Alt', 'Training', 'Training', 'Training', 'Zahnarzt']);
  assert.equal(new Set(subscribed.map((e) => e.id)).size, 5, 'jeder Termin hat seine eigene Kennung');
  assert.ok(subscribed.every((e) => e.category === 'purple' && e.calendarId === 'abo\ns1'), 'alle Termine in der Farbe des Abos');
  // Ein zweiter Abruf ergibt dieselben Kennungen: So bleibt ein geöffneter Termin derselbe.
  assert.deepEqual(feedEvents(await fetchFeed(`${base}/abo/kalender.ics`), { id: 's1', category: 'purple' }, window).map((e) => e.id), subscribed.map((e) => e.id));
  await assert.rejects(fetchFeed(`${base}/abo/seite`), /keine Kalenderdatei/);
  await assert.rejects(fetchFeed(`${base}/abo/geheim.ics`), /keinen Kalender heraus \(404\)/);
  console.log('Abonnierte Kalender: abrufen ohne Anmeldung, Name, eindeutige Termine, klare Meldungen.');

  // ---- Löschen ------------------------------------------------------------------------
  await dav.remove(href, null);
  await dav.remove(href, null); // schon weg: kein Fehler
  listed = await dav.events(calendar, window.from, window.to);
  assert.equal(listed.length, 0);
  await assert.rejects(dav.get(href), /nicht mehr vorhanden/);

  // ---- Kontakte ---------------------------------------------------------------------
  const book = books[0].url;
  const card = buildContact({ id: '', name: 'Sabine Roth', email: 's.roth@example.org', phone: '+49 30 123', company: 'Roth; Steuer', notes: 'Notiz; mit, Zeichen\nzweite Zeile' });
  assert.match(card, /N:Roth;Sabine;;;/);
  assert.match(card, /ORG:Roth\\; Steuer/);
  await dav.put(new URL('k1.vcf', book).href, card, 'text/vcard; charset=utf-8', null);
  const rich = lines('BEGIN:VCARD', 'VERSION:4.0', 'UID:fremd-1', 'FN:Dr. Jonas Kettler', 'N:Kettler;Jonas;;Dr.;',
    'item1.EMAIL;TYPE=work:jonas@kettler.example', 'EMAIL;TYPE=home:privat@kettler.example', 'TEL;TYPE="cell,voice":+49 170 1',
    'ORG:Kettler Elektro;Technik', 'BDAY:19800101', 'PHOTO:data:image/png;base64,' + 'QUJD'.repeat(40).match(/.{1,60}/g)!.join('\r\n '), 'NOTE:a\\; b\\, c\\nd', 'END:VCARD');
  await dav.put(new URL('fremd.vcf', book).href, rich, 'text/vcard; charset=utf-8', null);
  const cards = await dav.cards(book);
  assert.equal(cards.length, 2);
  const contacts = cards.map((c) => parseContact(c.data, { bookId: 'b', href: c.href, etag: c.etag })!);
  const sabine = contacts.find((c) => c.name === 'Sabine Roth')!;
  assert.deepEqual([sabine.email, sabine.phone, sabine.company, sabine.notes], ['s.roth@example.org', '+49 30 123', 'Roth; Steuer', 'Notiz; mit, Zeichen\nzweite Zeile']);
  const jonas = contacts.find((c) => c.name === 'Dr. Jonas Kettler')!;
  assert.deepEqual([jonas.email, jonas.phone, jonas.company, jonas.notes], ['jonas@kettler.example', '+49 170 1', 'Kettler Elektro', 'a; b, c\nd']);

  // Ändern ersetzt nur die Felder, die FreeLook kennt; alles andere bleibt Zeichen für Zeichen stehen.
  const source = cards.find((c) => c.href.endsWith('fremd.vcf'))!;
  const edited = buildContact({ ...jonas, phone: '+49 170 2', company: 'Kettler Elektro GmbH', notes: '' }, source.data);
  const flat = edited.replace(/\r\n /g, '');
  for (const kept of ['VERSION:4.0', 'UID:fremd-1', 'N:Kettler;Jonas;;Dr.;', 'item1.EMAIL;TYPE=work:jonas@kettler.example', 'EMAIL;TYPE=home:privat@kettler.example', 'BDAY:19800101', 'PHOTO:data:image/png;base64,' + 'QUJD'.repeat(40), 'TEL;TYPE="cell,voice":+49 170 2', 'ORG:Kettler Elektro GmbH;Technik']) {
    assert.ok(flat.includes(kept), kept);
  }
  assert.doesNotMatch(flat, /^NOTE/m, 'eine geleerte Notiz verschwindet');
  assert.ok(edited.split('\r\n').every((line) => line.length <= 75), 'lange Zeilen werden umbrochen');
  await dav.put(source.href, edited, 'text/vcard; charset=utf-8', source.etag);
  // Ein neuer Name setzt auch seine Bestandteile neu.
  assert.match(buildContact({ ...jonas, name: 'Jonas Peter Kettler-Braun' }, source.data), /N:Kettler-Braun;Jonas Peter;;;/);
  assert.equal(parseContact('kein Kontakt', { bookId: 'b', href: 'x', etag: '' }), null);
  await dav.remove(source.href, null);
  assert.equal((await dav.cards(book)).length, 1);
  console.log('Kontakte: schreiben, lesen, ändern ohne Verlust fremder Angaben, löschen.');

  console.log('\nAlle Prüfungen bestanden.');
}

main()
  .catch((err) => {
    console.error('\nFEHLGESCHLAGEN:', err);
    process.exitCode = 1;
  })
  .finally(() => server.close());
