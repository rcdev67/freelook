import { useEffect, useState } from 'react';
import { backend } from '../backend';
import type { AccountInfo, DavInfo } from '../backend/types';
import { t } from '../i18n';
import { Icon } from '../icons';
import { Modal } from './Dialogs';

/**
 * Verbindet ein Konto mit dem Server, auf dem seine Kalender und Kontakte
 * liegen (CalDAV und CardDAV). Die Adresse wird nach Möglichkeit vorgeschlagen;
 * als Kennwort gilt das des Mailkontos, solange nichts anderes eingetragen ist.
 */
export function DavDialog(props: {
  account: AccountInfo;
  /** Die bestehende Verbindung, wenn das Konto schon verbunden ist. */
  current: DavInfo | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const { account, current } = props;
  const [url, setUrl] = useState(current?.url || '');
  const [contactsUrl, setContactsUrl] = useState(current?.contactsUrl || '');
  const [username, setUsername] = useState(current?.username || account.username || account.email);
  const [samePassword, setSamePassword] = useState(current ? current.mailPassword : true);
  const [password, setPassword] = useState('');
  const [separate, setSeparate] = useState(!!current?.contactsUrl);
  const [help, setHelp] = useState(false);
  const [searching, setSearching] = useState(!current);
  const [suggested, setSuggested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Beim ersten Verbinden nachsehen, ob sich der Server aus der Mail-Adresse ergibt.
  useEffect(() => {
    if (current) return;
    let alive = true;
    backend.davSuggest(account.id).then((found) => {
      if (!alive) return;
      if (found.url) {
        setUrl(found.url);
        setSuggested(true);
      }
      if (found.contactsUrl) {
        setContactsUrl(found.contactsUrl);
        setSeparate(true);
      }
      if (found.username) setUsername(found.username);
    }).catch(() => undefined).finally(() => alive && setSearching(false));
    return () => { alive = false; };
  }, [account.id, current]);

  const ready = !!(url.trim() || (separate && contactsUrl.trim())) && (samePassword || password.length > 0 || (!!current && !current.mailPassword));

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      props.onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const connect = () => {
    if (!ready || busy) return;
    void run(() => backend.davConnect(account.id, {
      url: url.trim(),
      contactsUrl: separate ? contactsUrl.trim() : '',
      username: username.trim(),
      password: samePassword ? null : password,
    }));
  };

  return (
    <Modal
      title={t('Kalender und Kontakte verbinden')}
      width={540}
      onClose={props.onClose}
      footer={
        <>
          {current && <button className="button is-left" onClick={() => void run(() => backend.davDisconnect(account.id))} disabled={busy}>{t('Verbindung trennen')}</button>}
          <button className="button is-primary" onClick={connect} disabled={!ready || busy}>{busy ? t('Verbindung wird geprüft …') : t('Verbinden')}</button>
          <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
        </>
      }
    >
      <p className="modal-text">{t('FreeLook gleicht Termine und Kontakte von {email} mit einem Server ab, der CalDAV und CardDAV spricht. Viele Mailanbieter bieten das an, ebenso Nextcloud und eigene Mailserver.', { email: account.email })}</p>

      <label className="field"><span>{t('Serveradresse')}</span><input autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setSuggested(false); }} placeholder="https://dav.example.org" spellCheck={false} /></label>
      {searching && <div className="account-status"><Icon name="sync" size={14} /><span>{t('Suche nach dem Server …')}</span></div>}
      {suggested && <div className="account-status"><Icon name="check" size={14} /><span>{t('Vorschlag aus der Mail-Adresse; bitte bei Bedarf ändern.')}</span></div>}
      {separate && (
        <label className="field"><span>{t('Kontakte')}</span><input value={contactsUrl} onChange={(e) => setContactsUrl(e.target.value)} placeholder="https://carddav.example.org" spellCheck={false} /></label>
      )}
      <label className="field"><span>{t('Benutzername')}</span><input value={username} onChange={(e) => setUsername(e.target.value)} spellCheck={false} /></label>
      <label className="field is-check">
        <input type="checkbox" checked={samePassword} onChange={(e) => setSamePassword(e.target.checked)} />
        <span>{t('Dasselbe Kennwort wie für die Mail')}</span>
      </label>
      {!samePassword && (
        <label className="field"><span>{t('Kennwort')}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && connect()} placeholder={current && !current.mailPassword ? t('unverändert') : ''} /></label>
      )}

      <div className="account-links">
        <button onClick={() => setSeparate((s) => !s)}><Icon name={separate ? 'chevronDown' : 'chevronRight'} size={12} /> {t('Eigene Adresse für Kontakte')}</button>
        <button onClick={() => setHelp((h) => !h)}><Icon name={help ? 'chevronDown' : 'chevronRight'} size={12} /> {t('Hilfe')}</button>
      </div>
      {help && (
        <ul className="account-help">
          <li>{t('Die Adresse steht in der Hilfe Ihres Anbieters unter „CalDAV“ oder „Kalender synchronisieren“. Meist genügt der Name des Servers; den genauen Ort der Kalender findet FreeLook selbst.')}</li>
          <li>{t('Nextcloud: die Adresse Ihrer Nextcloud, gefolgt von /remote.php/dav.')}</li>
          <li>{t('Manche Anbieter verlangen für Kalender und Kontakte ein eigenes App-Passwort, etwa bei eingeschalteter Anmeldung in zwei Schritten.')}</li>
          <li>{t('Führt der Anbieter Kalender und Kontakte unter verschiedenen Adressen, tragen Sie die zweite unter „Eigene Adresse für Kontakte“ ein.')}</li>
          <li>{t('Google-Konten verlangen eine Anmeldung über OAuth; das kann FreeLook noch nicht.')}</li>
        </ul>
      )}
      {error && <p className="modal-error">{error}</p>}
    </Modal>
  );
}
