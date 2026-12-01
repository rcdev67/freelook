// Übernimmt Nachrichten aus einem Konto in ein anderes, Ordner für Ordner.
//
// Gedacht für den Umzug: Das alte Postfach wird als weiteres Konto
// eingerichtet, und von dort wandern die gewählten Ordner ins neue. Kopiert
// wird die Nachricht, wie sie auf dem Server liegt, samt Datum und
// Kennzeichen; das alte Postfach bleibt unverändert.
//
// Ein abgebrochener Lauf lässt sich wiederholen: Was im Ziel schon liegt
// (erkannt an der Message-ID), wird übersprungen.

import type { Folder, ImportProgress, ImportRequest, ImportSummary } from '../src/backend/types';
import type { MailClient } from './client';
import { t } from './i18n';

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

export async function runImport(
  source: MailClient,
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
  const lists = new Map<string, Awaited<ReturnType<MailClient['listForImport']>>>();
  let total = 0;
  for (const folder of chosen) {
    const list = await source.listForImport(folder.id);
    lists.set(folder.id, list);
    total += list.length;
  }

  let done = 0;
  const report = (folder: string) => onProgress({ folder, done, total, copied: summary.copied, skipped: summary.skipped, failed: summary.failed });

  for (const folder of chosen) {
    if (cancelled()) break;
    const items = lists.get(folder.id) || [];
    let targetId: string;
    try {
      targetId = await ensure(folder);
    } catch (err) {
      summary.failed += items.length;
      done += items.length;
      summary.errors.push(`${folder.name}: ${(err as Error).message}`);
      report(folder.name);
      continue;
    }
    const present = new Set(request.skipExisting ? (await target.listForImport(targetId)).map((i) => i.messageId).filter(Boolean) : []);
    report(folder.name);
    for (const item of items) {
      if (cancelled()) break;
      if (item.messageId && present.has(item.messageId)) {
        summary.skipped++;
      } else {
        try {
          await target.appendRaw(targetId, await source.raw(item.id));
          summary.copied++;
          if (item.messageId) present.add(item.messageId);
        } catch (err) {
          summary.failed++;
          // Wenige Meldungen genügen, um die Ursache zu sehen; tausend gleiche helfen niemandem.
          if (summary.errors.length < 20) summary.errors.push(`${folder.name}: ${(err as Error).message}`);
        }
      }
      done++;
      report(folder.name);
    }
  }
  summary.cancelled = cancelled();
  return summary;
}
