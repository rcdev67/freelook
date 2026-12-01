import { useEffect, useState } from 'react';
import { backend } from '../backend';
import type { AccountInfo, Folder, ImportProgress, ImportSummary } from '../backend/types';
import { t } from '../i18n';
import { Icon } from '../icons';
import { childrenOf, folderName } from '../util';
import { Modal } from './Dialogs';

const flat = (all: Folder[], parentId: string | null = null, depth = 0): { folder: Folder; depth: number }[] =>
  childrenOf(all, parentId).flatMap((f) => [{ folder: f, depth }, ...flat(all, f.id, depth + 1)]);

/** Papierkorb und Junk werden nicht vorgeschlagen; wer sie mitnehmen will, hakt sie an. */
const suggested = (folders: Folder[]) => new Set(folders.filter((f) => f.role !== 'trash' && f.role !== 'junk').map((f) => f.id));

/**
 * Übernimmt die Post eines anderen Kontos: Das alte Postfach wird zuerst als
 * weiteres Konto eingerichtet, dann kopiert FreeLook die gewählten Ordner.
 */
export function ImportDialog(props: {
  accounts: AccountInfo[];
  folders: Record<string, Folder[]>;
  /** Das Konto, in das übernommen wird, wenn der Dialog aufgeht. */
  targetId: string | null;
  /** Der Fortschritt des laufenden Imports, wie ihn der Hauptprozess meldet. */
  progress: ImportProgress | null;
  onRunning: (running: boolean) => void;
  onDone: (targetAccountId: string) => void;
  onAddAccount: () => void;
  onClose: () => void;
}) {
  const { accounts } = props;
  const initialTarget = accounts.find((a) => a.id === props.targetId)?.id || accounts[0]?.id || '';
  const [target, setTarget] = useState(initialTarget);
  const [source, setSource] = useState(accounts.find((a) => a.id !== initialTarget)?.id || '');
  const sourceFolders = props.folders[source] || [];
  const [chosen, setChosen] = useState<Set<string>>(suggested(sourceFolders));
  const [skipExisting, setSkipExisting] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'done'>('setup');
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [error, setError] = useState('');

  // Wechselt die Quelle, gilt wieder der Vorschlag für deren Ordner.
  useEffect(() => {
    setChosen(suggested(props.folders[source] || []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const total = sourceFolders.filter((f) => chosen.has(f.id)).reduce((sum, f) => sum + f.total, 0);
  const ready = !!source && !!target && source !== target && chosen.size > 0;

  const start = async () => {
    if (!ready) return;
    setPhase('running');
    setError('');
    props.onRunning(true);
    try {
      const result = await backend.startImport({ sourceAccountId: source, targetAccountId: target, folderIds: [...chosen], skipExisting });
      setSummary(result);
      setPhase('done');
      props.onDone(target);
    } catch (e) {
      setError((e as Error).message);
      setPhase('setup');
    } finally {
      props.onRunning(false);
    }
  };

  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const progress = props.progress;
  const percent = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Modal
      title={t('Postfach übernehmen')}
      width={600}
      // Während des Kopierens schließt weder Esc noch ein Klick daneben den Dialog; dafür gibt es „Abbrechen“.
      onClose={phase === 'running' ? () => undefined : props.onClose}
      footer={
        phase === 'setup' ? (
          <>
            <button className="button is-primary" onClick={start} disabled={!ready}>{t('Übernehmen')}</button>
            <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
          </>
        ) : phase === 'running' ? (
          <button className="button" onClick={() => void backend.cancelImport()}>{t('Abbrechen')}</button>
        ) : (
          <button className="button is-primary" onClick={props.onClose}>{t('Schließen')}</button>
        )
      }
    >
      {accounts.length < 2 ? (
        <>
          <p className="modal-text">
            {t('Um die Post eines anderen Postfachs zu übernehmen, richten Sie das alte Postfach zuerst als weiteres Konto ein. Danach kopiert FreeLook die gewünschten Ordner in Ihr neues Postfach.')}
          </p>
          <button className="button is-primary" onClick={props.onAddAccount}><Icon name="plus" size={14} /> {t('Konto hinzufügen')}</button>
        </>
      ) : phase === 'setup' ? (
        <>
          <p className="modal-text">
            {t('FreeLook kopiert die gewählten Ordner mit allen Nachrichten, samt Datum, Gelesen-Status und Kennzeichnung. Das alte Postfach bleibt unverändert.')}
          </p>
          <label className="field">
            <span>{t('Von (alt)')}</span>
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              {accounts.filter((a) => a.id !== target).map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('Nach (neu)')}</span>
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                if (e.target.value === source) setSource(accounts.find((a) => a.id !== e.target.value)?.id || '');
              }}
            >
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>
          <div className="import-heading">
            <span>{t('Ordner des alten Postfachs')}</span>
            <button onClick={() => setChosen(new Set(sourceFolders.map((f) => f.id)))}>{t('Alle')}</button>
            <button onClick={() => setChosen(new Set())}>{t('Keine')}</button>
          </div>
          <div className="import-folders">
            {flat(sourceFolders).map(({ folder, depth }) => (
              <label key={folder.id} style={{ paddingLeft: 8 + depth * 18 }}>
                <input type="checkbox" checked={chosen.has(folder.id)} onChange={() => toggle(folder.id)} />
                <span>{folderName(folder)}</span>
                <small>{folder.total}</small>
              </label>
            ))}
            {sourceFolders.length === 0 && <div className="list-note">{t('Die Ordner dieses Kontos sind noch nicht geladen.')}</div>}
          </div>
          <label className="field is-check import-option">
            <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
            <span>{t('Nachrichten überspringen, die im neuen Postfach schon liegen')}</span>
          </label>
          <p className="modal-text">
            {t('{count} Nachrichten sind gewählt. Standardordner wie Posteingang und Gesendete Elemente landen im entsprechenden Ordner des neuen Postfachs; alle anderen werden dort mit demselben Namen angelegt.', { count: total })}
          </p>
          {error && <p className="modal-error">{error}</p>}
        </>
      ) : phase === 'running' ? (
        <>
          <p className="modal-text">{t('Die Nachrichten werden kopiert. Sie können währenddessen weiterarbeiten; lassen Sie FreeLook aber geöffnet.')}</p>
          <div className="import-bar"><div style={{ width: `${percent}%` }} /></div>
          <p className="modal-text">
            {progress
              ? t('{done} von {total} · Ordner „{folder}“ · {copied} kopiert, {skipped} übersprungen, {failed} gescheitert', { ...progress })
              : t('Die Ordner werden gezählt …')}
          </p>
        </>
      ) : (
        summary && (
          <>
            <p className="modal-text">
              {summary.cancelled ? t('Der Import wurde abgebrochen. Ein neuer Lauf überspringt, was schon kopiert ist.') : t('Der Import ist abgeschlossen.')}
            </p>
            <dl className="import-result">
              <dt>{t('Kopiert')}</dt><dd>{summary.copied}</dd>
              <dt>{t('Übersprungen')}</dt><dd>{summary.skipped}</dd>
              <dt>{t('Gescheitert')}</dt><dd>{summary.failed}</dd>
            </dl>
            {summary.errors.length > 0 && (
              <div className="modal-error">
                {summary.errors.map((line, i) => <div key={i}>{line}</div>)}
              </div>
            )}
          </>
        )
      )}
    </Modal>
  );
}
