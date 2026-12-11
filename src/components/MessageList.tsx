import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import type { Folder, MessageSummary, SortOrder } from '../backend/types';
import { MAIL_CATEGORIES } from '../categories';
import { t } from '../i18n';
import { Icon } from '../icons';
import type { ListRow } from '../threads';
import { dateGroup, displayName, folderName, listDate, showsRecipient } from '../util';
import { ContextMenu, type MenuItem } from './Dialogs';

const SORT_LABELS: Record<SortOrder['by'], string> = {
  date: t('Nach Datum'),
  from: t('Nach Absender'),
  subject: t('Nach Betreff'),
  size: t('Nach Größe'),
};

const SORT_NAMES: Record<SortOrder['by'], string> = {
  date: t('Datum'),
  from: t('Von'),
  subject: t('Betreff'),
  size: t('Größe'),
};

export function MessageList(props: {
  rows: ListRow[];
  /** Zahl der geladenen und der insgesamt vorhandenen Nachrichten, für das Nachladen beim Blättern. */
  loaded: number;
  total: number;
  loading: boolean;
  folder: Folder | undefined;
  search: string;
  /** Sucht die laufende Suche in allen Ordnern? */
  everywhere: boolean;
  filter: 'all' | 'unread';
  /** Vorschauzeile unter dem Betreff anzeigen (Einstellung des Nutzers). */
  preview: boolean;
  sort: SortOrder;
  selected: string[];
  /** Name des Ordners einer Nachricht, wenn die Liste aus mehreren Ordnern stammt. */
  folderLabel: (item: MessageSummary) => string | undefined;
  onFilter: (filter: 'all' | 'unread') => void;
  onSort: (sort: SortOrder) => void;
  onEverywhere: (everywhere: boolean) => void;
  onToggleThread: (thread: string) => void;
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const { sort } = props;

  // Die mit den Pfeiltasten gewählte Nachricht soll sichtbar bleiben.
  useEffect(() => {
    if (cursor) scroller.current?.querySelector(`[data-id="${CSS.escape(cursor)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const onDragStart = (event: DragEvent, item: MessageSummary) => {
    const ids = props.selected.includes(item.id) ? props.selected : [item.id];
    event.dataTransfer.setData('application/x-freelook-messages', JSON.stringify(ids));
    event.dataTransfer.effectAllowed = 'move';
  };

  const sortMenu = (event: MouseEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const by = (key: SortOrder['by']): MenuItem => ({
      label: SORT_NAMES[key],
      icon: sort.by === key ? 'check' : undefined,
      // Beim Wechsel der Spalte gilt die übliche Richtung: Datum und Größe absteigend, Namen von A bis Z.
      onClick: () => props.onSort({ by: key, ascending: key === 'from' || key === 'subject' }),
    });
    setMenu({
      x: box.right - 220,
      y: box.bottom + 2,
      items: [
        by('date'), by('from'), by('subject'), by('size'),
        { label: '', separator: true },
        { label: t('Aufsteigend'), icon: sort.ascending ? 'check' : undefined, onClick: () => props.onSort({ ...sort, ascending: true }) },
        { label: t('Absteigend'), icon: sort.ascending ? undefined : 'check', onClick: () => props.onSort({ ...sort, ascending: false }) },
      ],
    });
  };

  // Datumsgruppen gibt es nur, wenn nach Datum geordnet ist. Eingerückte Zeilen bleiben bei ihrem Kopf.
  const groups: { label: string | null; rows: ListRow[] }[] = [];
  for (const row of props.rows) {
    const label = sort.by === 'date' ? dateGroup(row.item.receivedAt) : null;
    const last = groups[groups.length - 1];
    if (last && (row.depth === 1 || last.label === label)) last.rows.push(row);
    else groups.push({ label, rows: [row] });
  }

  // Der Grund der Einträge wechselt über die ganze Liste hinweg, nicht je Gruppe neu.
  let counter = 0;

  return (
    <div className="message-list">
      <div className="list-header">
        <div className="list-filters">
          <button className={props.filter === 'all' ? 'is-current' : ''} onClick={() => props.onFilter('all')}>{t('Alle')}</button>
          <button className={props.filter === 'unread' ? 'is-current' : ''} onClick={() => props.onFilter('unread')}>{t('Ungelesen')}</button>
        </div>
        <button className="list-sort" onClick={sortMenu} title={t('Reihenfolge der Liste ändern')}>
          {SORT_LABELS[sort.by]} <Icon name={sort.ascending ? 'up' : 'down'} size={12} />
        </button>
      </div>
      {props.search && (
        <div className="list-scope">
          <span>{t('Suchen in:')}</span>
          <button className={props.everywhere ? '' : 'is-current'} onClick={() => props.onEverywhere(false)}>
            {props.folder ? folderName(props.folder) : t('Aktueller Ordner')}
          </button>
          <button className={props.everywhere ? 'is-current' : ''} onClick={() => props.onEverywhere(true)}>{t('Alle Ordner')}</button>
        </div>
      )}
      <div
        className="list-scroll"
        ref={scroller}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && props.loaded < props.total && !props.loading) props.onLoadMore();
        }}
      >
        {groups.map((group, index) => (
          <div key={(group.label || '') + index}>
            {group.label && (
              <div className="list-group">
                <Icon name="chevronDown" size={11} /> {group.label}
              </div>
            )}
            {group.rows.map((row) => {
              const position = counter++;
              const { item } = row;
              const who = recipient ? item.to : item.from;
              const where = props.folderLabel(item);
              return (
                <div
                  key={item.id}
                  data-id={item.id}
                  className={`message-row${item.seen ? '' : ' is-unread'}${props.selected.includes(item.id) ? ' is-selected' : ''}${row.depth ? ' is-child' : ''}${position % 2 ? ' is-alt' : ''}`}
                  draggable
                  onDragStart={(e) => onDragStart(e, item)}
                  onClick={(e) => props.onSelect(item.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })}
                  onDoubleClick={() => props.onOpen(item)}
                  onContextMenu={(e) => props.onContextMenu(e, item)}
                >
                  <div className="row-line">
                    {row.depth === 0 && row.count > 1 && (
                      <button
                        className="row-thread"
                        title={row.expanded ? t('Unterhaltung zuklappen') : t('Unterhaltung aufklappen')}
                        onClick={(e) => { e.stopPropagation(); props.onToggleThread(row.thread); }}
                      >
                        <Icon name={row.expanded ? 'chevronDown' : 'chevronRight'} size={11} />
                        {row.count}
                      </button>
                    )}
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
                    {item.categories.map((id) => {
                      const category = MAIL_CATEGORIES.find((c) => c.id === id);
                      return category ? <span key={id} className="row-category" style={{ background: category.color }} title={t(category.name)} /> : null;
                    })}
                    <span className="row-date">{listDate(item.receivedAt)}</span>
                  </div>
                  {props.preview && <div className="row-preview">{item.preview || ' '}</div>}
                  {where && <div className="row-folder"><Icon name="folder" size={11} /> {where}</div>}
                </div>
              );
            })}
          </div>
        ))}
        {props.loading && <div className="list-note">{t('Wird geladen …')}</div>}
        {!props.loading && props.rows.length === 0 && (
          <div className="list-note">
            {props.search ? t('Für diese Suche wurde nichts gefunden.') : props.filter === 'unread' ? t('Keine ungelesenen Elemente.') : t('In dieser Ansicht gibt es keine Elemente.')}
          </div>
        )}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
