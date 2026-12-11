// Termine, Besprechungsanfragen und Kontakte lesen und schreiben, in den
// Formaten, die Kalender- und Adressbuch-Server sprechen: iCalendar (RFC 5545),
// seine Regeln für Einladungen (iTIP, RFC 5546) und vCard (RFC 6350).
//
// Grundsatz beim Ändern: Was auf dem Server liegt, wird gelesen, an den
// betroffenen Stellen geändert und zurückgeschrieben. Angaben, die FreeLook
// nicht kennt (Erinnerungen, Anhänge, Felder anderer Programme), bleiben so
// erhalten.

import ICAL from 'ical.js';
import { randomUUID } from 'node:crypto';
import type { Address, Attendee, CalEvent, Contact, Invite, InviteAnswer } from '../src/backend/types';

const PRODID = '-//FreeLook//FreeLook//DE';
const DAY = 86_400_000;

/** Der Zeitraum, für den die Vorkommen von Serien berechnet werden. */
export interface Window {
  from: Date;
  to: Date;
}

export const defaultWindow = (now = new Date()): Window => ({ from: new Date(now.getTime() - 183 * DAY), to: new Date(now.getTime() + 550 * DAY) });

/** Die Farbkategorien von FreeLook, wie sie als CATEGORIES im Termin stehen. Gelesen werden beide Sprachen. */
const CATEGORY_NAMES: Record<string, string[]> = {
  blue: ['Blaue Kategorie', 'Blue category'],
  green: ['Grüne Kategorie', 'Green category'],
  orange: ['Orange Kategorie', 'Orange category'],
  red: ['Rote Kategorie', 'Red category'],
  purple: ['Lila Kategorie', 'Purple category'],
};

type Component = InstanceType<typeof ICAL.Component>;
type Property = InstanceType<typeof ICAL.Property>;
type Time = InstanceType<typeof ICAL.Time>;

const text = (component: Component, name: string): string => {
  const value = component.getFirstPropertyValue(name);
  return typeof value === 'string' ? value : value == null ? '' : String(value);
};

const mailOf = (value: unknown): string => String(value || '').replace(/^mailto:/i, '').trim();

function person(prop: Property | null): Address | undefined {
  if (!prop) return undefined;
  const email = mailOf(prop.getFirstValue());
  if (!email) return undefined;
  const name = prop.getParameter('cn');
  return typeof name === 'string' && name ? { name, email } : { email };
}

const STATUS: Record<string, Attendee['status']> = { ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative' };
const PARTSTAT: Record<Attendee['status'], string> = { accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE', 'needs-action': 'NEEDS-ACTION' };

function attendeesOf(vevent: Component): Attendee[] {
  return vevent.getAllProperties('attendee').flatMap((prop) => {
    const who = person(prop);
    return who ? [{ ...who, status: STATUS[String(prop.getParameter('partstat') || '').toUpperCase()] || 'needs-action' }] : [];
  });
}

function categoryOf(vevent: Component): string {
  const names = vevent.getAllProperties('categories').flatMap((p) => p.getValues().map((v) => String(v).toLowerCase()));
  for (const [key, labels] of Object.entries(CATEGORY_NAMES)) {
    if (labels.some((label) => names.includes(label.toLowerCase()))) return key;
  }
  return 'blue';
}

/**
 * Beginn und Ende in der Form, die die Oberfläche erwartet. Ganztägige Termine
 * reichen dort von Mitternacht bis eine Sekunde vor Mitternacht des letzten
 * Tages, jeweils in der Zeit dieses Rechners; im Kalenderformat nennt das Ende
 * dagegen den ersten Tag danach.
 */
function span(start: Time, end: Time): { start: string; end: string; allDay: boolean } {
  if (start.isDate) {
    const first = new Date(start.year, start.month - 1, start.day);
    const after = new Date(end.year, end.month - 1, end.day);
    const last = after > first ? new Date(after.getTime() - 1000) : new Date(first.getTime() + DAY - 1000);
    return { start: first.toISOString(), end: last.toISOString(), allDay: true };
  }
  const from = start.toJSDate();
  const to = end.toJSDate();
  return { start: from.toISOString(), end: (to > from ? to : from).toISOString(), allDay: false };
}

function fields(vevent: Component): Pick<CalEvent, 'title' | 'location' | 'notes' | 'category' | 'uid' | 'sequence' | 'organizer' | 'attendees'> {
  const attendees = attendeesOf(vevent);
  return {
    title: text(vevent, 'summary'),
    location: text(vevent, 'location'),
    notes: text(vevent, 'description'),
    category: categoryOf(vevent),
    uid: text(vevent, 'uid'),
    sequence: Number(vevent.getFirstPropertyValue('sequence')) || 0,
    organizer: person(vevent.getFirstProperty('organizer')),
    attendees: attendees.length ? attendees : undefined,
  };
}

function parseCalendar(ics: string): Component {
  return new ICAL.Component(ICAL.parse(ics));
}

/** Ordnet die Einträge einer Datei nach ihrer Kennung: je Termin die Serie selbst und ihre abweichenden Vorkommen. */
function grouped(root: Component): { master: Component; exceptions: Component[] }[] {
  const byUid = new Map<string, { master: Component | null; exceptions: Component[] }>();
  for (const vevent of root.getAllSubcomponents('vevent')) {
    const uid = text(vevent, 'uid') || randomUUID();
    const entry = byUid.get(uid) || { master: null, exceptions: [] };
    if (vevent.hasProperty('recurrence-id')) entry.exceptions.push(vevent);
    else entry.master = vevent;
    byUid.set(uid, entry);
  }
  // Fehlt die Serie selbst (der Server kennt nur einzelne Vorkommen), zählt jedes Vorkommen als eigener Termin.
  return [...byUid.values()].flatMap((entry) =>
    entry.master ? [{ master: entry.master, exceptions: entry.exceptions }] : entry.exceptions.map((master) => ({ master, exceptions: [] })),
  );
}

/**
 * Liest die Termine einer Kalenderdatei. Serien werden für den Zeitraum in
 * ihre einzelnen Vorkommen aufgelöst; jedes erscheint als eigener Termin mit
 * dem Vermerk „recurring“.
 */
export function parseEvents(ics: string, base: { calendarId: string; href: string; etag: string }, window: Window = defaultWindow()): CalEvent[] {
  const result: CalEvent[] = [];
  let groups: ReturnType<typeof grouped>;
  try {
    groups = grouped(parseCalendar(ics));
  } catch {
    // Ein einzelner unlesbarer Eintrag soll den Abgleich des ganzen Kalenders nicht aufhalten.
    return result;
  }
  for (const { master, exceptions } of groups) {
    const event = new ICAL.Event(master);
    if (!event.startDate) continue;
    for (const exception of exceptions) event.relateException(exception);
    if (!event.isRecurring()) {
      const times = span(event.startDate, event.endDate || event.startDate);
      // Nicht jeder Server hält sich an den erfragten Zeitraum; was außerhalb liegt, bleibt hier hängen.
      if (new Date(times.start) <= window.to && new Date(times.end) >= window.from) {
        result.push({ id: `${base.calendarId}\n${base.href}`, ...base, ...fields(master), ...times });
      }
      continue;
    }
    const iterator = event.iterator();
    // Die Obergrenze schützt vor Serien, die nie enden oder sehr dicht liegen.
    for (let count = 0; count < 3000; count++) {
      const next = iterator.next();
      if (!next) break;
      const details = event.getOccurrenceDetails(next);
      const times = span(details.startDate, details.endDate);
      if (new Date(times.start) > window.to) break;
      if (new Date(times.end) < window.from) continue;
      result.push({ id: `${base.calendarId}\n${base.href}\n${times.start}`, ...base, ...fields(details.item.component), ...times, recurring: true });
    }
  }
  return result;
}

function setText(component: Component, name: string, value: string): void {
  if (value) component.updatePropertyWithValue(name, value);
  else component.removeAllProperties(name);
}

const stamp = (date = new Date()): Time => ICAL.Time.fromJSDate(date, true);

function setTimes(vevent: Component, event: Pick<CalEvent, 'start' | 'end' | 'allDay'>): void {
  vevent.removeAllProperties('dtstart');
  vevent.removeAllProperties('dtend');
  vevent.removeAllProperties('duration');
  const start = new Date(event.start);
  const end = new Date(event.end);
  if (event.allDay) {
    const day = (d: Date) => ICAL.Time.fromData({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), isDate: true });
    vevent.addPropertyWithValue('dtstart', day(start));
    // Das Ende nennt im Kalenderformat den ersten Tag nach dem Termin.
    vevent.addPropertyWithValue('dtend', day(new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1)));
  } else {
    // In Weltzeit geschrieben ist der Zeitpunkt eindeutig, gleich wo und mit welchem Programm er gelesen wird.
    vevent.addPropertyWithValue('dtstart', stamp(start));
    vevent.addPropertyWithValue('dtend', stamp(end > start ? end : start));
  }
}

function setPeople(vevent: Component, event: CalEvent): void {
  vevent.removeAllProperties('attendee');
  vevent.removeAllProperties('organizer');
  if (!event.attendees?.length || !event.organizer) return;
  const organizer = vevent.addPropertyWithValue('organizer', `mailto:${event.organizer.email}`);
  if (event.organizer.name) organizer.setParameter('cn', event.organizer.name);
  for (const attendee of event.attendees) {
    const prop = vevent.addPropertyWithValue('attendee', `mailto:${attendee.email}`);
    if (attendee.name) prop.setParameter('cn', attendee.name);
    prop.setParameter('role', 'REQ-PARTICIPANT');
    prop.setParameter('partstat', PARTSTAT[attendee.status]);
    if (attendee.status === 'needs-action') prop.setParameter('rsvp', 'TRUE');
    // Die Einladungen verschickt FreeLook selbst per Mail. Ohne diese Angabe täte es mancher Server zusätzlich.
    prop.setParameter('schedule-agent', 'CLIENT');
  }
}

function newCalendar(): Component {
  const root = new ICAL.Component(['vcalendar', [], []]);
  root.addPropertyWithValue('version', '2.0');
  root.addPropertyWithValue('prodid', PRODID);
  return root;
}

/**
 * Schreibt einen Termin als Kalenderdatei. Mit „existing“ wird die Fassung vom
 * Server geändert statt neu geschrieben; alles, was FreeLook nicht kennt,
 * bleibt darin stehen.
 */
export function buildEvent(event: CalEvent, existing?: string): string {
  let root: Component;
  let vevent: Component | null = null;
  if (existing) {
    root = parseCalendar(existing);
    vevent = root.getAllSubcomponents('vevent').find((v) => !v.hasProperty('recurrence-id')) || root.getFirstSubcomponent('vevent');
  } else {
    root = newCalendar();
  }
  const changed = !!vevent;
  if (!vevent) {
    vevent = new ICAL.Component('vevent');
    vevent.addPropertyWithValue('uid', event.uid || `${randomUUID()}@freelook`);
    root.addSubcomponent(vevent);
  }
  setText(vevent, 'summary', event.title);
  setText(vevent, 'location', event.location);
  setText(vevent, 'description', event.notes);
  setTimes(vevent, event);
  vevent.removeAllProperties('categories');
  if (event.category && event.category !== 'blue' && CATEGORY_NAMES[event.category]) vevent.addPropertyWithValue('categories', CATEGORY_NAMES[event.category][0]);
  setPeople(vevent, event);
  vevent.updatePropertyWithValue('dtstamp', stamp());
  vevent.updatePropertyWithValue('last-modified', stamp());
  if (changed) vevent.updatePropertyWithValue('sequence', (Number(vevent.getFirstPropertyValue('sequence')) || 0) + 1);
  else vevent.updatePropertyWithValue('sequence', event.sequence || 0);
  return root.toString();
}

// ---- Besprechungsanfragen (iTIP über Mail) ---------------------------------

const METHODS = ['REQUEST', 'CANCEL', 'REPLY'] as const;

/** Liest eine Einladung, Absage oder Antwort aus dem Kalenderteil einer Nachricht; null, wenn kein Termin darin steht. */
export function parseInvite(ics: string): Invite | null {
  let root: Component;
  try {
    root = parseCalendar(ics);
  } catch {
    return null;
  }
  const vevent = root.getAllSubcomponents('vevent').find((v) => !v.hasProperty('recurrence-id')) || root.getFirstSubcomponent('vevent');
  if (!vevent) return null;
  const event = new ICAL.Event(vevent);
  if (!event.startDate) return null;
  const method = text(root, 'method').toUpperCase();
  const { uid, title, location, notes, organizer, attendees } = fields(vevent);
  return {
    method: (METHODS as readonly string[]).includes(method) ? (method as Invite['method']) : 'OTHER',
    uid: uid || '',
    title,
    location,
    notes,
    organizer,
    attendees: attendees || [],
    recurring: event.isRecurring(),
    ...span(event.startDate, event.endDate || event.startDate),
  };
}

const sameMail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Die Antwort auf eine Einladung, wie sie dem Einladenden geschickt wird: der
 * Termin mit seiner Kennung und nur dem Antwortenden als Teilnehmer.
 */
export function buildReply(inviteIcs: string, me: Address, answer: InviteAnswer): string {
  const source = parseCalendar(inviteIcs);
  const root = newCalendar();
  root.addPropertyWithValue('method', 'REPLY');
  for (const original of source.getAllSubcomponents('vevent')) {
    const vevent = new ICAL.Component('vevent');
    for (const name of ['uid', 'sequence', 'recurrence-id', 'dtstart', 'dtend', 'duration', 'summary', 'organizer']) {
      const prop = original.getFirstProperty(name);
      if (prop) vevent.addProperty(ICAL.Property.fromString(prop.toICALString()));
    }
    vevent.addPropertyWithValue('dtstamp', stamp());
    const attendee = vevent.addPropertyWithValue('attendee', `mailto:${me.email}`);
    if (me.name) attendee.setParameter('cn', me.name);
    attendee.setParameter('partstat', PARTSTAT[answer]);
    root.addSubcomponent(vevent);
  }
  return root.toString();
}

/**
 * Die Einladung in der Form, in der sie im eigenen Kalender abgelegt wird:
 * ohne die Angabe METHOD (die gehört nur in die Mail) und mit der eigenen
 * Antwort beim eigenen Eintrag der Teilnehmerliste.
 */
export function inviteForCalendar(inviteIcs: string, myEmail: string, answer: InviteAnswer): string {
  const root = parseCalendar(inviteIcs);
  root.removeAllProperties('method');
  for (const vevent of root.getAllSubcomponents('vevent')) {
    for (const attendee of vevent.getAllProperties('attendee')) {
      if (!sameMail(mailOf(attendee.getFirstValue()), myEmail)) continue;
      attendee.setParameter('partstat', PARTSTAT[answer]);
      attendee.removeParameter('rsvp');
    }
    // Die Antwort ist schon per Mail unterwegs; der Server soll sie nicht ein zweites Mal schicken.
    vevent.getFirstProperty('organizer')?.setParameter('schedule-agent', 'CLIENT');
  }
  return root.toString();
}

/** Der Termin, wie er als Einladung (REQUEST) oder Absage (CANCEL) per Mail an die Teilnehmer geht. */
export function forMail(ics: string, method: 'REQUEST' | 'CANCEL'): string {
  const root = parseCalendar(ics);
  root.updatePropertyWithValue('method', method);
  for (const vevent of root.getAllSubcomponents('vevent')) {
    for (const prop of [...vevent.getAllProperties('attendee'), ...vevent.getAllProperties('organizer')]) prop.removeParameter('schedule-agent');
    if (method === 'CANCEL') {
      vevent.updatePropertyWithValue('status', 'CANCELLED');
      vevent.updatePropertyWithValue('sequence', (Number(vevent.getFirstPropertyValue('sequence')) || 0) + 1);
    }
    // Die eigene Erinnerung gehört nicht in die Einladung; jeder Teilnehmer stellt sich seine selbst.
    vevent.removeAllSubcomponents('valarm');
    vevent.updatePropertyWithValue('dtstamp', stamp());
  }
  return root.toString();
}

/**
 * Trägt die Antwort eines Teilnehmers in den eigenen Termin ein. Liefert die
 * geänderte Kalenderdatei oder null, wenn der Antwortende nicht eingeladen war.
 */
export function applyReply(storedIcs: string, replyIcs: string): string | null {
  const reply = parseCalendar(replyIcs).getFirstSubcomponent('vevent');
  const answer = reply?.getFirstProperty('attendee');
  if (!reply || !answer) return null;
  const email = mailOf(answer.getFirstValue());
  const status = String(answer.getParameter('partstat') || 'NEEDS-ACTION').toUpperCase();
  const root = parseCalendar(storedIcs);
  let found = false;
  for (const vevent of root.getAllSubcomponents('vevent')) {
    for (const attendee of vevent.getAllProperties('attendee')) {
      if (!sameMail(mailOf(attendee.getFirstValue()), email)) continue;
      attendee.setParameter('partstat', status);
      attendee.removeParameter('rsvp');
      found = true;
    }
  }
  return found ? root.toString() : null;
}

/** Wer hat in einer Antwort was geantwortet? */
export function replyOf(replyIcs: string): Attendee | null {
  try {
    const vevent = parseCalendar(replyIcs).getFirstSubcomponent('vevent');
    return (vevent && attendeesOf(vevent)[0]) || null;
  } catch {
    return null;
  }
}

/** Die Kennung des Termins in einer Kalenderdatei. */
export function uidOf(ics: string): string {
  const vevent = parseCalendar(ics).getFirstSubcomponent('vevent');
  return vevent ? text(vevent, 'uid') : '';
}

// ---- Kontakte (vCard) ------------------------------------------------------

/**
 * Löst die Schutzzeichen in einem Textwert auf. Mancher Server schützt auch Strichpunkte,
 * die die Bibliothek beim Lesen dann stehen lässt.
 */
const unescapeCard = (value: string) => value.replace(/\\([\\;,nN])/g, (_whole, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
const leftover = (value: string) => value.replace(/\\([;,])/g, '$1');

const firstText = (value: unknown): string => leftover(Array.isArray(value) ? String(value[0] ?? '') : value == null ? '' : String(value));

/** Liest einen Kontakt aus einer vCard; null, wenn keine darin steht. */
export function parseContact(vcf: string, base: { bookId: string; href: string; etag: string }): Contact | null {
  let card: Component;
  try {
    card = new ICAL.Component(ICAL.parse(vcf));
  } catch {
    return null;
  }
  if (card.name !== 'vcard') return null;
  const structured = card.getFirstPropertyValue('n');
  const fromParts = Array.isArray(structured) ? [firstText(structured[1]), firstText(structured[0])].filter(Boolean).join(' ') : '';
  return {
    id: `${base.bookId}\n${base.href}`,
    ...base,
    name: leftover(text(card, 'fn')) || fromParts,
    email: mailOf(card.getFirstPropertyValue('email')),
    phone: String(card.getFirstPropertyValue('tel') || '').replace(/^tel:/i, ''),
    company: firstText(card.getFirstPropertyValue('org')),
    notes: leftover(text(card, 'note')),
  };
}

// Geschrieben wird eine vCard zeilenweise: Nur die Zeilen der Felder, die
// FreeLook kennt, werden ersetzt; jede andere bleibt Zeichen für Zeichen, wie
// der Server sie geliefert hat. Ein vollständiges Lesen und Neuschreiben würde
// Felder wie das Foto in eine andere Schreibweise bringen.

const escapeCard = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

/** Macht aus gefalteten Zeilen (Fortsetzung beginnt mit Leerzeichen) wieder je eine Zeile pro Feld. */
function unfold(source: string): string[] {
  const lines: string[] = [];
  for (const raw of source.split(/\r?\n/)) {
    if (/^[ \t]/.test(raw) && lines.length) lines[lines.length - 1] += raw.slice(1);
    else if (raw) lines.push(raw);
  }
  return lines;
}

/** Zeilen über 75 Zeichen werden umbrochen, wie es das Format verlangt. */
function fold(line: string): string {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    parts.push(rest.slice(0, 74));
    rest = rest.slice(74);
  }
  parts.push(rest);
  return parts.join('\r\n ');
}

/** Wo in einer Zeile der Wert beginnt: nach dem ersten Doppelpunkt außerhalb von Anführungszeichen. */
function valueStart(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) return i + 1;
  }
  return line.length;
}

/** Der Name des Feldes, ohne Gruppe („item1.EMAIL“) und ohne Zusätze. */
const fieldName = (line: string) => line.slice(0, valueStart(line)).split(/[;:]/, 1)[0].split('.').pop()!.toUpperCase();

/** Teilt einen Wert an den Strichpunkten, die nicht mit einem Rückstrich geschützt sind. */
function splitParts(value: string): string[] {
  const parts = [''];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\' && i + 1 < value.length) parts[parts.length - 1] += value[i] + value[++i];
    else if (value[i] === ';') parts.push('');
    else parts[parts.length - 1] += value[i];
  }
  return parts;
}

/**
 * Schreibt einen Kontakt als vCard. Mit „existing“ wird die Fassung vom Server
 * geändert; weitere Adressen, Nummern, das Foto und alles Übrige bleiben stehen.
 */
export function buildContact(contact: Contact, existing?: string): string {
  const lines = existing ? unfold(existing) : ['BEGIN:VCARD', 'VERSION:3.0', `UID:${randomUUID()}`, 'END:VCARD'];
  const find = (name: string) => lines.findIndex((line) => fieldName(line) === name);
  const insert = (line: string) => {
    const end = lines.findIndex((l) => /^END:VCARD$/i.test(l.trim()));
    lines.splice(end < 0 ? lines.length : end, 0, line);
  };
  /** Setzt den Wert des ersten Feldes mit diesem Namen; seine Zusätze (TYPE=…) bleiben. Ein leerer Wert entfernt es. */
  const set = (name: string, value: string, head = name) => {
    const index = find(name);
    if (!value) {
      if (index >= 0) lines.splice(index, 1);
    } else if (index >= 0) {
      lines[index] = lines[index].slice(0, valueStart(lines[index])) + value;
    } else {
      insert(`${head}:${value}`);
    }
  };

  const name = contact.name.trim() || contact.email.trim();
  const fnIndex = find('FN');
  const before = fnIndex >= 0 ? unescapeCard(lines[fnIndex].slice(valueStart(lines[fnIndex]))) : null;
  set('FN', escapeCard(name));
  // Die Bestandteile des Namens werden nur neu gesetzt, wenn sich der Name geändert hat; sonst bleibt etwa ein Titel erhalten.
  if (before !== name || find('N') < 0) {
    // Der letzte Teil gilt als Nachname. Das trifft nicht jeden Namen, ist aber die übliche Annahme.
    const parts = contact.name.trim().split(/\s+/).filter(Boolean);
    const family = parts.length > 1 ? parts[parts.length - 1] : '';
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
    set('N', `${escapeCard(family)};${escapeCard(given)};;;`);
  }
  set('EMAIL', escapeCard(contact.email.trim()), 'EMAIL;TYPE=INTERNET');
  set('TEL', escapeCard(contact.phone.trim()));
  set('NOTE', escapeCard(contact.notes));
  const orgIndex = find('ORG');
  const units = orgIndex >= 0 ? splitParts(lines[orgIndex].slice(valueStart(lines[orgIndex]))).slice(1) : [];
  set('ORG', contact.company.trim() ? [escapeCard(contact.company.trim()), ...units].join(';') : '');
  set('REV', new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''));
  return lines.map(fold).join('\r\n') + '\r\n';
}
