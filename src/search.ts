// Zerlegt die Eingabe im Suchfeld in Freitext und Filter. Oberfläche,
// Hauptprozess und Beispieldaten benutzen dieselbe Zerlegung, damit eine
// Suche überall dasselbe bedeutet.
//
// Filter stehen als „Schlüssel:Wert“, deutsch oder englisch, der Wert bei
// Bedarf in Anführungszeichen:
//   von:miriam   an:"Sabine Roth"   betreff:angebot   ist:ungelesen   ist:gekennzeichnet

export interface SearchQuery {
  /** Der Rest der Eingabe; gesucht wird er in Absender, Betreff und Text. */
  text: string;
  from?: string;
  to?: string;
  subject?: string;
  unread?: boolean;
  flagged?: boolean;
}

const KEYS: Record<string, 'from' | 'to' | 'subject' | 'is'> = {
  von: 'from', from: 'from',
  an: 'to', to: 'to',
  betreff: 'subject', subject: 'subject',
  ist: 'is', is: 'is',
};

const STATES: Record<string, 'unread' | 'flagged'> = {
  ungelesen: 'unread', unread: 'unread',
  gekennzeichnet: 'flagged', flagged: 'flagged',
};

export function parseSearch(input: string): SearchQuery {
  const query: SearchQuery = { text: '' };
  const rest: string[] = [];
  // Ein Baustein ist ein Wort, ein Text in Anführungszeichen oder Schlüssel:Wert.
  const pattern = /(\p{L}+):(?:"([^"]*)"|(\S+))|"([^"]*)"|(\S+)/gu;
  for (const match of input.matchAll(pattern)) {
    const key = match[1] ? KEYS[match[1].toLowerCase()] : undefined;
    const value = (match[2] ?? match[3] ?? '').trim();
    if (key === 'is' && STATES[value.toLowerCase()]) query[STATES[value.toLowerCase()]] = true;
    else if (key && key !== 'is' && value) query[key] = value;
    // Ein unbekannter Schlüssel ist gewöhnlicher Text, etwa eine Uhrzeit „12:30“.
    else rest.push(match[4] ?? match[5] ?? match[0]);
  }
  query.text = rest.join(' ').trim();
  return query;
}

/** Trifft die Suche auf eine Nachricht zu? Für Daten, die schon im Speicher liegen. */
export function matchesSearch(
  query: SearchQuery,
  message: { from: { name?: string; email: string }[]; to: { name?: string; email: string }[]; subject: string; seen: boolean; flagged: boolean },
  body: string,
): boolean {
  const people = (list: { name?: string; email: string }[]) => list.map((a) => `${a.name || ''} ${a.email}`).join(' ').toLowerCase();
  const has = (haystack: string, needle: string | undefined) => !needle || haystack.includes(needle.toLowerCase());
  if (query.unread && message.seen) return false;
  if (query.flagged && !message.flagged) return false;
  if (!has(people(message.from), query.from)) return false;
  if (!has(people(message.to), query.to)) return false;
  if (!has(message.subject.toLowerCase(), query.subject)) return false;
  return has(`${people(message.from)} ${message.subject} ${body}`.toLowerCase(), query.text);
}

export interface Sortable {
  from: { name?: string; email: string }[];
  subject: string;
  size: number;
  receivedAt: string;
}

/** Betreff ohne die Vorsätze von Antworten und Weiterleitungen, damit ein Verlauf beisammensteht. */
export const subjectKey = (subject: string) => subject.replace(/^(\s*(re|aw|wg|fw|fwd)\s*:\s*)+/i, '').trim().toLowerCase();

export const senderKey = (m: Sortable) => (m.from[0]?.name || m.from[0]?.email || '').toLowerCase();

/** Vergleichsfunktion für eine Reihenfolge; bei Gleichstand entscheidet das Datum, neueste zuerst. */
export function compareMessages(sort: { by: 'date' | 'from' | 'subject' | 'size'; ascending: boolean } | undefined) {
  const by = sort?.by || 'date';
  const direction = (sort ? sort.ascending : false) ? 1 : -1;
  return (a: Sortable, b: Sortable): number => {
    let result = 0;
    if (by === 'from') result = senderKey(a).localeCompare(senderKey(b), 'de');
    else if (by === 'subject') result = subjectKey(a.subject).localeCompare(subjectKey(b.subject), 'de');
    else if (by === 'size') result = a.size - b.size;
    else result = a.receivedAt.localeCompare(b.receivedAt);
    return result ? result * direction : b.receivedAt.localeCompare(a.receivedAt);
  };
}
