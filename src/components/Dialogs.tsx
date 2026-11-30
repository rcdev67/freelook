import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { inApp } from '../backend';
import type { AccountInfo, NewAccount } from '../backend/types';
import { Icon, type IconName } from '../icons';

export function Modal(props: { title: string; width?: number; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" style={{ width: props.width || 440 }} role="dialog" aria-label={props.title}>
        <div className="modal-title">
          <span>{props.title}</span>
          <button className="icon-button" onClick={props.onClose} title="Schließen"><Icon name="close" size={14} /></button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-footer">{props.footer}</div>}
      </div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  disabled?: boolean;
  separator?: boolean;
  onClick?: () => void;
}

export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: props.x, y: props.y });

  // Das Menue darf nicht ueber den Fensterrand hinausragen.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({
      x: Math.max(4, Math.min(props.x, window.innerWidth - box.width - 4)),
      y: Math.max(4, Math.min(props.y, window.innerHeight - box.height - 4)),
    });
  }, [props.x, props.y]);

  useEffect(() => {
    const close = () => props.onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  });

  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {props.items.map((item, i) =>
        item.separator ? (
          <div className="menu-separator" key={i} />
        ) : (
          <button
            key={i}
            disabled={item.disabled}
            onClick={() => {
              props.onClose();
              item.onClick?.();
            }}
          >
            <span className="menu-icon">{item.icon && <Icon name={item.icon} size={15} />}</span>
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}

export function PromptDialog(props: { title: string; label: string; initial?: string; confirm: string; onSubmit: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(props.initial || '');
  const submit = () => {
    if (value.trim()) props.onSubmit(value.trim());
  };
  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" onClick={submit} disabled={!value.trim()}>{props.confirm}</button>
          <button className="button" onClick={props.onClose}>Abbrechen</button>
        </>
      }
    >
      <label className="field">
        <span>{props.label}</span>
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
    </Modal>
  );
}

export function ConfirmDialog(props: { title: string; text: string; confirm: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" autoFocus onClick={props.onConfirm}>{props.confirm}</button>
          <button className="button" onClick={props.onClose}>Abbrechen</button>
        </>
      }
    >
      <p className="modal-text">{props.text}</p>
    </Modal>
  );
}

export function AccountDialog(props: {
  first: boolean;
  onAdd: (account: NewAccount) => Promise<void>;
  onDemo?: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<NewAccount>({ name: '', email: '', serverUrl: '', username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof NewAccount) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // Der Benutzername ist bei Stalwart meist die Adresse; der Server laesst sich aus ihr erraten.
  const username = form.username || form.email;
  const serverGuess = form.email.includes('@') ? 'mail.' + form.email.split('@')[1] : '';
  const complete = form.email.includes('@') && (form.serverUrl || serverGuess) && form.password;

  const submit = async () => {
    if (!complete || busy) return;
    setBusy(true);
    setError('');
    try {
      await props.onAdd({ ...form, name: form.name || form.email, username, serverUrl: form.serverUrl || serverGuess });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={props.first ? 'Willkommen bei FreeLook' : 'Konto hinzufügen'}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          {props.onDemo && <button className="button is-left" onClick={props.onDemo}>Mit Beispieldaten ansehen</button>}
          <button className="button is-primary" onClick={submit} disabled={!complete || busy}>{busy ? 'Verbindung wird geprüft …' : 'Verbinden'}</button>
          <button className="button" onClick={props.onClose}>Abbrechen</button>
        </>
      }
    >
      <p className="modal-text">
        Verbinden Sie ein Postfach auf einem JMAP-Server, zum Beispiel Stalwart. Das Kennwort wird mit dem Schlüsselspeicher des
        Betriebssystems verschlüsselt auf diesem Rechner abgelegt.
      </p>
      {!inApp && <p className="modal-error">Dies ist die Vorschau im Browser. Ein Konto lässt sich nur in der App einrichten.</p>}
      <label className="field"><span>Ihr Name</span><input autoFocus value={form.name} onChange={set('name')} placeholder="Vor- und Nachname" /></label>
      <label className="field"><span>E-Mail-Adresse</span><input type="email" value={form.email} onChange={set('email')} placeholder="name@example.org" /></label>
      <label className="field"><span>Server</span><input value={form.serverUrl} onChange={set('serverUrl')} placeholder={serverGuess || 'mail.example.org'} /></label>
      <label className="field"><span>Benutzername</span><input value={form.username} onChange={set('username')} placeholder={form.email || 'wie die E-Mail-Adresse'} /></label>
      <label className="field"><span>Kennwort</span><input type="password" value={form.password} onChange={set('password')} onKeyDown={(e) => e.key === 'Enter' && submit()} /></label>
      {error && <p className="modal-error">{error}</p>}
    </Modal>
  );
}

/** Die Ansicht hinter dem Reiter „Datei“. */
export function Backstage(props: {
  accounts: AccountInfo[];
  onBack: () => void;
  onAddAccount: () => void;
  onRemoveAccount: (account: AccountInfo) => void;
}) {
  const [page, setPage] = useState<'info' | 'about'>('info');
  return (
    <div className="backstage">
      <div className="backstage-nav">
        <button className="backstage-back" onClick={props.onBack} title="Zurück"><Icon name="chevronLeft" size={20} /></button>
        <button className={page === 'info' ? 'is-current' : ''} onClick={() => setPage('info')}>Informationen</button>
        <button className={page === 'about' ? 'is-current' : ''} onClick={() => setPage('about')}>Über FreeLook</button>
      </div>
      <div className="backstage-page">
        {page === 'info' ? (
          <>
            <h1>Kontoinformationen</h1>
            {props.accounts.map((account) => (
              <div className="backstage-card" key={account.id}>
                <Icon name="user" size={32} />
                <div>
                  <div className="backstage-card-title">{account.email}</div>
                  <div className="backstage-card-text">{account.demo ? 'Beispieldaten, nichts davon wird gespeichert' : `JMAP · ${account.serverUrl}`}</div>
                </div>
                {!account.demo && <button className="button" onClick={() => props.onRemoveAccount(account)}>Konto entfernen</button>}
              </div>
            ))}
            <button className="button is-primary backstage-add" onClick={props.onAddAccount}><Icon name="plus" size={14} /> Konto hinzufügen</button>
          </>
        ) : (
          <>
            <h1>Über FreeLook</h1>
            <p className="backstage-text">
              FreeLook ist ein freier Mail-Client mit der Bedienung des klassischen Outlook. Er spricht JMAP und ist in erster Linie für
              Stalwart gedacht; weitere Anbindungen (IMAP/SMTP, CalDAV, CardDAV) folgen.
            </p>
            <p className="backstage-text">
              FreeLook ist ein eigenständiges Projekt und steht in keiner Verbindung zu Microsoft. Outlook ist eine Marke der Microsoft
              Corporation.
            </p>
            <p className="backstage-text">Version 0.1.0</p>
          </>
        )}
      </div>
    </div>
  );
}
