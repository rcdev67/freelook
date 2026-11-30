import { t } from '../i18n';
import { useState, type DragEvent, type MouseEvent } from 'react';
import type { AccountInfo, Folder } from '../backend/types';
import { Icon, type IconName } from '../icons';
import { childrenOf, folderName } from '../util';

export interface FolderRef {
  accountId: string;
  folderId: string;
}

const ROLE_ICONS: Record<string, IconName> = {
  inbox: 'inbox',
  drafts: 'pencil',
  sent: 'send',
  trash: 'trash',
  junk: 'junk',
  archive: 'archive',
};

/** Entwürfe zählen wie in Outlook alle Elemente, die übrigen Ordner die ungelesenen. */
function badge(folder: Folder): { text: string; total: boolean } | null {
  if (folder.role === 'drafts') return folder.total ? { text: `[${folder.total}]`, total: true } : null;
  return folder.unread ? { text: String(folder.unread), total: false } : null;
}

interface RowProps {
  accountId: string;
  folder: Folder;
  all: Folder[];
  depth: number;
  current: FolderRef | null;
  collapsed: Set<string>;
  toggle: (key: string) => void;
  onSelect: (ref: FolderRef) => void;
  onDropMessages: (ref: FolderRef, ids: string[]) => void;
  onContextMenu: (event: MouseEvent, accountId: string, folder: Folder) => void;
}

function FolderRow(props: RowProps) {
  const { accountId, folder, all, depth, current } = props;
  const [dropTarget, setDropTarget] = useState(false);
  const children = childrenOf(all, folder.id);
  const key = `${accountId}/${folder.id}`;
  const open = !props.collapsed.has(key);
  const isCurrent = current?.accountId === accountId && current.folderId === folder.id;
  const count = badge(folder);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropTarget(false);
    const raw = event.dataTransfer.getData('application/x-freelook-messages');
    if (raw) props.onDropMessages({ accountId, folderId: folder.id }, JSON.parse(raw));
  };

  return (
    <>
      <div
        className={`folder-row${isCurrent ? ' is-current' : ''}${dropTarget ? ' is-drop' : ''}${folder.unread ? ' has-unread' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => props.onSelect({ accountId, folderId: folder.id })}
        onContextMenu={(e) => props.onContextMenu(e, accountId, folder)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-freelook-messages')) {
            e.preventDefault();
            setDropTarget(true);
          }
        }}
        onDragLeave={() => setDropTarget(false)}
        onDrop={onDrop}
      >
        <span
          className="folder-twisty"
          onClick={(e) => {
            e.stopPropagation();
            if (children.length) props.toggle(key);
          }}
        >
          {children.length > 0 && <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />}
        </span>
        <Icon name={folder.role ? ROLE_ICONS[folder.role] : 'folder'} size={16} />
        <span className="folder-name">{folderName(folder)}</span>
        {count && <span className={`folder-count${count.total ? ' is-total' : ''}`}>{count.text}</span>}
      </div>
      {open && children.map((child) => <FolderRow key={child.id} {...props} folder={child} depth={depth + 1} />)}
    </>
  );
}

export function FolderPane(props: {
  accounts: AccountInfo[];
  folders: Record<string, Folder[]>;
  current: FolderRef | null;
  onSelect: (ref: FolderRef) => void;
  onDropMessages: (ref: FolderRef, ids: string[]) => void;
  onContextMenu: (event: MouseEvent, accountId: string, folder: Folder) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const shared = {
    current: props.current,
    collapsed,
    toggle,
    onSelect: props.onSelect,
    onDropMessages: props.onDropMessages,
    onContextMenu: props.onContextMenu,
  };

  // Favoriten: die drei meistgenutzten Ordner des ersten Kontos, wie Outlook sie vorbelegt.
  const first = props.accounts[0];
  const firstFolders = first ? props.folders[first.id] || [] : [];
  const favorites = ['inbox', 'sent', 'drafts']
    .map((role) => firstFolders.find((f) => f.role === role))
    .filter((f): f is Folder => !!f);

  return (
    <div className="folder-pane">
      {favorites.length > 0 && (
        <div className="folder-section">
          <div className="folder-heading" onClick={() => toggle('favorites')}>
            <Icon name={collapsed.has('favorites') ? 'chevronRight' : 'chevronDown'} size={12} />
            <span>{t('Favoriten')}</span>
          </div>
          {!collapsed.has('favorites') &&
            favorites.map((folder) => (
              <FolderRow key={'fav-' + folder.id} {...shared} accountId={first.id} folder={folder} all={[]} depth={0} />
            ))}
        </div>
      )}
      {props.accounts.map((account) => {
        const all = props.folders[account.id] || [];
        const closed = collapsed.has('account/' + account.id);
        return (
          <div className="folder-section" key={account.id}>
            <div className="folder-heading" onClick={() => toggle('account/' + account.id)} title={account.serverUrl}>
              <Icon name={closed ? 'chevronRight' : 'chevronDown'} size={12} />
              <span>{account.email}</span>
            </div>
            {!closed &&
              childrenOf(all, null).map((folder) => (
                <FolderRow key={folder.id} {...shared} accountId={account.id} folder={folder} all={all} depth={0} />
              ))}
          </div>
        );
      })}
    </div>
  );
}
