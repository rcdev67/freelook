import { useEffect, useRef, useState } from 'react';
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
 * Übernimmt alte Post in ein Konto. Die Quelle ist eine Exportdatei aus dem
 * bisherigen Mail-Programm: eine Outlook-Datendatei, mbox-Dateien oder
 * einzelne .eml-Dateien. FreeLook lädt die Nachrichten daraus in das Postfach
 * auf dem Server; die Datei bleibt unverändert.
 */
export function ImportDialog(props: {
  accounts: AccountInfo[];
  /** Das Konto, in das importiert wird, wenn der Dialog aufgeht. */
  targetId: string | null;
  /** Der Fortschritt des laufenden Imports, wie ihn der Hauptprozess meldet. */
  progress: ImportProgress | null;
  onRunning: (running: boolean) => void;
  onDone: (targetAccountId: string) => void;
  onClose: () => void;
}) {
  const { accounts } = props;
  const [target, setTarget] = useState(accounts.find((a) => a.id === props.targetId)?.id || accounts[0]?.id || '');
  /** Die geöffnete Exportdatei, solange der Dialog offen ist. */
  const [opened, setOpened] = useState<{ token: string; name: string; folders: Folder[] } | null>(null);
  const token = useRef<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [help, setHelp] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [skipExisting, setSkipExisting] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'done'>('setup');
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [error, setError] = useState('');

  // Die Datei wird mit dem Dialog wieder geschlossen.
  useEffect(() => () => {
    if (token.current) void backend.closeImportSource(token.current);
  }, []);

  const close = () => {
    if (token.current) void backend.closeImportSource(token.current);
    token.current = null;
    setOpened(null);
  };

  const open = async (mode: 'files' | 'folder') => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      const result = await backend.openImportFiles(mode);
      if (!result) return;
      close();
      token.current = result.token;
      setOpened(result);
      setChosen(suggested(result.folders));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const folders = opened?.folders || [];
  const total = folders.filter((f) => chosen.has(f.id)).reduce((sum, f) => sum + f.total, 0);
  const ready = !!target && !!opened && chosen.size > 0;

  const start = async () => {
    if (!ready || !opened) return;
    setPhase('running');
    setError('');
    props.onRunning(true);
    try {
      const result = await backend.startImport({ sourceToken: opened.token, targetAccountId: target, folderIds: [...chosen], skipExisting });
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
  const targetAccount = accounts.find((a) => a.id === target);

  return (
    <Modal
      title={t('Alte Mails importieren')}
      width={640}
      // Während des Kopierens schließt weder Esc noch ein Klick daneben den Dialog; dafür gibt es „Abbrechen“.
      onClose={phase === 'running' ? () => undefined : props.onClose}
      footer={
        phase === 'setup' ? (
          <>
            <button className="button is-primary" onClick={start} disabled={!ready}>{t('Importieren')}</button>
            <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
          </>
        ) : phase === 'running' ? (
          <button className="button" onClick={() => void backend.cancelImport()}>{t('Abbrechen')}</button>
        ) : (
          <button className="button is-primary" onClick={props.onClose}>{t('Schließen')}</button>
        )
      }
    >
      {phase === 'setup' && (
        <>
          <p className="modal-text">
            {t('Alles, was im Postfach auf dem Mailserver liegt, zeigt FreeLook von selbst an. Ein Import ist nur für Post nötig, die nicht mehr auf dem Server liegt, sondern in Ihrem bisherigen Mail-Programm gespeichert ist. Exportieren Sie sie dort in eine Datei; FreeLook lädt sie von dort in dieses Konto.')}
          </p>
          <label className="field">
            <span>{t('Importieren in')}</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>

          <div className="import-source">
            <button className="button" onClick={() => void open('files')} disabled={opening}><Icon name="file" size={14} /> {t('Exportdatei wählen …')}</button>
            <button className="button" onClick={() => void open('folder')} disabled={opening}><Icon name="folder" size={14} /> {t('Ordner mit .eml-Dateien wählen …')}</button>
          </div>
          {opened && (
            <div className="account-status">
              <Icon name="check" size={14} />
              <span>{t('Geöffnet: {name}', { name: opened.name })}</span>
            </div>
          )}
          {opening && <p className="modal-text">{t('Die Datei wird gelesen …')}</p>}

          <div className="account-links">
            <button onClick={() => setHelp((h) => !h)}><Icon name={help ? 'chevronDown' : 'chevronRight'} size={12} /> {t('So erstellen Sie die Exportdatei')}</button>
          </div>
          {help && (
            <ul className="account-help">
              <li>{t('Outlook: Datei → Öffnen und Exportieren → Importieren/Exportieren → „In Datei exportieren“ → „Outlook-Datendatei (.pst)“. Das Postfach wählen, „Unterordner einbeziehen“ anhaken und die Datei speichern. Ein Kennwort für die Datei ist nicht nötig.')}</li>
              <li>{t('Thunderbird: Die Ordner liegen als Dateien ohne Endung (Inbox, Sent …) im Profilordner unter „Mail“ oder „ImapMail“; Hilfe → Informationen zur Fehlerbehebung → Profilordner öffnen. Wählen Sie diese Dateien direkt; es können mehrere auf einmal sein.')}</li>
              <li>{t('Apple Mail: Postfach wählen → Postfach → „Postfach exportieren“. Gewählt wird danach die Datei „mbox“ im exportierten Ordner.')}</li>
              <li>{t('Andere Programme und Anbieter: Jeder Export als mbox oder als einzelne .eml-Dateien lässt sich einlesen, auch der von Google Takeout.')}</li>
            </ul>
          )}

          {opened && (
            <>
              <div className="import-heading">
                <span>{t('Ordner in der Exportdatei')}</span>
                <button onClick={() => setChosen(new Set(folders.map((f) => f.id)))}>{t('Alle')}</button>
                <button onClick={() => setChosen(new Set())}>{t('Keine')}</button>
              </div>
              <div className="import-folders">
                {flat(folders).map(({ folder, depth }) => (
                  <label key={folder.id} style={{ paddingLeft: 8 + depth * 18 }}>
                    <input type="checkbox" checked={chosen.has(folder.id)} onChange={() => toggle(folder.id)} />
                    <span>{folderName(folder)}</span>
                    <small>{folder.total}</small>
                  </label>
                ))}
              </div>
              <label className="field is-check import-option">
                <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
                <span>{t('Nachrichten überspringen, die im Postfach schon liegen')}</span>
              </label>
              <p className="modal-text">
                {t('{count} Einträge sind gewählt. Standardordner wie Posteingang und Gesendete Elemente landen im entsprechenden Ordner des Postfachs; alle anderen werden dort mit demselben Namen angelegt.', { count: total })}
              </p>
            </>
          )}
          {error && <p className="modal-error">{error}</p>}
        </>
      )}

      {phase === 'running' && (
        <>
          <p className="modal-text">{t('Die Nachrichten werden in das Postfach geladen. Sie können währenddessen weiterarbeiten; lassen Sie FreeLook aber geöffnet.')}</p>
          <div className="import-bar"><div style={{ width: `${percent}%` }} /></div>
          <p className="modal-text">
            {progress
              ? t('{done} von {total} · Ordner „{folder}“ · {copied} importiert, {skipped} übersprungen, {failed} gescheitert', { ...progress })
              : t('Die Ordner werden gezählt …')}
          </p>
        </>
      )}

      {phase === 'done' && summary && (
        <>
          <p className="modal-text">
            {summary.cancelled
              ? t('Der Import wurde abgebrochen. Ein neuer Lauf überspringt, was schon importiert ist.')
              : t('Der Import nach {email} ist abgeschlossen.', { email: targetAccount?.email || '' })}
          </p>
          <dl className="import-result">
            <dt>{t('Importiert')}</dt><dd>{summary.copied}</dd>
            <dt>{t('Übersprungen')}</dt><dd>{summary.skipped}</dd>
            <dt>{t('Gescheitert')}</dt><dd>{summary.failed}</dd>
          </dl>
          {summary.errors.length > 0 && (
            <div className="modal-error">
              {summary.errors.map((line, i) => <div key={i}>{line}</div>)}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
