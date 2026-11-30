import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { backend } from '../backend';
import type { Attachment, MessageFull } from '../backend/types';
import { t } from '../i18n';
import { Icon } from '../icons';
import { avatarColor, displayName, formatLong, formatSize, hasRemoteContent, initials, sanitize, textToHtml } from '../util';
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
const previewKind = (a: Attachment): 'image' | 'text' | null =>
  /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.type) ? 'image' : /^text\/(plain|csv|markdown)$/i.test(a.type) || /\.(txt|csv|md|log)$/i.test(a.name) ? 'text' : null;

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
  const openMenu = (event: MouseEvent, a: Attachment) => {
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({
      x: box.left,
      y: box.bottom + 2,
      items: [
        { label: t('Vorschau'), icon: 'image', disabled: !previewKind(a), onClick: () => setPreview(a) },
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
          {message.subject || t('(Kein Betreff)')}
        </div>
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
                  onDoubleClick={() => (previewKind(a) ? setPreview(a) : save(a))}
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
