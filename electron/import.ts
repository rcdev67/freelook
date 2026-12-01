// Übernimmt alte Post in ein Konto, Ordner für Ordner.
//
// Die Quelle ist eine Exportdatei aus einem anderen Mail-Programm (siehe
// files.ts). Kopiert wird jede Nachricht mit Datum und Kennzeichen; die Quelle
// bleibt unverändert.
//
// Ein abgebrochener Lauf lässt sich wiederholen: Was im Ziel schon liegt
// (erkannt an der Message-ID), wird übersprungen.

import type { Folder, ImportProgress, ImportRequest, ImportSummary, RawMessage } from '../src/backend/types';
import type { MailClient } from './client';
import { t } from './i18n';

export interface ImportItem {
  /** Die Message-ID ohne spitze Klammern; leer, wenn die Nachricht keine hat. */
  messageId: string;
  /** Liest die Nachricht. Wird nur aufgerufen, wenn sie wirklich übernommen wird. */
  load(): Promise<RawMessage>;
}

/** Woher die Post kommt: ein Baum von Ordnern mit ihren Nachrichten. */
export interface ImportSource {
  folders(): Promise<Folder[]>;
  count(folderId: string): Promise<number>;
  items(folderId: string): AsyncIterable<ImportItem>;
  close(): void;
}

/** Ein Postfach als Quelle. Der Import selbst benutzt das nicht mehr; die Prüfung des Kopierens stützt sich darauf. */
export function mailboxSource(client: MailClient): ImportSource {
  return {
    folders: () => client.folders(),
    count: async (folderId) => (await client.listForImport(folderId)).length,
    async *items(folderId) {
      for (const item of await client.listForImport(folderId)) yield { messageId: item.messageId, load: () => client.raw(item.id) };
    },
    close: () => undefined,
  };
}

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

export async function runImport(
  source: ImportSource,
  target: MailClient,
  request: ImportRequest,
  onProgress: (progress: ImportProgress) => void,
  cancelled: () => boolean,
): Promise<ImportSummary> {
  const sourceFolders = await source.folders();
  let targetFolders = await target.folders();
  const chosen = request.folderIds.map((id) => sourceFolders.find((f) => f.id === id)).filter((f): f is Folder => !!f);
  const summary: ImportSummary = { copied: 0, skipped: 0, failed: 0, cancelled: false, errors: [] };

  /**
   * Findet den Ordner im Ziel, in den ein Ordner der Quelle gehört, und legt
   * ihn an, wenn es ihn nicht gibt. Standardordner (Posteingang, Gesendet …)
   * landen im entsprechenden Standardordner des Ziels, gleich wie er dort
   * heißt; alle anderen behalten Namen und Platz im Baum.
   */
  const resolved = new Map<string, string>();
  const ensure = async (folder: Folder): Promise<string> => {
    const known = resolved.get(folder.id);
    if (known) return known;
    const byRole = folder.role ? targetFolders.find((f) => f.role === folder.role) : undefined;
    let id = byRole?.id;
    if (!id) {
      const parent = folder.parentId ? sourceFolders.find((f) => f.id === folder.parentId) : undefined;
      const parentId = parent ? await ensure(parent) : null;
      const find = () => targetFolders.find((f) => (f.parentId || null) === parentId && sameName(f.name, folder.name))?.id;
      id = find();
      if (!id) {
        await target.createFolder(folder.name, parentId);
        targetFolders = await target.folders();
        id = find();
      }
      if (!id) throw new Error(t('Der Ordner „{name}“ ließ sich im Zielpostfach nicht anlegen.', { name: folder.name }));
    }
    resolved.set(folder.id, id);
    return id;
  };

  // Erst zählen, damit der Fortschritt von Anfang an eine Gesamtzahl hat.
  const counts = new Map<string, number>();
  let total = 0;
  for (const folder of chosen) {
    const count = await source.count(folder.id);
    counts.set(folder.id, count);
    total += count;
  }

  let done = 0;
  const report = (folder: string) => onProgress({ folder, done, total, copied: summary.copied, skipped: summary.skipped, failed: summary.failed });

  for (const folder of chosen) {
    if (cancelled()) break;
    const expected = counts.get(folder.id) || 0;
    let targetId: string;
    try {
      targetId = await ensure(folder);
    } catch (err) {
      summary.failed += expected;
      done += expected;
      summary.errors.push(`${folder.name}: ${(err as Error).message}`);
      report(folder.name);
      continue;
    }
    const present = new Set(request.skipExisting ? (await target.listForImport(targetId)).map((i) => i.messageId).filter(Boolean) : []);
    report(folder.name);
    let handled = 0;
    for await (const item of source.items(folder.id)) {
      if (cancelled()) break;
      if (item.messageId && present.has(item.messageId)) {
        summary.skipped++;
      } else {
        try {
          await target.appendRaw(targetId, await item.load());
          summary.copied++;
          if (item.messageId) present.add(item.messageId);
        } catch (err) {
          summary.failed++;
          // Wenige Meldungen genügen, um die Ursache zu sehen; tausend gleiche helfen niemandem.
          if (summary.errors.length < 20) summary.errors.push(`${folder.name}: ${(err as Error).message}`);
        }
      }
      handled++;
      done++;
      report(folder.name);
    }
    // Die gezählte Zahl kann Einträge enthalten, die keine Nachrichten sind (Termine in einer Outlook-Datei);
    // der Fortschritt soll trotzdem bei hundert Prozent ankommen.
    if (!cancelled() && handled < expected) {
      done += expected - handled;
      report(folder.name);
    }
  }
  summary.cancelled = cancelled();
  return summary;
}
