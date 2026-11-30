import { t } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import { backend } from '../backend';
import type { Attachment, MessageFull } from '../backend/types';
import { Icon } from '../icons';
import { avatarColor, displayName, formatLong, formatSize, hasRemoteContent, initials, sanitize, textToHtml } from '../util';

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

function AttachmentChip({ attachment, onSave }: { attachment: Attachment; onSave: () => void }) {
  const extension = (attachment.name.split('.').pop() || '').slice(0, 4).toUpperCase();
  return (
    <button className="attachment" onClick={onSave} title={t('{name} speichern', { name: attachment.name })}>
      <span className="attachment-type">{extension || 'DAT'}</span>
      <span className="attachment-text">
        <span className="attachment-name">{attachment.name}</span>
        <span className="attachment-size">{formatSize(attachment.size)}</span>
      </span>
      <Icon name="chevronDown" size={12} />
    </button>
  );
}

export function ReadingPane(props: {
  accountId: string | null;
  message: MessageFull | null;
  loading: boolean;
  selectedCount: number;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: () => void;
  onEditDraft: () => void;
  onError: (message: string) => void;
}) {
  const { message, accountId } = props;
  const [allowRemote, setAllowRemote] = useState(false);
  const [inline, setInline] = useState<Record<string, string>>({});

  useEffect(() => {
    setAllowRemote(false);
    setInline({});
  }, [message?.id]);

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
            {files.map((a) => (
              <AttachmentChip
                key={a.blobId + a.name}
                attachment={a}
                onSave={() => accountId && backend.saveAttachment(accountId, a).catch((e: Error) => props.onError(e.message))}
              />
            ))}
          </div>
        )}
      </div>
      <iframe
        className="reading-body"
        title={t('Nachricht')}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={frameDocument(body, allowRemote)}
      />
    </div>
  );
}
