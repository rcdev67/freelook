import { useState } from 'react';
import type { AccountInfo, DavInfo } from '../backend/types';
import { lang, LANGUAGES, setLanguage, t, type Lang } from '../i18n';
import { Icon } from '../icons';
import { EMPTY_SIGNATURE, type Settings, type Signature } from '../settings';

export type BackstagePage = 'info' | 'general' | 'display' | 'signature' | 'attachments' | 'about';
type Page = BackstagePage;

const PAGES: { id: Page; label: string }[] = [
  { id: 'info', label: t('Informationen') },
  { id: 'general', label: t('Allgemein') },
  { id: 'display', label: t('Anzeige') },
  { id: 'signature', label: t('Signatur') },
  { id: 'attachments', label: t('Anhänge') },
  { id: 'about', label: t('Über FreeLook') },
];

function Check(props: { label: string; note?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="option">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>
        {props.label}
        {props.note && <small>{props.note}</small>}
      </span>
    </label>
  );
}

/** Die Ansicht hinter dem Reiter „Datei“: Konten, Optionen und Angaben zum Programm. */
export function Backstage(props: {
  accounts: AccountInfo[];
  /** Die laufende Version des Programms. */
  version: string;
  /** Die Seite, die beim Öffnen gezeigt wird. */
  page: BackstagePage;
  /** Das Konto, dessen Signatur zuerst gezeigt wird. */
  accountId: string | null;
  settings: Settings;
  onSettings: (next: Settings) => void;
  onBack: () => void;
  onAddAccount: () => void;
  /** Öffnet den Dialog, der die Post eines anderen Kontos übernimmt. */
  onImport: (accountId?: string) => void;
  onRemoveAccount: (account: AccountInfo) => void;
  /** Öffnet den Export oder Import aller Konten. */
  onTransfer: (mode: 'export' | 'import') => void;
  /** Die Konten, die mit einem Server für Kalender und Kontakte verbunden sind. */
  davInfos: DavInfo[];
  /** Öffnet den Dialog, der ein Konto mit seinem Server für Kalender und Kontakte verbindet. */
  onDav: (accountId: string) => void;
}) {
  const { settings } = props;
  const [page, setPage] = useState<Page>(props.page);
  const real = props.accounts.filter((a) => !a.demo);
  const [signatureAccount, setSignatureAccount] = useState(props.accountId || props.accounts[0]?.id || '');
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => props.onSettings({ ...settings, [key]: value });
  const signature: Signature = settings.signatures[signatureAccount] || EMPTY_SIGNATURE;
  const setSignature = (patch: Partial<Signature>) =>
    set('signatures', { ...settings.signatures, [signatureAccount]: { ...signature, ...patch } });

  return (
    <div className="backstage">
      <div className="backstage-nav">
        <button className="backstage-back" onClick={props.onBack} title={t('Zurück')}><Icon name="chevronLeft" size={20} /></button>
        {PAGES.map((p) => (
          <button key={p.id} className={page === p.id ? 'is-current' : ''} onClick={() => setPage(p.id)}>{p.label}</button>
        ))}
      </div>
      <div className="backstage-page">
        {page === 'info' && (
          <>
            <h1>{t('Kontoinformationen')}</h1>
            {props.accounts.map((account) => (
              <div className="backstage-card" key={account.id}>
                <Icon name="user" size={32} />
                <div>
                  <div className="backstage-card-title">{account.email}</div>
                  <div className="backstage-card-text">
                    {account.demo ? t('Beispieldaten, nichts davon wird gespeichert') : `${account.protocol === 'imap' ? 'IMAP/SMTP' : 'JMAP'} · ${account.serverUrl.replace(/^https?:\/\//, '')}`}
                  </div>
                </div>
                {!account.demo && (
                  <button className="button" onClick={() => props.onDav(account.id)} title={props.davInfos.find((d) => d.accountId === account.id)?.url}>
                    <Icon name="calendar" size={14} /> {props.davInfos.some((d) => d.accountId === account.id) ? t('Kalender und Kontakte: verbunden') : t('Kalender und Kontakte verbinden')}
                  </button>
                )}
                {!account.demo && <button className="button" onClick={() => props.onImport(account.id)}><Icon name="download" size={14} /> {t('Alte Mails importieren')}</button>}
                {!account.demo && <button className="button" onClick={() => props.onRemoveAccount(account)}>{t('Konto entfernen')}</button>}
              </div>
            ))}
            {real.length === 0 && <p className="backstage-text">{t('Noch ist kein Postfach verbunden.')}</p>}
            <button className="button is-primary backstage-add" onClick={props.onAddAccount}><Icon name="plus" size={14} /> {t('Konto hinzufügen')}</button>
            <h2 className="backstage-sub">{t('Konten auf einen anderen Rechner mitnehmen')}</h2>
            <p className="backstage-text">{t('Der Export schreibt alle Konten mit Kennwörtern, Signaturen, Regeln und Einstellungen in eine Datei, die mit einem eigenen Kennwort geschützt ist. Auf dem anderen Rechner legt der Import daraus alles wieder an.')}</p>
            <div className="backstage-buttons">
              <button className="button" onClick={() => props.onTransfer('export')} disabled={real.length === 0}><Icon name="upload" size={14} /> {t('Konten exportieren …')}</button>
              <button className="button" onClick={() => props.onTransfer('import')}><Icon name="download" size={14} /> {t('Konten importieren …')}</button>
            </div>
            <p className="backstage-text backstage-hint">{t('Was im Postfach auf dem Mailserver liegt, zeigt FreeLook von selbst an. „Alte Mails importieren“ lädt zusätzlich Post in das Konto, die nur noch in einer Exportdatei Ihres bisherigen Mail-Programms liegt (Outlook, Thunderbird und andere).')}</p>
          </>
        )}

        {page === 'general' && (
          <>
            <h1>{t('Allgemein')}</h1>
            <label className="field backstage-field">
              <span>{t('Sprache')}</span>
              <select value={lang} onChange={(e) => setLanguage(e.target.value as Lang)}>
                {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
            <p className="backstage-text">{t('Nach einem Wechsel der Sprache wird das Fenster neu geladen.')}</p>
            <Check
              label={t('Beim Start nach Updates suchen')}
              note={t('FreeLook fragt dazu die Projektseite auf GitHub nach der neuesten Version. Installiert wird nur nach Ihrer Bestätigung.')}
              checked={settings.updateCheck}
              onChange={(v) => set('updateCheck', v)}
            />
          </>
        )}

        {page === 'display' && (
          <>
            <h1>{t('Anzeige')}</h1>
            <label className="field backstage-field">
              <span>{t('Design')}</span>
              <select value={settings.theme} onChange={(e) => set('theme', e.target.value as Settings['theme'])}>
                <option value="system">{t('Wie das System')}</option>
                <option value="light">{t('Hell')}</option>
                <option value="dark">{t('Dunkel')}</option>
              </select>
            </label>
            <label className="field backstage-field">
              <span>{t('Zeilenabstand')}</span>
              <select value={settings.density} onChange={(e) => set('density', e.target.value as Settings['density'])}>
                <option value="normal">{t('Normal')}</option>
                <option value="compact">{t('Kompakt')}</option>
              </select>
            </label>
            <Check label={t('Nachrichtenvorschau in der Liste anzeigen')} checked={settings.preview} onChange={(v) => set('preview', v)} />
            <Check
              label={t('Bilder aus dem Internet automatisch laden')}
              note={t('Absender können damit erkennen, wann und wo eine Nachricht geöffnet wurde. Ausgeschaltet fragt FreeLook je Nachricht.')}
              checked={settings.autoImages}
              onChange={(v) => set('autoImages', v)}
            />
            <p className="backstage-text">{t('Die Lage des Lesebereichs stellen Sie im Menüband unter „Ansicht“ ein.')}</p>
          </>
        )}

        {page === 'signature' && (
          <>
            <h1>{t('Signatur')}</h1>
            {props.accounts.length === 0 ? (
              <p className="backstage-text">{t('Noch ist kein Postfach verbunden.')}</p>
            ) : (
              <>
                <label className="field backstage-field">
                  <span>{t('Konto')}</span>
                  <select value={signatureAccount} onChange={(e) => setSignatureAccount(e.target.value)}>
                    {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
                  </select>
                </label>
                <textarea
                  className="backstage-textarea"
                  rows={7}
                  value={signature.text}
                  placeholder={t('Mit freundlichen Grüßen\nVorname Nachname')}
                  onChange={(e) => setSignature({ text: e.target.value })}
                />
                <Check label={t('In neue Nachrichten einfügen')} checked={signature.onNew} onChange={(v) => setSignature({ onNew: v })} />
                <Check label={t('In Antworten und Weiterleitungen einfügen')} checked={signature.onReply} onChange={(v) => setSignature({ onReply: v })} />
              </>
            )}
          </>
        )}

        {page === 'attachments' && (
          <>
            <h1>{t('Anhänge')}</h1>
            <Check
              label={t('Vor dem Senden an einen fehlenden Anhang erinnern')}
              note={t('FreeLook fragt nach, wenn der Text einen Anhang erwähnt, aber keine Datei angefügt ist.')}
              checked={settings.attachReminder}
              onChange={(v) => set('attachReminder', v)}
            />
            <label className="field backstage-field">
              <span>{t('Größte Nachricht')}</span>
              <select value={settings.maxAttachMb} onChange={(e) => set('maxAttachMb', Number(e.target.value))}>
                {[10, 20, 25, 35, 50, 100].map((mb) => <option key={mb} value={mb}>{mb} MB</option>)}
              </select>
            </label>
            <p className="backstage-text">{t('Größere Anlagen nimmt FreeLook nicht an, weil die meisten Mailserver sie ablehnen. Üblich sind 20 bis 25 MB.')}</p>
            <p className="backstage-text">{t('Empfangene Anlagen lassen sich im Lesebereich einzeln oder alle auf einmal speichern; Bilder und Textdateien zeigt FreeLook als Vorschau. Geöffnet wird eine Anlage nie von selbst.')}</p>
          </>
        )}

        {page === 'about' && (
          <>
            <h1>{t('Über FreeLook')}</h1>
            <p className="backstage-text">{t('FreeLook ist ein freier Mail-Client mit der Bedienung des klassischen Outlook. Er ist offen für alle Mailserver, die IMAP und SMTP oder JMAP sprechen, und einfach einzurichten: In der Regel genügen Adresse und Kennwort.')}</p>
            <p className="backstage-text backstage-notice">{t('FreeLook wird mit KI entwickelt: Der Quelltext stammt zum großen Teil von einer KI. Menschen geben die Richtung vor, entscheiden und verantworten das Projekt, eine unabhängige Sicherheitsprüfung gab es aber bisher nicht. Bitte bewerten Sie FreeLook auch unter diesem Gesichtspunkt, bevor Sie es einsetzen.')}</p>
            <p className="backstage-text">{t('FreeLook ist ein Open-Source-Projekt unter der GNU General Public License, Version 3. Beiträge und Anregungen sind willkommen.')}</p>
            <p className="backstage-text">{t('FreeLook ist ein eigenständiges Projekt und steht in keiner Verbindung zu Microsoft. Outlook ist eine Marke der Microsoft Corporation.')}</p>
            <p className="backstage-text">{t('Version {version}', { version: props.version })}</p>
          </>
        )}
      </div>
    </div>
  );
}
