import { useEffect, useRef, useState } from 'react';
import { backend, inApp } from '../backend';
import type { Discovery, NewAccount, Protocol, ServerEndpoint, ServerSettings } from '../backend/types';
import { t } from '../i18n';
import { Icon } from '../icons';
import { validEmail } from '../util';
import { Modal } from './Dialogs';

type Security = ServerEndpoint['security'];

interface Manual {
  protocol: Protocol;
  username: string;
  jmapUrl: string;
  imapHost: string;
  imapPort: string;
  imapSecurity: Security;
  smtpHost: string;
  smtpPort: string;
  smtpSecurity: Security;
}

const EMPTY: Manual = {
  protocol: 'imap', username: '', jmapUrl: '',
  imapHost: '', imapPort: '993', imapSecurity: 'tls',
  smtpHost: '', smtpPort: '465', smtpSecurity: 'tls',
};

/** Trägt ein, was die Suche gefunden hat, und rät den Rest aus der Domain. */
function fromDiscovery(found: Discovery, email: string): Manual {
  const domain = found.domain;
  return {
    protocol: found.jmapUrl ? 'jmap' : 'imap',
    username: found.usernames[0] || email,
    jmapUrl: found.jmapUrl || (domain ? `https://mail.${domain}` : ''),
    imapHost: found.imap?.host || (domain ? `imap.${domain}` : ''),
    imapPort: String(found.imap?.port || 993),
    imapSecurity: found.imap?.security || 'tls',
    smtpHost: found.smtp?.host || (domain ? `smtp.${domain}` : ''),
    smtpPort: String(found.smtp?.port || 465),
    smtpSecurity: found.smtp?.security || 'tls',
  };
}

function toSettings(manual: Manual, email: string): ServerSettings {
  const username = manual.username.trim() || email;
  if (manual.protocol === 'jmap') return { protocol: 'jmap', username, jmapUrl: manual.jmapUrl.trim() };
  return {
    protocol: 'imap',
    username,
    imap: { host: manual.imapHost.trim(), port: Number(manual.imapPort) || 993, security: manual.imapSecurity },
    smtp: { host: manual.smtpHost.trim(), port: Number(manual.smtpPort) || 465, security: manual.smtpSecurity },
  };
}

const SOURCES: Record<Discovery['source'], string> = {
  provider: t('vom Anbieter'),
  directory: t('aus dem Verzeichnis der Mailanbieter'),
  dns: t('aus dem DNS'),
  guess: t('nach den üblichen Namen'),
  none: '',
};

function SecuritySelect(props: { value: Security; onChange: (value: Security) => void }) {
  return (
    <select value={props.value} onChange={(e) => props.onChange(e.target.value as Security)}>
      <option value="tls">SSL/TLS</option>
      <option value="starttls">STARTTLS</option>
      <option value="none">{t('Keine (unverschlüsselt)')}</option>
    </select>
  );
}

export function AccountDialog(props: {
  first: boolean;
  /** Legt das Konto an. Mit importAfter öffnet sich danach der Import alter Mails für dieses Konto. */
  onAdd: (account: NewAccount, importAfter: boolean) => Promise<void>;
  /** Öffnet den Import von Konten aus einer Exportdatei von FreeLook. */
  onTransfer: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [found, setFound] = useState<Discovery | null>(null);
  const [searching, setSearching] = useState(false);
  const [manual, setManual] = useState<Manual>(EMPTY);
  const [advanced, setAdvanced] = useState(false);
  const [edited, setEdited] = useState(false);
  const [help, setHelp] = useState(false);
  const [importAfter, setImportAfter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  const address = email.trim();
  const ready = validEmail(address);

  // Sobald die Adresse vollständig aussieht, wird im Hintergrund nach ihrem Server gesucht.
  useEffect(() => {
    setFound(null);
    if (!ready) return;
    const mine = ++request.current;
    const timer = setTimeout(() => {
      setSearching(true);
      backend
        .discover(address)
        .then((result) => {
          if (mine !== request.current) return;
          setFound(result);
          // Was der Nutzer selbst eingetragen hat, bleibt stehen.
          if (!edited) setManual(fromDiscovery(result, address));
        })
        .catch(() => undefined)
        .finally(() => mine === request.current && setSearching(false));
    }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, ready]);

  const change = <K extends keyof Manual>(key: K, value: Manual[K]) => {
    setEdited(true);
    setManual((m) => ({ ...m, [key]: value }));
  };

  const manualComplete = manual.protocol === 'jmap' ? !!manual.jmapUrl.trim() : !!manual.imapHost.trim() && !!manual.smtpHost.trim();
  const complete = ready && !!password && (!advanced || manualComplete);

  const submit = async () => {
    if (!complete || busy) return;
    setBusy(true);
    setError('');
    try {
      await props.onAdd({ name: name.trim() || address, email: address, password, settings: advanced ? toSettings(manual, address) : undefined }, importAfter);
    } catch (e) {
      setError((e as Error).message);
      // Was automatisch nicht ging, lässt sich von Hand nachbessern; die gefundenen Werte stehen schon drin.
      setAdvanced(true);
      setBusy(false);
    }
  };

  const nothingFound = !!found && !found.jmapUrl && !found.imap;
  let status = '';
  if (searching) status = t('Servereinstellungen werden gesucht …');
  else if (found?.jmapUrl) status = t('Gefunden: JMAP-Server {server}', { server: found.jmapUrl.replace(/^https?:\/\//, '') });
  else if (found?.imap) {
    status = t('Gefunden: {server} ({source})', { server: found.provider ? `${found.provider}, ${found.imap.host}` : found.imap.host, source: SOURCES[found.source] });
  } else if (nothingFound) status = t('Für diese Adresse wurde kein Server gefunden. Bitte die Einstellungen von Hand eintragen.');

  useEffect(() => {
    if (nothingFound) setAdvanced(true);
  }, [nothingFound]);

  return (
    <Modal
      title={props.first ? t('Willkommen bei FreeLook') : t('Konto hinzufügen')}
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" onClick={submit} disabled={!complete || busy}>{busy ? t('Verbindung wird geprüft …') : t('Verbinden')}</button>
          <button className="button" onClick={props.onClose}>{props.first ? t('Später einrichten') : t('Abbrechen')}</button>
        </>
      }
    >
      <p className="modal-text">{t('Geben Sie Ihre E-Mail-Adresse und Ihr Kennwort ein. Den Rest findet FreeLook in der Regel selbst heraus.')}</p>
      {props.first && <p className="modal-text account-notice">{t('Hinweis: FreeLook wird mit KI entwickelt und ist bisher nicht unabhängig geprüft. Näheres unter Datei → Über FreeLook.')}</p>}
      {!inApp && <p className="modal-error">{t('Dies ist die Vorschau im Browser. Ein Konto lässt sich nur in der App einrichten.')}</p>}

      <label className="field"><span>{t('E-Mail-Adresse')}</span><input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.org" spellCheck={false} /></label>
      {status && (
        <div className={`account-status${nothingFound ? ' is-warning' : ''}`}>
          <Icon name={searching ? 'sync' : nothingFound ? 'info' : 'check'} size={14} />
          <span>{status}</span>
        </div>
      )}
      {found?.hint && <div className="account-hint"><Icon name="info" size={14} /><span>{found.hint}</span></div>}
      <label className="field"><span>{t('Kennwort')}</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} /></label>
      <label className="field"><span>{t('Ihr Name')}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('So sehen ihn die Empfänger')} /></label>

      <label className="field is-check account-import">
        <input type="checkbox" checked={importAfter} onChange={(e) => setImportAfter(e.target.checked)} />
        <span>
          {t('Danach alte Mails aus einer Exportdatei importieren')}
          <small>{t('Nur nötig für Post, die nicht mehr auf dem Mailserver liegt, sondern in Ihrem bisherigen Mail-Programm. Was auf dem Server liegt, zeigt FreeLook von selbst an.')}</small>
        </span>
      </label>

      <div className="account-links">
        <button onClick={() => setAdvanced((a) => !a)}><Icon name={advanced ? 'chevronDown' : 'chevronRight'} size={12} /> {t('Servereinstellungen von Hand')}</button>
        <button onClick={() => setHelp((h) => !h)}><Icon name={help ? 'chevronDown' : 'chevronRight'} size={12} /> {t('Hilfe zur Anmeldung')}</button>
        <button onClick={props.onTransfer} title={t('Konten übernehmen, die FreeLook auf einem anderen Rechner exportiert hat')}><Icon name="download" size={12} /> {t('Konten aus FreeLook-Export übernehmen')}</button>
      </div>

      {help && (
        <ul className="account-help">
          <li>{t('Meist genügen Adresse und Kennwort. FreeLook fragt den Anbieter und ein öffentliches Verzeichnis nach den Servern; dabei wird nur der Teil hinter dem @ übertragen, nie die Adresse oder das Kennwort.')}</li>
          <li>{t('Wird die Anmeldung abgelehnt, obwohl das Kennwort stimmt, verlangt der Anbieter oft ein eigenes App-Passwort für Mail-Programme oder IMAP ist im Postfach noch nicht eingeschaltet.')}</li>
          <li>{t('Der Benutzername ist fast immer die ganze E-Mail-Adresse, selten nur der Teil vor dem @.')}</li>
          <li>{t('Von Hand: Der Posteingangsserver heißt häufig imap.… oder mail.… (Port 993, SSL/TLS), der Postausgangsserver smtp.… (Port 465 mit SSL/TLS oder 587 mit STARTTLS). Die genauen Angaben stehen in der Hilfe Ihres Anbieters unter „IMAP“.')}</li>
          <li>{t('Das Kennwort wird mit dem Schlüsselspeicher des Betriebssystems verschlüsselt auf diesem Rechner abgelegt.')}</li>
        </ul>
      )}

      {advanced && (
        <div className="account-advanced">
          <label className="field">
            <span>{t('Kontotyp')}</span>
            <select value={manual.protocol} onChange={(e) => change('protocol', e.target.value as Protocol)}>
              <option value="imap">IMAP / SMTP</option>
              <option value="jmap">JMAP</option>
            </select>
          </label>
          {manual.protocol === 'jmap' ? (
            <label className="field"><span>{t('Server')}</span><input value={manual.jmapUrl} onChange={(e) => change('jmapUrl', e.target.value)} placeholder="https://mail.example.org" spellCheck={false} /></label>
          ) : (
            <>
              <div className="field">
                <span>{t('Posteingangsserver')}</span>
                <input value={manual.imapHost} onChange={(e) => change('imapHost', e.target.value)} placeholder="imap.example.org" spellCheck={false} />
                <input className="is-port" value={manual.imapPort} onChange={(e) => change('imapPort', e.target.value.replace(/\D/g, ''))} title={t('Port')} />
                <SecuritySelect value={manual.imapSecurity} onChange={(v) => change('imapSecurity', v)} />
              </div>
              <div className="field">
                <span>{t('Postausgangsserver')}</span>
                <input value={manual.smtpHost} onChange={(e) => change('smtpHost', e.target.value)} placeholder="smtp.example.org" spellCheck={false} />
                <input className="is-port" value={manual.smtpPort} onChange={(e) => change('smtpPort', e.target.value.replace(/\D/g, ''))} title={t('Port')} />
                <SecuritySelect value={manual.smtpSecurity} onChange={(v) => change('smtpSecurity', v)} />
              </div>
            </>
          )}
          <label className="field"><span>{t('Benutzername')}</span><input value={manual.username} onChange={(e) => change('username', e.target.value)} placeholder={address || t('wie die E-Mail-Adresse')} spellCheck={false} /></label>
        </div>
      )}

      {error && <p className="modal-error">{error}</p>}
    </Modal>
  );
}
