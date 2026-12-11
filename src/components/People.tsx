import { locale, t } from '../i18n';
import { useState } from 'react';
import type { Contact, DavCollection } from '../backend/types';
import { Icon } from '../icons';
import { avatarColor, initials, uid, validEmail } from '../util';
import { Modal } from './Dialogs';

export const newContact = (): Contact => ({ id: '', name: '', email: '', phone: '', company: '', notes: '' });

const asAddress = (c: Contact) => ({ name: c.name, email: c.email || c.name });

export function PeopleView(props: {
  contacts: Contact[];
  selectedId: string | null;
  search: string;
  onSelect: (id: string) => void;
  onEdit: (contact: Contact) => void;
  onMail: (contact: Contact) => void;
}) {
  const needle = props.search.trim().toLowerCase();
  const list = props.contacts
    .filter((c) => !needle || `${c.name} ${c.email} ${c.company}`.toLowerCase().includes(needle))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, locale));
  const selected = props.contacts.find((c) => c.id === props.selectedId) || null;
  let lastLetter = '';

  return (
    <div className="people">
      <div className="people-list">
        {list.length === 0 && <div className="list-note">{needle ? t('Kein Kontakt gefunden.') : t('Noch keine Kontakte. Mit „Neuer Kontakt“ legen Sie den ersten an.')}</div>}
        {list.map((c) => {
          const letter = (c.name || c.email || '#')[0].toUpperCase();
          const heading = letter !== lastLetter;
          lastLetter = letter;
          return (
            <div key={c.id}>
              {heading && <div className="people-letter">{letter}</div>}
              <div className={`people-row${c.id === props.selectedId ? ' is-selected' : ''}`} onClick={() => props.onSelect(c.id)} onDoubleClick={() => props.onEdit(c)}>
                <div className="avatar is-small" style={{ background: avatarColor(asAddress(c)) }}>{initials(asAddress(c))}</div>
                <div>
                  <div className="people-name">{c.name || c.email}</div>
                  <div className="people-sub">{c.email}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="people-card">
        {selected ? (
          <>
            <div className="people-card-head">
              <div className="avatar is-large" style={{ background: avatarColor(asAddress(selected)) }}>{initials(asAddress(selected))}</div>
              <div>
                <div className="people-card-name">{selected.name || selected.email}</div>
                <div className="people-sub">{selected.company}</div>
                <div className="people-card-actions">
                  <button className="button" disabled={!selected.email} onClick={() => props.onMail(selected)}><Icon name="mail" size={14} /> {t('E-Mail senden')}</button>
                  <button className="button" onClick={() => props.onEdit(selected)}><Icon name="pencil" size={14} /> {t('Bearbeiten')}</button>
                </div>
              </div>
            </div>
            <h3>{t('Kontaktinformationen')}</h3>
            <dl>
              <dt>{t('E-Mail')}</dt><dd>{selected.email || '–'}</dd>
              <dt>{t('Telefon')}</dt><dd>{selected.phone || '–'}</dd>
              <dt>{t('Firma')}</dt><dd>{selected.company || '–'}</dd>
            </dl>
            {selected.notes && (<><h3>{t('Notizen')}</h3><p className="people-notes">{selected.notes}</p></>)}
          </>
        ) : (
          <div className="reading-pane is-empty"><Icon name="people" size={72} /><div>{t('Wählen Sie einen Kontakt aus')}</div></div>
        )}
      </div>
    </div>
  );
}

export function ContactDialog(props: {
  contact: Contact;
  /** Die Adressbücher auf den Servern der Konten. */
  books: DavCollection[];
  /** Das Adressbuch, das bei einem neuen Kontakt vorgeschlagen wird; leer für „nur auf diesem Rechner“. */
  defaultBookId: string;
  onSave: (contact: Contact) => Promise<void>;
  onDelete: (contact: Contact) => void;
  onClose: () => void;
}) {
  const isNew = !props.contact.id;
  const writable = props.books.filter((b) => !b.readOnly);
  const [form, setForm] = useState<Contact>(() => (isNew && !props.contact.bookId
    ? { ...props.contact, bookId: writable.some((b) => b.id === props.defaultBookId) ? props.defaultBookId : undefined }
    : props.contact));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const book = props.books.find((b) => b.id === form.bookId);
  const readOnly = !isNew && !!book?.readOnly;
  const set = (key: 'name' | 'email' | 'phone' | 'company' | 'notes') => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const emailOk = !form.email || validEmail(form.email);
  const valid = (form.name.trim() || form.email.trim()) && emailOk;
  const save = () => {
    if (!valid || readOnly || busy) return;
    setBusy(true);
    setError('');
    props.onSave({ ...form, id: form.id || uid() }).catch((e: Error) => {
      setError(e.message);
      setBusy(false);
    });
  };
  return (
    <Modal
      title={isNew ? t('Neuer Kontakt') : t('Kontakt bearbeiten')}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          {!isNew && !readOnly && <button className="button is-left" onClick={() => props.onDelete(props.contact)} disabled={busy}><Icon name="trash" size={14} /> {t('Löschen')}</button>}
          {!readOnly && <button className="button is-primary" onClick={save} disabled={!valid || busy}>{t('Speichern & schließen')}</button>}
          <button className="button" onClick={props.onClose}>{readOnly ? t('Schließen') : t('Abbrechen')}</button>
        </>
      }
    >
      <fieldset className="event-fields" disabled={readOnly}>
        <label className="field"><span>{t('Name')}</span><input autoFocus value={form.name} onChange={set('name')} /></label>
        <label className="field"><span>{t('E-Mail')}</span><input type="email" value={form.email} onChange={set('email')} /></label>
        <label className="field"><span>{t('Telefon')}</span><input value={form.phone} onChange={set('phone')} /></label>
        <label className="field"><span>{t('Firma')}</span><input value={form.company} onChange={set('company')} /></label>
        <label className="field">
          <span>{t('Adressbuch')}</span>
          {isNew ? (
            <select value={form.bookId || ''} onChange={(e) => setForm({ ...form, bookId: e.target.value || undefined })}>
              <option value="">{t('Nur auf diesem Computer')}</option>
              {writable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          ) : (
            <input readOnly value={book ? book.name : t('Nur auf diesem Computer')} />
          )}
        </label>
        <label className="field is-top"><span>{t('Notizen')}</span><textarea rows={4} value={form.notes} onChange={set('notes')} /></label>
      </fieldset>
      {!emailOk && <p className="modal-error">{t('Die E-Mail-Adresse ist nicht gültig.')}</p>}
      {error && <p className="modal-error">{error}</p>}
    </Modal>
  );
}
