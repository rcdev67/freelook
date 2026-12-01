// Farbkategorien für Nachrichten.
//
// Auf dem Server sind sie Schlüsselwörter der Nachricht. Benutzt werden
// $label1 bis $label5, weil Thunderbird dieselben verwendet: Eine dort
// vergebene Markierung erscheint in FreeLook und umgekehrt.

export interface MailCategory {
  /** Das Schlüsselwort auf dem Server. */
  id: string;
  color: string;
  /** Der deutsche Name; die Oberfläche übersetzt ihn. */
  name: string;
}

export const MAIL_CATEGORIES: MailCategory[] = [
  { id: '$label1', color: '#c50f1f', name: 'Rote Kategorie' },
  { id: '$label2', color: '#ca5010', name: 'Orange Kategorie' },
  { id: '$label3', color: '#498205', name: 'Grüne Kategorie' },
  { id: '$label4', color: '#0f6cbd', name: 'Blaue Kategorie' },
  { id: '$label5', color: '#8764b8', name: 'Lila Kategorie' },
];

const KNOWN = new Set(MAIL_CATEGORIES.map((c) => c.id));

/** Liest aus den Schlüsselwörtern einer Nachricht die Kategorien heraus. Server geben die Schreibweise nicht immer unverändert zurück. */
export const categoriesOf = (keywords: Iterable<string>): string[] =>
  [...keywords].map((k) => k.toLowerCase()).filter((k) => KNOWN.has(k)).sort();
