import { useState } from 'react';
import { backend } from '../backend';
import type { TransferSummary } from '../backend/types';
import { t } from '../i18n';
import { Modal } from './Dialogs';

/** Mindestlänge des Kennworts für die Exportdatei; der Hauptprozess prüft dasselbe noch einmal. */
const MIN_PASSWORD = 8;

/**
 * Konten auf einen anderen Rechner mitnehmen. Export: alle Konten samt
 * Kennwörtern und Einstellungen in eine Datei, geschützt mit einem eigenen
 * Kennwort. Import: Datei wählen, Kennwort eingeben, alles wird angelegt.
 */
export function TransferDialog(props: { mode: 'export' | 'import'; onClose: () => void; onImported: () => void }) {
  const exporting = props.mode === 'export';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [file, setFile] = useState<{ token: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exported, setExported] = useState('');
  const [summary, setSummary] = useState<TransferSummary | null>(null);

  const ready = exporting ? password.length >= MIN_PASSWORD && password === repeat : !!file && password.length > 0;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const choose = () => run(async () => {
    const chosen = await backend.openAccountsFile();
    if (chosen) setFile(chosen);
  });

  const submit = () => {
    if (!ready || busy) return;
    void run(async () => {
      if (exporting) {
        const name = await backend.exportAccounts(password);
        if (name) setExported(name);
      } else if (file) {
        setSummary(await backend.importAccounts(file.token, password));
      }
    });
  };

  const done = !!exported || !!summary;
  const close = () => {
    // Nach einem Import liest die Oberfläche Konten und Einstellungen neu ein.
    if (summary) props.onImported();
    else props.onClose();
  };

  return (
    <Modal
      title={exporting ? t('Konten exportieren') : t('Konten importieren')}
      width={520}
      onClose={close}
      footer={done ? (
        <button className="button is-primary" onClick={close}>{t('Schließen')}</button>
      ) : (
        <>
          <button className="button is-primary" onClick={submit} disabled={!ready || busy}>{exporting ? t('Exportieren …') : t('Importieren')}</button>
          <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
        </>
      )}
    >
      {exported && (
        <>
          <p className="modal-text">{t('Die Konten wurden in die Datei „{name}“ geschrieben.', { name: exported })}</p>
          <p className="modal-text">{t('Auf dem anderen Rechner: FreeLook installieren, „Konten importieren“ wählen, diese Datei öffnen und das Kennwort eingeben.')}</p>
        </>
      )}

      {summary && (
        <>
          <p className="modal-text">
            {summary.added.length
              ? t('Angelegt: {list}', { list: summary.added.join(', ') })
              : t('Es wurde kein neues Konto angelegt.')}
          </p>
          {summary.skipped.length > 0 && <p className="modal-text">{t('Schon vorhanden und unverändert: {list}', { list: summary.skipped.join(', ') })}</p>}
          <p className="modal-text">
            {summary.dataReplaced
              ? t('Einstellungen, Signaturen, Regeln, Kontakte, Termine und Aufgaben wurden übernommen.')
              : t('Weil hier schon Konten eingerichtet waren, wurden nur die fehlenden Konten mit ihren Signaturen und Regeln ergänzt.')}
          </p>
          {summary.withoutPassword > 0 && <p className="modal-error">{t('Für {count} Konto/Konten stand kein Kennwort in der Datei. Bitte diese Konten entfernen und neu hinzufügen.', { count: summary.withoutPassword })}</p>}
        </>
      )}

      {!done && exporting && (
        <>
          <p className="modal-text">{t('Alle Konten werden mit ihren Kennwörtern, Signaturen, Regeln und Einstellungen in eine Datei geschrieben. Auf einem anderen Rechner legt FreeLook daraus dieselben Konten an.')}</p>
          <p className="modal-text">{t('Weil die Datei Kennwörter enthält, wird sie mit einem eigenen Kennwort verschlüsselt. Ohne dieses Kennwort lässt sie sich nicht öffnen; es lässt sich auch nicht wiederherstellen.')}</p>
          <label className="field"><span>{t('Kennwort')}</span><input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label className="field"><span>{t('Wiederholen')}</span><input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} /></label>
          {password.length > 0 && password.length < MIN_PASSWORD && <p className="modal-text transfer-note">{t('Mindestens {count} Zeichen.', { count: MIN_PASSWORD })}</p>}
          {password.length >= MIN_PASSWORD && repeat.length > 0 && password !== repeat && <p className="modal-text transfer-note">{t('Die beiden Eingaben stimmen nicht überein.')}</p>}
        </>
      )}

      {!done && !exporting && (
        <>
          <p className="modal-text">{t('Wählen Sie die Datei, die FreeLook auf dem anderen Rechner mit „Konten exportieren“ geschrieben hat, und geben Sie das Kennwort ein, das dort vergeben wurde.')}</p>
          <div className="field">
            <span>{t('Datei')}</span>
            <button className="button" onClick={choose} disabled={busy}>{file ? file.name : t('Exportdatei wählen …')}</button>
          </div>
          <label className="field"><span>{t('Kennwort')}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} /></label>
        </>
      )}

      {error && <p className="modal-error">{error}</p>}
    </Modal>
  );
}
