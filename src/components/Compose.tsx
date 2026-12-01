import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { AccountInfo, Attachment, Contact, Draft } from '../backend/types';
import { Icon, type IconName } from '../icons';
import { mentionsAttachment } from '../settings';
import { formatSize, parseAddresses, validEmail } from '../util';

export interface ComposeInit {
  accountId: string;
  title: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** Bereits bereinigtes HTML (Zitat der Ursprungsnachricht oder gespeicherter Entwurf). */
  html: string;
  attachments: Attachment[];
  inReplyTo?: string[];
  references?: string[];
  answeredId?: string;
  forwardedId?: string;
  draftId?: string;
}

/** Empfängerzeile mit Vorschlägen aus den Kontakten für den zuletzt getippten Eintrag. */
function AddressField(props: { label: string; value: string; contacts: Contact[]; autoFocus?: boolean; onChange: (value: string) => void }) {
  const [focused, setFocused] = useState(false);
  const cut = Math.max(props.value.lastIndexOf(';'), props.value.lastIndexOf(',')) + 1;
  const fragment = props.value.slice(cut).trim().toLowerCase();
  const matches = fragment.length >= 1
    ? props.contacts.filter((c) => c.email && `${c.name} ${c.email}`.toLowerCase().includes(fragment)).slice(0, 6)
    : [];
  const pick = (c: Contact) => {
    const head = props.value.slice(0, cut).trimEnd();
    props.onChange(`${head}${head ? ' ' : ''}${c.name ? `${c.name} <${c.email}>` : c.email}; `);
  };
  return (
    <div className="compose-row">
      <span className="compose-label">{props.label}</span>
      <div className="compose-input">
        <input
          value={props.value}
          autoFocus={props.autoFocus}
          spellCheck={false}
          onChange={(e) => props.onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === 'Tab') && focused && matches.length) {
              e.preventDefault();
              pick(matches[0]);
            }
          }}
        />
        {focused && matches.length > 0 && (
          <div className="suggestions">
            {matches.map((c) => (
              <button key={c.id} onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
                <b>{c.name || c.email}</b> <span>{c.email}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const FORMATS: { icon?: IconName; text?: string; command: string; title: string; style?: React.CSSProperties }[] = [
  { text: t('F'), command: 'bold', title: t('Fett (Strg+B)'), style: { fontWeight: 700 } },
  { text: t('K'), command: 'italic', title: t('Kursiv (Strg+I)'), style: { fontStyle: 'italic' } },
  { text: t('U'), command: 'underline', title: t('Unterstrichen (Strg+U)'), style: { textDecoration: 'underline' } },
  { icon: 'list', command: 'insertUnorderedList', title: t('Aufzählungszeichen') },
  { text: '1.', command: 'insertOrderedList', title: t('Nummerierung') },
  { icon: 'undo', command: 'undo', title: t('Rückgängig (Strg+Z)') },
];

export function Compose(props: {
  init: ComposeInit;
  account: AccountInfo;
  contacts: Contact[];
  /** Obergrenze für alle Anlagen zusammen, in Megabyte. */
  maxAttachMb: number;
  /** Vor dem Senden nachfragen, wenn ein Anhang erwähnt, aber keiner angefügt ist. */
  attachReminder: boolean;
  /** Die Signatur des Kontos als HTML; leer, wenn keine hinterlegt ist. */
  signature: string;
  /** Öffnet die Einstellungen zur Signatur. */
  onEditSignature: () => void;
  onSend: (draft: Draft) => Promise<void>;
  onSaveDraft: (draft: Draft) => Promise<string>;
  onUpload: (file: File) => Promise<Attachment>;
  /** Merkt die Nachricht für später vor. */
  onSchedule: (draft: Draft, sendAt: string) => Promise<void>;
  /** Legt das Fenster ab, ohne es zu schließen. */
  onMinimize: () => void;
  onClose: () => void;
}) {
  const { init } = props;
  const [to, setTo] = useState(init.to);
  const [cc, setCc] = useState(init.cc);
  const [bcc, setBcc] = useState(init.bcc);
  const [showBcc, setShowBcc] = useState(!!init.bcc);
  const [subject, setSubject] = useState(init.subject);
  const [attachments, setAttachments] = useState<Attachment[]>(init.attachments);
  const [importance, setImportance] = useState<'high' | 'low' | 'normal'>('normal');
  const [draftId, setDraftId] = useState(init.draftId);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState<'close' | 'subject' | 'attachment' | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [receipt, setReceipt] = useState(false);
  /** Zeitpunkt für „Später senden“ als Wert des Eingabefelds; null heißt, die Eingabe ist geschlossen. */
  const [later, setLater] = useState<string | null>(null);
  /** Der Zeitpunkt, für den das laufende Senden gilt; leer heißt sofort. */
  const sendAt = useRef<string | null>(null);
  /** Größe der Tabelle, die eingefügt werden soll; null heißt, die Eingabe ist geschlossen. */
  const [table, setTable] = useState<{ rows: number; columns: number } | null>(null);
  /** Adresse für einen Verweis; null heißt, die Eingabe ist geschlossen. */
  const [link, setLink] = useState<string | null>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  /** Die Stelle im Text, an der die Schreibmarke stand, bevor eine Eingabe außerhalb den Fokus bekam. */
  const savedRange = useRef<Range | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);

  // Der Inhalt wird genau einmal eingesetzt; danach gehört er dem Bearbeitungsfeld.
  useEffect(() => {
    if (editor.current) editor.current.innerHTML = init.html;
    if (init.to) editor.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setDirty(true);
  };

  const build = (): Draft => ({
    to: parseAddresses(to),
    cc: parseAddresses(cc),
    bcc: parseAddresses(bcc),
    subject,
    html: `<html><body style="font-family:'Segoe UI',Calibri,sans-serif;font-size:11pt">${editor.current?.innerHTML || ''}</body></html>`,
    text: editor.current?.innerText || '',
    importance,
    requestReceipt: receipt,
    attachments,
    inReplyTo: init.inReplyTo,
    references: init.references,
    answeredId: init.answeredId,
    forwardedId: init.forwardedId,
    draftId,
  });

  /** Der selbst geschriebene Teil, ohne das Zitat der Ursprungsnachricht und ohne Signatur. */
  const ownText = (): string => {
    const copy = editor.current?.cloneNode(true) as HTMLElement | undefined;
    if (!copy) return '';
    const quote = copy.querySelector('hr');
    while (quote?.nextSibling) quote.nextSibling.remove();
    quote?.remove();
    copy.querySelectorAll('.signature').forEach((node) => node.remove());
    return copy.innerText;
  };

  const send = async (ignoreSubject = false, ignoreAttachment = false) => {
    if (busy) return;
    const draft = build();
    const recipients = [...draft.to, ...draft.cc, ...draft.bcc];
    if (!recipients.length) return setError(t('Geben Sie mindestens einen Empfänger an.'));
    const invalid = recipients.find((a) => !validEmail(a.email));
    if (invalid) return setError(t('„{email}“ ist keine gültige E-Mail-Adresse.', { email: invalid.email }));
    if (!subject.trim() && !ignoreSubject) return setAsking('subject');
    if (props.attachReminder && !ignoreAttachment && !attachments.length && mentionsAttachment(`${subject} ${ownText()}`)) return setAsking('attachment');
    setAsking(null);
    setError('');
    setBusy(sendAt.current ? t('Wird vorgemerkt …') : t('Wird gesendet …'));
    try {
      if (sendAt.current) await props.onSchedule(draft, sendAt.current);
      else await props.onSend(draft);
      props.onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  };

  const save = async (thenClose: boolean) => {
    if (busy) return;
    setBusy(t('Wird gespeichert …'));
    setError('');
    try {
      setDraftId(await props.onSaveDraft(build()));
      setDirty(false);
      setBusy('');
      if (thenClose) props.onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
      setAsking(null);
    }
  };

  const close = () => (dirty ? setAsking('close') : props.onClose());

  /** Vorbelegung für „Später senden“: die nächste volle Stunde, in Ortszeit. */
  const nextHour = () => {
    const d = new Date(Date.now() + 3600_000);
    d.setMinutes(0, 0, 0);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  const planSend = () => {
    const when = later ? new Date(later) : null;
    if (!when || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) return setError(t('Der Zeitpunkt muss in der Zukunft liegen.'));
    sendAt.current = when.toISOString();
    setLater(null);
    void send();
  };

  const insertTable = () => {
    if (!table) return;
    const rows = Math.max(1, Math.min(30, table.rows));
    const columns = Math.max(1, Math.min(12, table.columns));
    setTable(null);
    const cell = '<td style="border:1px solid #999;padding:4px 8px;min-width:60px">&nbsp;</td>';
    const html = `<table style="border-collapse:collapse"><tbody>${`<tr>${cell.repeat(columns)}</tr>`.repeat(rows)}</tbody></table><p><br></p>`;
    restoreRange();
    document.execCommand('insertHTML', false, html);
    setDirty(true);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const limit = props.maxAttachMb * 1024 * 1024;
    const total = attachments.reduce((sum, a) => sum + a.size, 0) + Array.from(files).reduce((sum, file) => sum + file.size, 0);
    if (total > limit) {
      setError(t('Die Anlagen sind zusammen größer als {limit} MB. Die meisten Mailserver lehnen so große Nachrichten ab; die Grenze steht unter Datei → Anhänge.', { limit: props.maxAttachMb }));
      if (filePicker.current) filePicker.current.value = '';
      return;
    }
    setBusy(t('Anlage wird hochgeladen …'));
    setError('');
    try {
      for (const file of Array.from(files)) {
        const uploaded = await props.onUpload(file);
        setAttachments((list) => [...list, uploaded]);
      }
      setDirty(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
    if (filePicker.current) filePicker.current.value = '';
  };

  const format = (command: string, value?: string) => {
    editor.current?.focus();
    document.execCommand(command, false, value);
    setDirty(true);
  };

  const rememberRange = () => {
    const selection = window.getSelection();
    savedRange.current = selection && selection.rangeCount && editor.current?.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  };

  const restoreRange = () => {
    editor.current?.focus();
    const selection = window.getSelection();
    if (selection && savedRange.current) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
    }
  };

  const insertLink = () => {
    const address = (link || '').trim();
    setLink(null);
    if (!address) return;
    // Ohne Angabe eines Protokolls ist eine Webadresse gemeint.
    const url = /^(https?:|mailto:)/i.test(address) ? address : `https://${address}`;
    restoreRange();
    if (window.getSelection()?.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '%22')}">${url.replace(/[<>&]/g, '')}</a>`);
    else document.execCommand('createLink', false, url);
    setDirty(true);
  };

  /** Fügt ein Bild in den Text ein. Beim Senden wird daraus eine Anlage, auf die der Text verweist. */
  const insertImage = (files: FileList | null) => {
    const file = files?.[0];
    if (imagePicker.current) imagePicker.current.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError(t('Das Bild ist größer als 5 MB. Fügen Sie es bitte als Anlage an.'));
    const reader = new FileReader();
    reader.onload = () => {
      restoreRange();
      document.execCommand('insertImage', false, String(reader.result));
      setDirty(true);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className={`compose-backdrop${maximized ? ' is-max' : ''}`}>
      <div
        className="compose"
        role="dialog"
        aria-label={init.title}
        onKeyDown={(e) => {
          e.stopPropagation();
          if ((e.ctrlKey && e.key === 'Enter') || (e.altKey && e.key.toLowerCase() === 's')) {
            e.preventDefault();
            void send();
          } else if (e.ctrlKey && e.key.toLowerCase() === 's') {
            e.preventDefault();
            void save(false);
          } else if (e.key === 'Escape') {
            close();
          }
        }}
      >
        <div className="compose-title">
          <span>{t('{title} – Nachricht (HTML)', { title: subject.trim() || init.title })}</span>
          <button className="icon-button" onClick={props.onMinimize} title={t('Ablegen: Das Fenster bleibt offen und lässt sich unten rechts wieder holen')}>
            <Icon name="down" size={13} />
          </button>
          <button className="icon-button" onClick={() => setMaximized((m) => !m)} title={maximized ? t('Verkleinern') : t('Maximieren')}>
            <Icon name={maximized ? 'chevronDown' : 'file'} size={13} />
          </button>
          <button className="icon-button" onClick={close} title={t('Schließen')}><Icon name="close" size={14} /></button>
        </div>

        <div className="compose-toolbar">
          {FORMATS.map((f) => (
            <button key={f.command} className="tool" title={f.title} style={f.style} onMouseDown={(e) => e.preventDefault()} onClick={() => format(f.command)}>
              {f.icon ? <Icon name={f.icon} size={15} /> : f.text}
            </button>
          ))}
          <select className="tool-select" title={t('Schriftart')} defaultValue="" onChange={(e) => { if (e.target.value) format('fontName', e.target.value); e.target.value = ''; }}>
            <option value="" disabled>{t('Schriftart')}</option>
            {['Segoe UI', 'Arial', 'Calibri', 'Georgia', 'Times New Roman', 'Verdana', 'Courier New'].map((font) => (
              <option key={font} value={font} style={{ fontFamily: font }}>{font}</option>
            ))}
          </select>
          <select className="tool-select is-narrow" title={t('Schriftgröße')} defaultValue="" onChange={(e) => { if (e.target.value) format('fontSize', e.target.value); e.target.value = ''; }}>
            <option value="" disabled>{t('Größe')}</option>
            {[['1', '8'], ['2', '10'], ['3', '12'], ['4', '14'], ['5', '18'], ['6', '24'], ['7', '36']].map(([value, points]) => (
              <option key={value} value={value}>{points}</option>
            ))}
          </select>
          <label className="tool tool-color" title={t('Schriftfarbe')} onMouseDown={rememberRange}>
            A
            <input type="color" defaultValue="#c50f1f" onChange={(e) => { restoreRange(); format('foreColor', e.target.value); }} />
          </label>
          <button className="tool" title={t('Verweis einfügen')} onMouseDown={(e) => { e.preventDefault(); rememberRange(); }} onClick={() => setLink('')}>
            <Icon name="link" size={15} />
          </button>
          <button className="tool" title={t('Bild einfügen')} onMouseDown={(e) => { e.preventDefault(); rememberRange(); }} onClick={() => imagePicker.current?.click()}>
            <Icon name="image" size={15} />
          </button>
          <button className="tool" title={t('Tabelle einfügen')} onMouseDown={(e) => { e.preventDefault(); rememberRange(); }} onClick={() => setTable({ rows: 3, columns: 3 })}>
            <Icon name="table" size={15} />
          </button>
          <input ref={imagePicker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => insertImage(e.target.files)} />
          <span className="tool-separator" />
          <button className="tool is-wide" onClick={() => filePicker.current?.click()} title={t('Datei anfügen')}>
            <Icon name="attach" size={15} /> {t('Datei anfügen')}
          </button>
          <button className={`tool is-wide${importance === 'high' ? ' is-active' : ''}`} onClick={() => change(setImportance)(importance === 'high' ? 'normal' : 'high')} title={t('Wichtigkeit: hoch')}>
            <Icon name="important" size={15} className="tone-red" /> {t('Wichtigkeit: hoch')}
          </button>
          <button className={`tool is-wide${importance === 'low' ? ' is-active' : ''}`} onClick={() => change(setImportance)(importance === 'low' ? 'normal' : 'low')} title={t('Wichtigkeit: niedrig')}>
            <Icon name="down" size={15} className="tone-blue" /> {t('Wichtigkeit: niedrig')}
          </button>
          <button
            className={`tool is-wide${receipt ? ' is-active' : ''}`}
            title={t('Den Empfänger um eine Bestätigung bitten, dass er die Nachricht gelesen hat. Er kann sie verweigern.')}
            onClick={() => change(setReceipt)(!receipt)}
          >
            <Icon name="check" size={15} /> {t('Lesebestätigung')}
          </button>
          <button
            className="tool is-wide"
            title={props.signature ? t('Signatur an der Schreibmarke einfügen') : t('Noch keine Signatur hinterlegt – hier legen Sie eine an')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!props.signature) return props.onEditSignature();
              editor.current?.focus();
              document.execCommand('insertHTML', false, props.signature);
              setDirty(true);
            }}
          >
            <Icon name="pencil" size={15} /> {t('Signatur')}
          </button>
          <span className="tool-separator" />
          <button className="tool is-wide" onClick={() => setLater(nextHour())} title={t('Die Nachricht zu einem späteren Zeitpunkt senden. FreeLook muss dann laufen.')}>
            <Icon name="clock" size={15} /> {t('Später senden')}
          </button>
          <button className="tool is-wide" onClick={() => void save(false)} title={t('Entwurf speichern (Strg+S)')}>{t('Speichern')}</button>
          {!showBcc && <button className="tool is-wide" onClick={() => setShowBcc(true)}>{t('Bcc')}</button>}
          <input ref={filePicker} type="file" multiple hidden onChange={(e) => void addFiles(e.target.files)} />
        </div>

        <div className="compose-head">
          <button className="send-button" onClick={() => { sendAt.current = null; void send(); }} disabled={!!busy} title={t('Senden (Strg+Eingabe)')}>
            <Icon name="send" size={26} />
            <span>{t('Senden')}</span>
          </button>
          <div className="compose-fields">
            <div className="compose-row">
              <span className="compose-label">{t('Von')}</span>
              <div className="compose-input is-static">{props.account.name ? `${props.account.name} <${props.account.email}>` : props.account.email}</div>
            </div>
            <AddressField label={t('An')} value={to} contacts={props.contacts} autoFocus={!init.to} onChange={change(setTo)} />
            <AddressField label={t('Cc')} value={cc} contacts={props.contacts} onChange={change(setCc)} />
            {showBcc && <AddressField label={t('Bcc')} value={bcc} contacts={props.contacts} onChange={change(setBcc)} />}
            <div className="compose-row">
              <span className="compose-label">{t('Betreff')}</span>
              <div className="compose-input"><input value={subject} onChange={(e) => change(setSubject)(e.target.value)} /></div>
            </div>
            {attachments.length > 0 && (
              <div className="compose-row">
                <span className="compose-label">{t('Angefügt')}</span>
                <div className="compose-attachments">
                  {attachments.map((a, i) => (
                    <span className="compose-attachment" key={a.blobId + i}>
                      <Icon name="file" size={13} /> {a.name} <i>({formatSize(a.size)})</i>
                      <button title={t('Anlage entfernen')} onClick={() => change(setAttachments)(attachments.filter((_, j) => j !== i))}><Icon name="close" size={11} /></button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {later !== null && (
          <div className="compose-notice is-question">
            <span>{t('Senden am:')}</span>
            <input className="compose-link" type="datetime-local" autoFocus value={later} onChange={(e) => setLater(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setLater(null); } }} />
            <button className="button is-primary" onClick={planSend}>{t('Vormerken')}</button>
            <button className="button" onClick={() => setLater(null)}>{t('Abbrechen')}</button>
          </div>
        )}
        {table !== null && (
          <div className="compose-notice is-question">
            <span>{t('Tabelle:')}</span>
            <label className="compose-number">{t('Zeilen')} <input type="number" min={1} max={30} value={table.rows} onChange={(e) => setTable({ ...table, rows: Number(e.target.value) || 1 })} /></label>
            <label className="compose-number">{t('Spalten')} <input type="number" min={1} max={12} value={table.columns} onChange={(e) => setTable({ ...table, columns: Number(e.target.value) || 1 })} /></label>
            <button className="button is-primary" onClick={insertTable}>{t('Einfügen')}</button>
            <button className="button" onClick={() => setTable(null)}>{t('Abbrechen')}</button>
          </div>
        )}
        {link !== null && (
          <div className="compose-notice is-question">
            <span>{t('Adresse des Verweises:')}</span>
            <input
              className="compose-link"
              autoFocus
              value={link}
              placeholder="https://"
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') insertLink();
                if (e.key === 'Escape') { e.stopPropagation(); setLink(null); }
              }}
            />
            <button className="button is-primary" onClick={insertLink}>{t('Einfügen')}</button>
            <button className="button" onClick={() => setLink(null)}>{t('Abbrechen')}</button>
          </div>
        )}
        {(error || busy) && <div className={`compose-notice${error ? ' is-error' : ''}`}>{error || busy}</div>}
        {asking && (
          <div className="compose-notice is-question">
            <span>
              {asking === 'close'
                ? t('Möchten Sie die Änderungen an dieser Nachricht speichern?')
                : asking === 'subject'
                  ? t('Möchten Sie diese Nachricht ohne Betreff senden?')
                  : t('Sie erwähnen einen Anhang, haben aber keine Datei angefügt. Trotzdem senden?')}
            </span>
            {asking === 'close' ? (
              <>
                <button className="button is-primary" onClick={() => void save(true)}>{t('Ja')}</button>
                <button className="button" onClick={props.onClose}>{t('Nein')}</button>
              </>
            ) : (
              <button className="button is-primary" onClick={() => void send(true, asking === 'attachment')}>{t('Trotzdem senden')}</button>
            )}
            <button className="button" onClick={() => { sendAt.current = null; setAsking(null); }}>{t('Abbrechen')}</button>
          </div>
        )}

        <div
          className="compose-editor"
          ref={editor}
          contentEditable
          suppressContentEditableWarning
          spellCheck
          onInput={() => setDirty(true)}
          onPaste={(e) => {
            // Ein Bild oder eine Datei aus der Zwischenablage wird zur Anlage.
            if (e.clipboardData.files.length) {
              e.preventDefault();
              void addFiles(e.clipboardData.files);
            }
          }}
          onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
          onDrop={(e) => {
            if (e.dataTransfer.files.length) {
              e.preventDefault();
              void addFiles(e.dataTransfer.files);
            }
          }}
        />
      </div>
    </div>
  );
}
