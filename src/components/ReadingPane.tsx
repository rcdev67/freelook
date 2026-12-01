import { useEffect, useMemo, useState, type MouseEvent, type MutableRefObject } from 'react';
import { backend } from '../backend';
import type { Attachment, MessageFull } from '../backend/types';
import { MAIL_CATEGORIES } from '../categories';
import { t } from '../i18n';
import { Icon } from '../icons';
import { avatarColor, displayName, escapeHtml, formatAddresses, formatLong, formatSize, hasRemoteContent, initials, sanitize, textToHtml } from '../util';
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
</style></head><body>${html}</body></html>`;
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
    backend
      .blobDataUrl(props.accountId, attachment.blobId, attachment.type)
      .then((url) => alive && setData(url))
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [props.accountId, attachment]);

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
    const wanted = message.attachments.filter((a) => a.cid && a.type.startsWith('image/') && a.size < 5_000_000 && message.html!.includes('cid:' + a.cid));
    void Promise.all(
      wanted.map(async (a) => {
        try {
          return [a.cid!, await backend.blobDataUrl(accountId, a.blobId, a.type)] as const;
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
    return sanitize(message.html ?? textToHtml(message.text || ''));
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
