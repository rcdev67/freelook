import { locale, t } from '../i18n';
import { useState } from 'react';
import type { Task } from '../backend/types';
import { Icon } from '../icons';
import { formatDate, startOfDay, uid } from '../util';
import { Modal } from './Dialogs';

export const newTask = (): Task => ({ id: '', title: '', due: null, done: false, important: false, notes: '' });

export type TaskFilter = 'open' | 'all' | 'done';

const overdue = (task: Task) => !task.done && !!task.due && new Date(task.due + 'T23:59:59') < new Date();

export function TasksView(props: {
  tasks: Task[];
  filter: TaskFilter;
  search: string;
  onChange: (task: Task) => void;
  onEdit: (task: Task) => void;
  onAdd: (title: string) => void;
}) {
  const [quick, setQuick] = useState('');
  const needle = props.search.trim().toLowerCase();
  const list = props.tasks
    .filter((task) => (props.filter === 'all' ? true : props.filter === 'done' ? task.done : !task.done))
    .filter((task) => !needle || task.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title, locale));

  return (
    <div className="tasks">
      <div className="tasks-quick">
        <Icon name="plus" size={16} />
        <input
          placeholder={t('Neue Aufgabe eingeben und mit der Eingabetaste anlegen')}
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && quick.trim()) {
              props.onAdd(quick.trim());
              setQuick('');
            }
          }}
        />
      </div>
      <div className="tasks-head"><span /><span>{t('Betreff')}</span><span>{t('Fällig am')}</span><span /></div>
      <div className="tasks-list">
        {list.length === 0 && <div className="list-note">{t('In dieser Ansicht gibt es keine Aufgaben.')}</div>}
        {list.map((task) => (
          <div key={task.id} className={`task-row${task.done ? ' is-done' : ''}${overdue(task) ? ' is-overdue' : ''}`} onDoubleClick={() => props.onEdit(task)}>
            <button className={`task-check${task.done ? ' is-set' : ''}`} title={task.done ? t('Als nicht erledigt markieren') : t('Als erledigt markieren')} onClick={() => props.onChange({ ...task, done: !task.done })}>
              {task.done && <Icon name="check" size={12} />}
            </button>
            <span className="task-title" onClick={() => props.onEdit(task)}>{task.title}</span>
            <span className="task-due">{task.due ? formatDate(startOfDay(new Date(task.due + 'T00:00'))) : t('Kein Datum')}</span>
            <button className={`row-action row-flag${task.important ? ' is-set' : ''}`} title={t('Wichtig')} onClick={() => props.onChange({ ...task, important: !task.important })}>
              <Icon name="flag" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TaskDialog(props: { task: Task; onSave: (task: Task) => void; onDelete: (id: string) => void; onClose: () => void }) {
  const [form, setForm] = useState(props.task);
  const isNew = !props.task.id;
  const valid = !!form.title.trim();
  const save = () => valid && props.onSave({ ...form, title: form.title.trim(), id: form.id || uid() });
  return (
    <Modal
      title={isNew ? t('Neue Aufgabe') : t('Aufgabe')}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          {!isNew && <button className="button is-left" onClick={() => props.onDelete(form.id)}><Icon name="trash" size={14} /> {t('Löschen')}</button>}
          <button className="button is-primary" onClick={save} disabled={!valid}>{t('Speichern & schließen')}</button>
          <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
        </>
      }
    >
      <label className="field"><span>{t('Betreff')}</span><input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} /></label>
      <label className="field"><span>{t('Fällig am')}</span><input type="date" value={form.due || ''} onChange={(e) => setForm({ ...form, due: e.target.value || null })} /></label>
      <label className="field is-check"><input type="checkbox" checked={form.important} onChange={(e) => setForm({ ...form, important: e.target.checked })} /><span>{t('Wichtig')}</span></label>
      <label className="field is-check"><input type="checkbox" checked={form.done} onChange={(e) => setForm({ ...form, done: e.target.checked })} /><span>{t('Erledigt')}</span></label>
      <label className="field is-top"><span>{t('Notizen')}</span><textarea rows={5} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
    </Modal>
  );
}
