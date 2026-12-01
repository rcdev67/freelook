import { useState } from 'react';
import type { AccountInfo, Folder } from '../backend/types';
import { MAIL_CATEGORIES } from '../categories';
import { t } from '../i18n';
import { Icon } from '../icons';
import type { Rule, RuleAction } from '../rules';
import { childrenOf, folderName, uid } from '../util';
import { Modal } from './Dialogs';

const ACTIONS: { id: RuleAction; label: string }[] = [
  { id: 'move', label: t('in einen Ordner verschieben') },
  { id: 'category', label: t('einer Kategorie zuordnen') },
  { id: 'read', label: t('als gelesen markieren') },
  { id: 'flag', label: t('zur Nachverfolgung kennzeichnen') },
  { id: 'delete', label: t('löschen (in „Gelöschte Elemente“)') },
];

const flat = (all: Folder[], parentId: string | null = null, depth = 0): { folder: Folder; depth: number }[] =>
  childrenOf(all, parentId).flatMap((f) => [{ folder: f, depth }, ...flat(all, f.id, depth + 1)]);

export function RulesDialog(props: {
  rules: Rule[];
  accounts: AccountInfo[];
  folders: Record<string, Folder[]>;
  /** Das Konto, für das eine neue Regel zuerst gilt. */
  accountId: string | null;
  onChange: (rules: Rule[]) => void;
  /** Wendet die Regeln auf die Nachrichten an, die gerade in der Liste stehen. */
  onApplyNow: () => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(props.rules[0]?.id || null);
  const rule = props.rules.find((r) => r.id === selected) || null;
  const update = (patch: Partial<Rule>) => props.onChange(props.rules.map((r) => (r.id === selected ? { ...r, ...patch } : r)));

  const add = () => {
    const accountId = props.accountId || props.accounts[0]?.id || '';
    const created: Rule = {
      id: uid(), name: t('Neue Regel'), enabled: true, accountId, from: '', to: '', subject: '',
      action: 'move', folderId: '', category: MAIL_CATEGORIES[0].id,
    };
    props.onChange([...props.rules, created]);
    setSelected(created.id);
  };

  const remove = (id: string) => {
    const rest = props.rules.filter((r) => r.id !== id);
    props.onChange(rest);
    if (selected === id) setSelected(rest[0]?.id || null);
  };

  const noCondition = !!rule && !rule.from.trim() && !rule.to.trim() && !rule.subject.trim();
  const noTarget = !!rule && rule.action === 'move' && !rule.folderId;

  return (
    <Modal
      title={t('Regeln')}
      width={780}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-left" onClick={props.onApplyNow} disabled={!props.rules.some((r) => r.enabled)}>{t('Jetzt auf diesen Ordner anwenden')}</button>
          <button className="button is-primary" onClick={props.onClose}>{t('Schließen')}</button>
        </>
      }
    >
      <p className="modal-text">
        {t('Regeln sortieren neue Nachrichten im Posteingang. FreeLook wendet sie selbst an, solange das Programm läuft; für jede Nachricht gilt die erste zutreffende Regel.')}
      </p>
      <div className="rules">
        <div className="rules-list">
          {props.rules.map((r) => (
            <div key={r.id} className={`rules-row${r.id === selected ? ' is-selected' : ''}`} onClick={() => setSelected(r.id)}>
              <input
                type="checkbox"
                checked={r.enabled}
                title={t('Regel ein- oder ausschalten')}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => props.onChange(props.rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))}
              />
              <span>{r.name || t('Neue Regel')}</span>
              <button className="icon-button" title={t('Regel löschen')} onClick={(e) => { e.stopPropagation(); remove(r.id); }}><Icon name="trash" size={14} /></button>
            </div>
          ))}
          <button className="button rules-add" onClick={add} disabled={!props.accounts.length}><Icon name="plus" size={14} /> {t('Neue Regel')}</button>
        </div>
        <div className="rules-form">
          {rule ? (
            <>
              <label className="field"><span>{t('Name')}</span><input value={rule.name} onChange={(e) => update({ name: e.target.value })} /></label>
              <label className="field">
                <span>{t('Konto')}</span>
                <select value={rule.accountId} onChange={(e) => update({ accountId: e.target.value, folderId: '' })}>
                  {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
                </select>
              </label>
              <div className="rules-heading">{t('Wenn die Nachricht …')}</div>
              <label className="field"><span>{t('Von enthält')}</span><input value={rule.from} onChange={(e) => update({ from: e.target.value })} placeholder="name@example.org" /></label>
              <label className="field"><span>{t('An enthält')}</span><input value={rule.to} onChange={(e) => update({ to: e.target.value })} /></label>
              <label className="field"><span>{t('Betreff enthält')}</span><input value={rule.subject} onChange={(e) => update({ subject: e.target.value })} /></label>
              <div className="rules-heading">{t('… dann')}</div>
              <label className="field">
                <span>{t('Aktion')}</span>
                <select value={rule.action} onChange={(e) => update({ action: e.target.value as RuleAction })}>
                  {ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </label>
              {rule.action === 'move' && (
                <label className="field">
                  <span>{t('Ordner')}</span>
                  <select value={rule.folderId} onChange={(e) => update({ folderId: e.target.value })}>
                    <option value="">{t('– bitte wählen –')}</option>
                    {flat(props.folders[rule.accountId] || []).filter(({ folder }) => folder.role !== 'inbox').map(({ folder, depth }) => (
                      <option key={folder.id} value={folder.id}>{'  '.repeat(depth) + folderName(folder)}</option>
                    ))}
                  </select>
                </label>
              )}
              {rule.action === 'category' && (
                <label className="field">
                  <span>{t('Kategorie')}</span>
                  <select value={rule.category} onChange={(e) => update({ category: e.target.value })}>
                    {MAIL_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{t(c.name)}</option>)}
                  </select>
                </label>
              )}
              {noCondition && <p className="modal-error">{t('Die Regel hat noch keine Bedingung und trifft deshalb auf keine Nachricht zu.')}</p>}
              {noTarget && !noCondition && <p className="modal-error">{t('Bitte einen Ordner wählen, in den die Regel verschiebt.')}</p>}
            </>
          ) : (
            <div className="list-note">{t('Noch keine Regel. Mit „Neue Regel“ legen Sie die erste an.')}</div>
          )}
        </div>
      </div>
    </Modal>
  );
}
