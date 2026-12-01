// Regeln für eingehende Post. Sie laufen im Programm, nicht auf dem Server:
// FreeLook wendet sie an, sobald es neue Nachrichten im Posteingang sieht.
// Ist das Programm geschlossen, bleibt die Post unsortiert liegen, bis es
// wieder läuft.

import type { MessageSummary } from './backend/types';

export type RuleAction = 'move' | 'read' | 'flag' | 'category' | 'delete';

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  accountId: string;
  /** Bedingungen: Der Text muss enthalten sein; leere Felder zählen nicht. Alle ausgefüllten müssen zutreffen. */
  from: string;
  to: string;
  subject: string;
  action: RuleAction;
  /** Zielordner für „verschieben“. */
  folderId: string;
  /** Kategorie für „kategorisieren“. */
  category: string;
}

const people = (list: { name?: string; email: string }[]) => list.map((a) => `${a.name || ''} ${a.email}`).join(' ').toLowerCase();

/** Eine Regel ohne Bedingung trifft auf nichts zu; sonst würde sie den ganzen Posteingang erfassen. */
export function matchesRule(rule: Rule, message: MessageSummary): boolean {
  const conditions: [string, string][] = [
    [rule.from, people(message.from)],
    [rule.to, people(message.to)],
    [rule.subject, message.subject.toLowerCase()],
  ];
  const filled = conditions.filter(([wanted]) => wanted.trim());
  return filled.length > 0 && filled.every(([wanted, text]) => text.includes(wanted.trim().toLowerCase()));
}

export interface RulePlan {
  moves: Map<string, string[]>;
  categories: Map<string, string[]>;
  read: string[];
  flag: string[];
  remove: string[];
  count: number;
}

/** Legt fest, was mit welchen Nachrichten geschieht. Für jede Nachricht gilt die erste zutreffende Regel. */
export function planRules(rules: Rule[], accountId: string, messages: MessageSummary[]): RulePlan {
  const active = rules.filter((r) => r.enabled && r.accountId === accountId);
  const plan: RulePlan = { moves: new Map(), categories: new Map(), read: [], flag: [], remove: [], count: 0 };
  const add = (map: Map<string, string[]>, key: string, id: string) => map.set(key, [...(map.get(key) || []), id]);
  for (const message of messages) {
    const rule = active.find((r) => matchesRule(r, message));
    if (!rule) continue;
    if (rule.action === 'move' && rule.folderId && !message.folderIds.includes(rule.folderId)) add(plan.moves, rule.folderId, message.id);
    else if (rule.action === 'category' && rule.category && !message.categories.includes(rule.category)) add(plan.categories, rule.category, message.id);
    else if (rule.action === 'read' && !message.seen) plan.read.push(message.id);
    else if (rule.action === 'flag' && !message.flagged) plan.flag.push(message.id);
    else if (rule.action === 'delete') plan.remove.push(message.id);
    else continue;
    plan.count++;
  }
  return plan;
}
