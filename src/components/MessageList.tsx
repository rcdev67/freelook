import { t } from '../i18n';
import { useEffect, useRef, type DragEvent, type MouseEvent } from 'react';
import type { Folder, MessageSummary } from '../backend/types';
import { Icon } from '../icons';
import { displayName, folderName, groupByDate, listDate, showsRecipient } from '../util';

export function MessageList(props: {
  items: MessageSummary[];
  total: number;
  loading: boolean;
  folder: Folder | undefined;
  search: string;
  filter: 'all' | 'unread';
  /** Vorschauzeile unter dem Betreff anzeigen (Einstellung des Nutzers). */
  preview: boolean;
  selected: string[];
  onFilter: (filter: 'all' | 'unread') => void;
  onSelect: (id: string, event: { ctrl: boolean; shift: boolean }) => void;
  onOpen: (item: MessageSummary) => void;
  onFlag: (item: MessageSummary) => void;
  onDelete: (item: MessageSummary) => void;
  onContextMenu: (event: MouseEvent, item: MessageSummary) => void;
  onLoadMore: () => void;
}) {
  const recipient = showsRecipient(props.folder) && !props.search;
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = props.selected[props.selected.length - 1];

  // Die mit den Pfeiltasten gewählte Nachricht soll sichtbar bleiben.
  useEffect(() => {
    if (cursor) scroller.current?.querySelector(`[data-id="${CSS.escape(cursor)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const onDragStart = (event: DragEvent, item: MessageSummary) => {
    const ids = props.selected.includes(item.id) ? props.selected : [item.id];
    event.dataTransfer.setData('application/x-freelook-messages', JSON.stringify(ids));
    event.dataTransfer.effectAllowed = 'move';
  };

  const title = props.search ? t('Suchergebnisse') : props.folder ? folderName(props.folder) : '';

  return (
    <div className="message-list">
      <div className="list-header">
        <div className="list-filters">
          <button className={props.filter === 'all' ? 'is-current' : ''} onClick={() => props.onFilter('all')}>{t('Alle')}</button>
          <button className={props.filter === 'unread' ? 'is-current' : ''} onClick={() => props.onFilter('unread')}>{t('Ungelesen')}</button>
        </div>
        <div className="list-sort" title={title}>
          {t('Nach Datum')} <Icon name="down" size={12} />
        </div>
      </div>
      <div
        className="list-scroll"
        ref={scroller}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && props.items.length < props.total && !props.loading) props.onLoadMore();
        }}
      >
        {groupByDate(props.items).map((group) => (
          <div key={group.label}>
            <div className="list-group">
              <Icon name="chevronDown" size={11} /> {group.label}
            </div>
            {group.items.map((item) => {
              const who = recipient ? item.to : item.from;
              return (
                <div
                  key={item.id}
                  data-id={item.id}
                  className={`message-row${item.seen ? '' : ' is-unread'}${props.selected.includes(item.id) ? ' is-selected' : ''}`}
                  draggable
                  onDragStart={(e) => onDragStart(e, item)}
                  onClick={(e) => props.onSelect(item.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })}
                  onDoubleClick={() => props.onOpen(item)}
                  onContextMenu={(e) => props.onContextMenu(e, item)}
                >
                  <div className="row-line">
                    <span className="row-sender">
                      {item.draft && <span className="row-draft">{t('[Entwurf]')} </span>}
                      {who.length ? who.map(displayName).join('; ') : t('(kein Empfänger)')}
                    </span>
                    <span className="row-icons">
                      {item.importance === 'high' && <Icon name="important" size={14} className="tone-red" />}
                      {item.answered && <Icon name="reply" size={13} className="tone-purple" />}
                      {item.forwarded && <Icon name="forward" size={13} className="tone-blue" />}
                      {item.hasAttachment && <Icon name="attach" size={13} />}
                      <button
                        className={`row-action row-flag${item.flagged ? ' is-set' : ''}`}
                        title={item.flagged ? t('Kennzeichnung löschen') : t('Zur Nachverfolgung kennzeichnen')}
                        onClick={(e) => { e.stopPropagation(); props.onFlag(item); }}
                      >
                        <Icon name="flag" size={14} />
                      </button>
                      <button
                        className="row-action row-delete"
                        title={t('Löschen')}
                        onClick={(e) => { e.stopPropagation(); props.onDelete(item); }}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </span>
                  </div>
                  <div className="row-line">
                    <span className="row-subject">{item.subject || t('(Kein Betreff)')}</span>
                    <span className="row-date">{listDate(item.receivedAt)}</span>
                  </div>
                  {props.preview && <div className="row-preview">{item.preview || ' '}</div>}
                </div>
              );
            })}
          </div>
        ))}
        {props.loading && <div className="list-note">{t('Wird geladen …')}</div>}
        {!props.loading && props.items.length === 0 && (
          <div className="list-note">
            {props.search ? t('Für diese Suche wurde nichts gefunden.') : props.filter === 'unread' ? t('Keine ungelesenen Elemente.') : t('In dieser Ansicht gibt es keine Elemente.')}
          </div>
        )}
      </div>
    </div>
  );
}
