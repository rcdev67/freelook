import { useEffect, useRef, useState } from 'react';
import { backend } from '../backend';
import type { AccountInfo, Discovery, Folder, ImportProgress, ImportSummary, ServerEndpoint } from '../backend/types';
import { t } from '../i18n';
import { Icon } from '../icons';
import { childrenOf, folderName, validEmail } from '../util';
import { Modal } from './Dialogs';

type Security = ServerEndpoint['security'];

const flat = (all: Folder[], parentId: string | null = null, depth = 0): { folder: Folder; depth: number }[] =>
  childrenOf(all, parentId).flatMap((f) => [{ folder: f, depth }, ...flat(all, f.id, depth + 1)]);

/** Papierkorb und Junk werden nicht vorgeschlagen; wer sie mitnehmen will, hakt sie an. */
const suggested = (folders: Folder[]) => new Set(folders.filter((f) => f.role !== 'trash' && f.role !== 'junk').map((f) => f.id));

/**
 * Übernimmt alte Post in ein Konto. Das alte Postfach wird hier mit Adresse
 * und Kennwort angegeben und nur für den Import verbunden; es wird kein Konto
 * in FreeLook daraus. Wer das alte Postfach ohnehin als Konto eingerichtet
 * hat, kann stattdessen dieses wählen.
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
  onClose: () => void;
}) {
  const { accounts } = props;
  const [target, setTarget] = useState(accounts.find((a) => a.id === props.targetId)?.id || accounts[0]?.id || '');
  const others = accounts.filter((a) => a.id !== target);
  /** Woher die alte Post kommt: aus einem Postfach, das hier angegeben wird, oder aus einem vorhandenen Konto. */
  const [mode, setMode] = useState<'other' | 'account'>('other');
  const [existing, setExisting] = useState(others[0]?.id || '');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [found, setFound] = useState<Discovery | null>(null);
  const [manual, setManual] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('993');
  const [security, setSecurity] = useState<Security>('tls');
  const [username, setUsername] = useState('');
  const [connecting, setConnecting] = useState(false);
  /** Die Verbindung zum alten Postfach, solange der Dialog offen ist. */
  const [connected, setConnected] = useState<{ token: string; folders: Folder[] } | null>(null);
  const token = useRef<string | null>(null);

  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [skipExisting, setSkipExisting] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'done'>('setup');
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [error, setError] = useState('');

  const address = email.trim();
  const sourceFolders = mode === 'other' ? connected?.folders || [] : props.folders[existing] || [];

  // Die Verbindung zum alten Postfach endet mit dem Dialog.
  useEffect(() => () => {
    if (token.current) void backend.closeImportSource(token.current);
  }, []);

  // Sobald die Adresse vollständig aussieht, nach Hinweisen zum Anbieter sehen (App-Passwort und Ähnliches).
  useEffect(() => {
    setFound(null);
    if (!validEmail(address)) return;
    let alive = true;
    const timer = setTimeout(() => backend.discover(address).then((d) => alive && setFound(d)).catch(() => undefined), 600);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [address]);

  // Für eine andere Quelle gilt wieder der Vorschlag für deren Ordner.
  useEffect(() => {
    setChosen(suggested(sourceFolders));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, existing, connected]);

  const disconnect = () => {
    if (token.current) void backend.closeImportSource(token.current);
    token.current = null;
    setConnected(null);
  };

  const connect = async () => {
    if (!validEmail(address) || !password || connecting) return;
    setConnecting(true);
    setError('');
    try {
      const settings = manual && host.trim()
        ? { protocol: 'imap' as const, username: username.trim() || address, imap: { host: host.trim(), port: Number(port) || 993, security } }
        : undefined;
      const opened = await backend.openImportSource({ email: address, password, settings });
      token.current = opened.token;
      setConnected(opened);
    } catch (e) {
      setError([(e as Error).message, found?.hint].filter(Boolean).join(' '));
      // Was automatisch nicht ging, lässt sich von Hand nachbessern.
      setManual(true);
      if (!host && found?.imap) {
        setHost(found.imap.host);
        setPort(String(found.imap.port));
        setSecurity(found.imap.security);
      }
    } finally {
      setConnecting(false);
    }
  };

  const total = sourceFolders.filter((f) => chosen.has(f.id)).reduce((sum, f) => sum + f.total, 0);
  const sourceReady = mode === 'other' ? !!connected : !!existing && existing !== target;
  const ready = !!target && sourceReady && chosen.size > 0;

  const start = async () => {
    if (!ready) return;
    setPhase('running');
    setError('');
    props.onRunning(true);
    try {
      const result = await backend.startImport({
        sourceAccountId: mode === 'account' ? existing : undefined,
        sourceToken: mode === 'other' ? connected!.token : undefined,
        targetAccountId: target,
        folderIds: [...chosen],
        skipExisting,
      });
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
      width={620}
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
            {t('FreeLook holt die Post aus Ihrem bisherigen Postfach und legt sie in dieses Konto: mit Datum, Gelesen-Status und Kennzeichnung. Das alte Postfach bleibt unverändert.')}
          </p>
          <label className="field">
            <span>{t('Importieren in')}</span>
            <select value={target} onChange={(e) => { setTarget(e.target.value); if (e.target.value === existing) setExisting(accounts.find((a) => a.id !== e.target.value)?.id || ''); }}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>

          {others.length > 0 && (
            <div className="import-modes">
              <label><input type="radio" checked={mode === 'other'} onChange={() => setMode('other')} /> {t('aus einem anderen Postfach (Adresse und Kennwort)')}</label>
              <label><input type="radio" checked={mode === 'account'} onChange={() => setMode('account')} /> {t('aus einem Konto, das in FreeLook schon eingerichtet ist')}</label>
            </div>
          )}

          {mode === 'account' ? (
            <label className="field">
              <span>{t('Altes Konto')}</span>
              <select value={existing} onChange={(e) => setExisting(e.target.value)}>
                {others.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
              </select>
            </label>
          ) : connected ? (
            <div className="account-status">
              <Icon name="check" size={14} />
              <span>{t('Verbunden mit dem alten Postfach {email}.', { email: address })} <button className="import-link" onClick={disconnect}>{t('Anderes Postfach wählen')}</button></span>
            </div>
          ) : (
            <>
              <div className="import-heading"><span>{t('Ihr bisheriges Postfach')}</span></div>
              <label className="field"><span>{t('E-Mail-Adresse')}</span><input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.org" spellCheck={false} /></label>
              {found?.hint && <div className="account-hint"><Icon name="info" size={14} /><span>{found.hint}</span></div>}
              <label className="field"><span>{t('Kennwort')}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void connect()} /></label>
              <div className="account-links">
                <button onClick={() => setManual((m) => !m)}><Icon name={manual ? 'chevronDown' : 'chevronRight'} size={12} /> {t('Servereinstellungen von Hand')}</button>
              </div>
              {manual && (
                <div className="account-advanced">
                  <div className="field">
                    <span>{t('Posteingangsserver')}</span>
                    <input value={host} onChange={(e) => setHost(e.target.value)} placeholder={found?.imap?.host || 'imap.example.org'} spellCheck={false} />
                    <input className="is-port" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} title={t('Port')} />
                    <select value={security} onChange={(e) => setSecurity(e.target.value as Security)}>
                      <option value="tls">SSL/TLS</option>
                      <option value="starttls">STARTTLS</option>
                      <option value="none">{t('Keine (unverschlüsselt)')}</option>
                    </select>
                  </div>
                  <label className="field"><span>{t('Benutzername')}</span><input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={address || t('wie die E-Mail-Adresse')} spellCheck={false} /></label>
                </div>
              )}
              <button className="button is-primary import-connect" onClick={() => void connect()} disabled={!validEmail(address) || !password || connecting}>
                {connecting ? t('Verbindung wird geprüft …') : t('Mit dem alten Postfach verbinden')}
              </button>
              <p className="modal-text import-note">{t('Die Zugangsdaten des alten Postfachs gelten nur für diesen Import und werden nicht gespeichert.')}</p>
            </>
          )}

          {sourceReady && (
            <>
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
            </>
          )}
          {error && <p className="modal-error">{error}</p>}
        </>
      )}

      {phase === 'running' && (
        <>
          <p className="modal-text">{t('Die Nachrichten werden kopiert. Sie können währenddessen weiterarbeiten; lassen Sie FreeLook aber geöffnet.')}</p>
          <div className="import-bar"><div style={{ width: `${percent}%` }} /></div>
          <p className="modal-text">
            {progress
              ? t('{done} von {total} · Ordner „{folder}“ · {copied} kopiert, {skipped} übersprungen, {failed} gescheitert', { ...progress })
              : t('Die Ordner werden gezählt …')}
          </p>
        </>
      )}

      {phase === 'done' && summary && (
        <>
          <p className="modal-text">
            {summary.cancelled
              ? t('Der Import wurde abgebrochen. Ein neuer Lauf überspringt, was schon kopiert ist.')
              : t('Der Import nach {email} ist abgeschlossen.', { email: targetAccount?.email || '' })}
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
      )}
    </Modal>
  );
}
