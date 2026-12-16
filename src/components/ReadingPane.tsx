import { useEffect, useMemo, useState, type MouseEvent, type MutableRefObject } from 'react';
import { backend } from '../backend';
import type { Attachment, CalEvent, EmbeddedMessage, Invite, InviteAnswer, MessageFull } from '../backend/types';
import { MAIL_CATEGORIES } from '../categories';
import { locale, t } from '../i18n';
import { Icon } from '../icons';
import { avatarColor, displayName, escapeHtml, formatAddresses, formatLong, formatSize, hasRemoteContent, initials, sanitizeMail, textToHtml } from '../util';
import { ContextMenu, Modal, type MenuItem } from './Dialogs';

/**
 * Baut das Dokument für den Rahmen des Lesebereichs. Der Rahmen führt keine
 * Skripte aus (sandbox), und seine eigene Inhaltsrichtlinie lässt Bilder aus
 * dem Netz erst zu, wenn der Nutzer sie für diese Nachricht freigibt.
 */
function frameDocument(html: string, allowRemote: boolean): string {
  const images = allowRemote ? 'data: https: http:' : 'data:';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${images}; font-src data:">
<base target="_blank">
<style>
  html { color-scheme: light; }
  body { font-family: "Segoe UI", system-ui, sans-serif; font-size: 14px; line-height: 1.45; color: #242424; margin: 0; padding: 4px 20px 24px; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  blockquote { margin: 8px 0 8px 4px; padding-left: 10px; border-left: 2px solid #c8c8c8; color: #505050; }
  pre { white-space: pre-wrap; }
  a { color: #0f6cbd; }
  table { max-width: 100%; }
  .fl-note { color: #616161; font-style: italic; margin: 12px 0; }
  .fl-embedded { margin-top: 18px; padding-top: 12px; border-top: 1px solid #d1d1d1; }
  .fl-embedded:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
  .fl-embedded-title { font-weight: 600; color: #424242; margin-bottom: 8px; }
  .fl-embedded-head { margin-bottom: 12px; padding: 8px 12px; border-left: 3px solid #0f6cbd; background: #f5f5f5; font-size: 13px; }
  .fl-embedded-head b { display: inline-block; min-width: 5.5em; }
</style></head><body>${html}</body></html>`;
}

/**
 * Chromium nimmt keine Adresse über 2 MB an, auch keine data:-Adresse eines
 * Bildes. Größere eingebettete Bilder – Fotos aus Outlook etwa – erschienen
 * sonst als zerbrochenes Bild. Sie werden deshalb verkleinert eingesetzt.
 */
const URL_LIMIT = 1_900_000;

async function fitImage(dataUrl: string): Promise<string> {
  if (dataUrl.length <= URL_LIMIT) return dataUrl;
  const comma = dataUrl.indexOf(',');
  const type = dataUrl.slice(5, dataUrl.indexOf(';'));
  const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  try {
    let scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d')!;
      // JPEG kennt keine Durchsichtigkeit; ein weißer Grund entspricht dem Lesebereich.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const smaller = canvas.toDataURL('image/jpeg', 0.85);
      if (smaller.length <= URL_LIMIT) return smaller;
      scale *= 0.7;
    }
    return '';
  } finally {
    bitmap.close();
  }
}

/** Ob ein Nachrichtentext nichts zu zeigen hat: kein Wort und kein Bild. */
function isBlank(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, title').forEach((node) => node.remove());
  return !doc.body.textContent?.trim() && !doc.body.querySelector('img, svg, video, hr');
}

/** Eine als Anlage mitgeschickte Nachricht, mit einem Kopf wie beim Weiterleiten. */
function embeddedHtml(message: EmbeddedMessage): string {
  const line = (label: string, value: string) => (value ? `<div><b>${escapeHtml(label)}</b> ${escapeHtml(value)}</div>` : '');
  const head = line(t('Von:'), formatAddresses(message.from)) + line(t('Gesendet:'), message.date ? formatLong(message.date) : '') +
    line(t('An:'), formatAddresses(message.to)) + line(t('Cc:'), formatAddresses(message.cc)) + line(t('Betreff:'), message.subject) +
    line(t('Anlagen:'), message.attachments.join('; '));
  return `<div class="fl-embedded"><div class="fl-embedded-title">${escapeHtml(t('Angehängte Nachricht'))}</div><div class="fl-embedded-head">${head}</div>` +
    `${sanitizeMail(message.html ?? textToHtml(message.text || ''))}</div>`;
}

/** Was statt eines leeren Lesebereichs steht, wenn eine Nachricht keinen Text hat. */
function emptyNote(message: MessageFull): string {
  if (message.attachments.some((a) => /^winmail\.dat$/i.test(a.name) || /ms-tnef/i.test(a.type))) {
    return t('Der Text dieser Nachricht steckt in der Anlage „winmail.dat“. Dieses Format verschickt nur Outlook zusammen mit Exchange, und FreeLook kann es noch nicht lesen. Bitten Sie den Absender, Ihnen im Format HTML statt Rich-Text zu schreiben.');
  }
  return message.attachments.some((a) => !a.inline) ? t('Diese Nachricht enthält keinen Text, nur die Anlagen oben.') : t('Diese Nachricht enthält keinen Text.');
}

/** Bilder und Textdateien lassen sich gefahrlos in der App zeigen; alles andere wird nur gespeichert. */
const previewKind = (a: Attachment): 'image' | 'text' | 'pdf' | null =>
  /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.type)
    ? 'image'
    : /^application\/pdf$/i.test(a.type) || /\.pdf$/i.test(a.name)
      ? 'pdf'
      : /^text\/(plain|csv|markdown)$/i.test(a.type) || /\.(txt|csv|md|log)$/i.test(a.name)
        ? 'text'
        : null;

function decodeText(dataUrl: string): string {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

function Preview(props: { accountId: string; attachment: Attachment; onSave: () => void; onClose: () => void }) {
  const { attachment } = props;
  const kind = previewKind(attachment);
  const [data, setData] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    backend
      .blobDataUrl(props.accountId, attachment.blobId, attachment.type)
      .then((url) => {
        if (!alive) return;
        // Bilder über eine blob:-Adresse: Eine data:-Adresse über 2 MB nimmt Chromium nicht an, und Fotos sind oft größer.
        if (kind === 'image') {
          const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
          objectUrl = URL.createObjectURL(new Blob([bytes], { type: attachment.type }));
          setData(objectUrl);
        } else {
          setData(url);
        }
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [props.accountId, attachment, kind]);

  return (
    <Modal
      title={attachment.name}
      width={860}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" onClick={props.onSave}><Icon name="download" size={14} /> {t('Speichern')}</button>
          <button className="button" onClick={props.onClose}>{t('Schließen')}</button>
        </>
      }
    >
      {error && <p className="modal-error">{error}</p>}
      {!error && data === null && <p className="modal-text">{t('Wird geladen …')}</p>}
      {data !== null && kind === 'image' && <img className="preview-image" src={data} alt={attachment.name} />}
      {data !== null && kind === 'text' && <pre className="preview-text">{decodeText(data).slice(0, 200_000)}</pre>}
    </Modal>
  );
}

/** Was der Lesebereich für Besprechungsanfragen braucht. */
export interface InviteActions {
  /** Die Termine im Kalender; daran zeigt sich, ob eine Besprechung schon eingetragen ist. */
  events: CalEvent[];
  onAnswer: (blobId: string, invite: Invite, answer: InviteAnswer) => Promise<void>;
  /** Entfernt eine abgesagte Besprechung aus dem Kalender. */
  onRemove: (invite: Invite) => Promise<void>;
  /** Vermerkt die Antwort eines Teilnehmers im eigenen Termin. */
  onReply: (blobId: string, event: CalEvent) => Promise<void>;
}

const ANSWER_DONE: Record<InviteAnswer, string> = {
  accepted: t('Sie haben zugesagt. Der Termin steht im Kalender.'),
  tentative: t('Sie haben mit Vorbehalt zugesagt. Der Termin steht im Kalender.'),
  declined: t('Sie haben abgesagt.'),
};

const REPLY_TEXT: Record<string, string> = {
  accepted: t('{name} hat zugesagt.'),
  tentative: t('{name} hat mit Vorbehalt zugesagt.'),
  declined: t('{name} hat abgesagt.'),
  'needs-action': t('{name} hat noch nicht geantwortet.'),
};

function inviteTime(invite: Invite): string {
  const start = new Date(invite.start);
  const end = new Date(invite.end);
  const sameDay = start.toDateString() === end.toDateString();
  if (invite.allDay) return sameDay ? start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : `${start.toLocaleDateString(locale)} – ${end.toLocaleDateString(locale)}`;
  const time = (d: Date) => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return sameDay ? `${day}, ${time(start)} – ${time(end)}` : `${day}, ${time(start)} – ${end.toLocaleDateString(locale)}, ${time(end)}`;
}

/** Steckt in der Nachricht eine Besprechungsanfrage, Absage oder Antwort, zeigt diese Leiste sie mit den passenden Schaltflächen. */
function InviteBar(props: { accountId: string; message: MessageFull; actions: InviteActions; onError: (message: string) => void }) {
  const { message, accountId, actions } = props;
  const part = message.attachments.find((a) => (/^text\/calendar/i.test(a.type) || /\.ics$/i.test(a.name)) && a.size < 2_000_000);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    setInvite(null);
    setDone('');
    if (!part) return;
    let alive = true;
    backend.readInvite(accountId, part.blobId).then((found) => alive && setInvite(found)).catch(() => undefined);
    return () => { alive = false; };
  }, [accountId, part?.blobId]);

  if (!part || !invite || invite.method === 'OTHER') return null;
  const known = actions.events.find((e) => e.uid && e.uid === invite.uid);
  const run = (work: () => Promise<void>, after: string) => {
    setBusy(true);
    work().then(() => setDone(after)).catch((e: Error) => props.onError(e.message)).finally(() => setBusy(false));
  };
  const details = (
    <div className="invite-details">
      <strong>{invite.title || t('(Kein Betreff)')}</strong>
      <span>{inviteTime(invite)}{invite.recurring ? ` · ${t('Serie')}` : ''}</span>
      {invite.location && <span>{invite.location}</span>}
    </div>
  );

  if (invite.method === 'REQUEST') {
    return (
      <div className="invite">
        <Icon name="calendar" size={18} />
        <div className="invite-main">
          <div className="invite-kind">{t('Besprechungsanfrage von {name}', { name: invite.organizer ? invite.organizer.name || invite.organizer.email : t('unbekannt') })}</div>
          {details}
          {done ? <div className="invite-done">{done}</div> : known && <div className="invite-done">{t('Dieser Termin steht schon in Ihrem Kalender. Eine neue Antwort ersetzt die bisherige.')}</div>}
        </div>
        {!done && (
          <div className="invite-actions">
            <button className="button" disabled={busy} onClick={() => run(() => actions.onAnswer(part.blobId, invite, 'accepted'), ANSWER_DONE.accepted)}><Icon name="check" size={14} /> {t('Zusagen')}</button>
            <button className="button" disabled={busy} onClick={() => run(() => actions.onAnswer(part.blobId, invite, 'tentative'), ANSWER_DONE.tentative)}>{t('Mit Vorbehalt')}</button>
            <button className="button" disabled={busy} onClick={() => run(() => actions.onAnswer(part.blobId, invite, 'declined'), ANSWER_DONE.declined)}><Icon name="close" size={14} /> {t('Ablehnen')}</button>
          </div>
        )}
      </div>
    );
  }

  if (invite.method === 'CANCEL') {
    return (
      <div className="invite is-cancel">
        <Icon name="calendar" size={18} />
        <div className="invite-main">
          <div className="invite-kind">{t('Diese Besprechung wurde abgesagt.')}</div>
          {details}
          {done && <div className="invite-done">{done}</div>}
        </div>
        {!done && known && (
          <div className="invite-actions">
            <button className="button" disabled={busy} onClick={() => run(() => actions.onRemove(invite), t('Der Termin wurde aus dem Kalender entfernt.'))}><Icon name="trash" size={14} /> {t('Aus dem Kalender entfernen')}</button>
          </div>
        )}
      </div>
    );
  }

  const answered = invite.attendees[0];
  if (!answered) return null;
  const before = known?.attendees?.find((a) => a.email.toLowerCase() === answered.email.toLowerCase());
  return (
    <div className="invite">
      <Icon name="calendar" size={18} />
      <div className="invite-main">
        <div className="invite-kind">{t(REPLY_TEXT[answered.status], { name: answered.name || answered.email })}</div>
        {details}
        {done && <div className="invite-done">{done}</div>}
      </div>
      {!done && known && before && before.status !== answered.status && (
        <div className="invite-actions">
          <button className="button" disabled={busy} onClick={() => run(() => actions.onReply(part.blobId, known), t('Die Antwort ist im Termin vermerkt.'))}>{t('Im Termin vermerken')}</button>
        </div>
      )}
    </div>
  );
}

export function ReadingPane(props: {
  accountId: string | null;
  message: MessageFull | null;
  loading: boolean;
  selectedCount: number;
  /** Bilder aus dem Internet ohne Nachfrage laden (Einstellung des Nutzers). */
  autoImages: boolean;
  /** Die Nachricht füllt den ganzen Arbeitsbereich; dann gibt es eine Schaltfläche zum Schließen. */
  zoomed: boolean;
  onClose: () => void;
  /** Hier legt der Lesebereich seine Druckfunktion ab, damit Strg+P sie erreicht. */
  printRef: MutableRefObject<(() => void) | null>;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: () => void;
  onEditDraft: () => void;
  onError: (message: string) => void;
  onStatus: (message: string) => void;
  invites: InviteActions;
}) {
  const { message, accountId } = props;
  const [allowRemote, setAllowRemote] = useState(props.autoImages);
  const [inline, setInline] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);

  useEffect(() => {
    setAllowRemote(props.autoImages);
    setInline({});
    setPreview(null);
  }, [message?.id, props.autoImages]);

  // Eingebettete Bilder (cid:) kommen als Anhang; sie werden nachgeladen und eingesetzt.
  useEffect(() => {
    if (!message?.html || !accountId) return;
    let alive = true;
    const wanted = message.attachments.filter((a) => a.cid && a.type.startsWith('image/') && a.size < 30_000_000 && message.html!.includes('cid:' + a.cid));
    void Promise.all(
      wanted.map(async (a) => {
        try {
          return [a.cid!, await fitImage(await backend.blobDataUrl(accountId, a.blobId, a.type))] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (alive) setInline(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => !!p)));
    });
    return () => { alive = false; };
  }, [message, accountId]);

  const clean = useMemo(() => {
    if (!message) return '';
    const main = sanitizeMail(message.html ?? textToHtml(message.text || ''));
    const attached = (message.embedded || []).map(embeddedHtml).join('');
    if (!isBlank(main)) return main + attached;
    // Kein Text: lieber die angehängte Nachricht oder ein Hinweis als eine leere weiße Fläche.
    return attached || `<p class="fl-note">${escapeHtml(emptyNote(message))}</p>`;
  }, [message]);

  const body = useMemo(() => {
    let html = clean;
    for (const [cid, url] of Object.entries(inline)) html = html.split('cid:' + cid).join(url);
    return html;
  }, [clean, inline]);

  /** Druckt die Nachricht mit einem Kopf aus Absender, Datum, Empfängern und Betreff, wie Outlook es tut. */
  const print = () => {
    if (!message) return;
    const line = (label: string, value: string) => (value ? `<div><b>${escapeHtml(label)}</b> ${escapeHtml(value)}</div>` : '');
    const files = message.attachments.filter((a) => !a.inline).map((a) => a.name).join('; ');
    const head =
      line(t('Von:'), formatAddresses(message.from)) + line(t('Gesendet:'), formatLong(message.receivedAt)) + line(t('An:'), formatAddresses(message.to)) +
      line(t('Cc:'), formatAddresses(message.cc)) + line(t('Betreff:'), message.subject) + line(t('Anlagen:'), files);
    const images = allowRemote ? 'data: https: http:' : 'data:';
    const page = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${images}; font-src data:">
<title>${escapeHtml(message.subject || 'FreeLook')}</title>
<style>
  body { font-family: "Segoe UI", system-ui, sans-serif; font-size: 11pt; line-height: 1.4; color: #000; margin: 0; overflow-wrap: anywhere; }
  .head { margin-bottom: 14px; padding-bottom: 10px; border-bottom: 2px solid #000; }
  .head b { display: inline-block; min-width: 5.5em; }
  img { max-width: 100%; height: auto; }
  blockquote { margin: 8px 0 8px 4px; padding-left: 10px; border-left: 2px solid #999; }
</style></head><body><div class="head">${head}</div>${body}</body></html>`;
    backend.printHtml(message.subject || 'FreeLook', page).catch((e: Error) => props.onError(e.message));
  };
  // Bei jedem Zeichnen neu ablegen: Die Funktion braucht den aktuellen Inhalt.
  useEffect(() => {
    props.printRef.current = message ? print : null;
  });

  if (!message) {
    return (
      <div className="reading-pane is-empty">
        <Icon name="mail" size={72} />
        <div>
          {props.loading ? t('Nachricht wird geladen …') : props.selectedCount > 1 ? t('{count} Elemente ausgewählt', { count: props.selectedCount }) : t('Wählen Sie ein Element zum Lesen aus')}
        </div>
      </div>
    );
  }

  const sender = message.from[0];
  const files = message.attachments.filter((a) => !a.inline);
  const save = (a: Attachment) => {
    if (accountId) backend.saveAttachment(accountId, a).catch((e: Error) => props.onError(e.message));
  };
  const saveAll = () => {
    if (!accountId) return;
    backend
      .saveAllAttachments(accountId, files)
      .then((count) => count && props.onStatus(t('{count} Anlagen wurden gespeichert.', { count })))
      .catch((e: Error) => props.onError(e.message));
  };
  /** PDF-Dateien zeigt ein eigenes Fenster, Bilder und Text der Dialog hier. */
  const show = (a: Attachment) => {
    if (previewKind(a) === 'pdf') {
      if (accountId) backend.previewPdf(accountId, a).catch((e: Error) => props.onError(e.message));
    } else setPreview(a);
  };
  const openMenu = (event: MouseEvent, a: Attachment) => {
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({
      x: box.left,
      y: box.bottom + 2,
      items: [
        { label: t('Vorschau'), icon: 'image', disabled: !previewKind(a), onClick: () => show(a) },
        { label: t('Speichern unter …'), icon: 'download', onClick: () => save(a) },
        { label: t('Alle Anlagen speichern …'), icon: 'folder', disabled: files.length < 2, onClick: saveAll },
      ],
    });
  };

  return (
    <div className="reading-pane">
      <div className="reading-head">
        <div className="reading-subject">
          {message.importance === 'high' && <Icon name="important" size={18} className="tone-red" />}
          <span className="reading-subject-text">{message.subject || t('(Kein Betreff)')}</span>
          <button className="icon-button" onClick={print} title={t('Drucken (Strg+P)')}><Icon name="print" size={16} /></button>
          {props.zoomed && <button className="icon-button" onClick={props.onClose} title={t('Schließen (Esc)')}><Icon name="close" size={16} /></button>}
        </div>
        {message.categories.length > 0 && (
          <div className="reading-categories">
            {message.categories.map((id) => {
              const category = MAIL_CATEGORIES.find((c) => c.id === id);
              return category ? <span key={id} style={{ background: category.color }}>{t(category.name)}</span> : null;
            })}
          </div>
        )}
        <div className="reading-meta">
          <div className="avatar" style={{ background: avatarColor(sender) }}>{initials(sender)}</div>
          <div className="reading-people">
            <div className="reading-from">
              {sender ? displayName(sender) : t('(unbekannter Absender)')}
              {sender?.name && <span className="reading-email"> &lt;{sender.email}&gt;</span>}
            </div>
            <div className="reading-to">
              <span>{t('An:')}</span> {message.to.map(displayName).join('; ') || '–'}
            </div>
            {message.cc.length > 0 && (
              <div className="reading-to">
                <span>{t('Cc:')}</span> {message.cc.map(displayName).join('; ')}
              </div>
            )}
          </div>
          <div className="reading-side">
            <div className="reading-actions">
              {message.draft ? (
                <button onClick={props.onEditDraft}><Icon name="pencil" size={16} /> {t('Bearbeiten')}</button>
              ) : (
                <>
                  <button onClick={props.onReply}><Icon name="reply" size={16} className="tone-purple" /> {t('Antworten')}</button>
                  <button onClick={props.onReplyAll}><Icon name="replyAll" size={16} className="tone-purple" /> {t('Allen antworten')}</button>
                  <button onClick={props.onForward}><Icon name="forward" size={16} className="tone-blue" /> {t('Weiterleiten')}</button>
                </>
              )}
            </div>
            <div className="reading-date">{formatLong(message.receivedAt)}</div>
          </div>
        </div>
        {(message.answered || message.forwarded) && (
          <div className="reading-info">
            <Icon name="info" size={14} />
            {message.answered ? t('Sie haben auf diese Nachricht geantwortet.') : t('Sie haben diese Nachricht weitergeleitet.')}
          </div>
        )}
        {accountId && !message.draft && <InviteBar accountId={accountId} message={message} actions={props.invites} onError={props.onError} />}
        {!allowRemote && hasRemoteContent(clean) && (
          <button className="reading-info is-action" onClick={() => setAllowRemote(true)}>
            <Icon name="info" size={14} />
            {t('Klicken Sie hier, um Bilder herunterzuladen. Zum Schutz Ihrer Privatsphäre wurden Bilder aus dem Internet nicht geladen.')}
          </button>
        )}
        {files.length > 0 && (
          <div className="attachments">
            {files.map((a) => {
              const extension = (a.name.split('.').pop() || '').slice(0, 4).toUpperCase();
              return (
                <button
                  className="attachment"
                  key={a.blobId + a.name}
                  title={a.name}
                  onClick={(e) => openMenu(e, a)}
                  onDoubleClick={() => (previewKind(a) ? show(a) : save(a))}
                  onContextMenu={(e) => openMenu(e, a)}
                >
                  <span className="attachment-type">{extension || 'DAT'}</span>
                  <span className="attachment-text">
                    <span className="attachment-name">{a.name}</span>
                    <span className="attachment-size">{formatSize(a.size)}</span>
                  </span>
                  <Icon name="chevronDown" size={12} />
                </button>
              );
            })}
            {files.length > 1 && (
              <button className="attachment is-all" onClick={saveAll}><Icon name="download" size={16} /> {t('Alle speichern')}</button>
            )}
          </div>
        )}
      </div>
      <iframe
        className="reading-body"
        title={t('Nachricht')}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={frameDocument(body, allowRemote)}
      />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {preview && accountId && <Preview accountId={accountId} attachment={preview} onSave={() => save(preview)} onClose={() => setPreview(null)} />}
    </div>
  );
}
