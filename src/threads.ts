// Macht aus den geladenen Nachrichten die Zeilen der Nachrichtenliste.
// In der Unterhaltungsansicht stehen Nachrichten eines Verlaufs zusammen:
// die neueste als Kopf, die übrigen eingerückt darunter, sobald der Verlauf
// aufgeklappt ist.

import type { MessageSummary } from './backend/types';

export interface ListRow {
  item: MessageSummary;
  /** 0: eigene Zeile oder Kopf einer Unterhaltung; 1: eingerückt darunter. */
  depth: 0 | 1;
  /** Zahl der Nachrichten der Unterhaltung, soweit sie geladen sind. */
  count: number;
  thread: string;
  expanded: boolean;
}

export function buildRows(items: MessageSummary[], conversations: boolean, expanded: Set<string>): ListRow[] {
  if (!conversations) return items.map((item) => ({ item, depth: 0, count: 1, thread: item.threadId, expanded: false }));
  // Die Liste kommt mit den neuesten zuerst; die erste Nachricht eines Verlaufs ist deshalb sein Kopf.
  const threads = new Map<string, MessageSummary[]>();
  for (const item of items) threads.set(item.threadId, [...(threads.get(item.threadId) || []), item]);
  const rows: ListRow[] = [];
  for (const [thread, members] of threads) {
    const open = expanded.has(thread) && members.length > 1;
    rows.push({ item: members[0], depth: 0, count: members.length, thread, expanded: open });
    if (open) for (const item of members.slice(1)) rows.push({ item, depth: 1, count: members.length, thread, expanded: true });
  }
  return rows;
}
