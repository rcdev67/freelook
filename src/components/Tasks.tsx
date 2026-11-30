import { useState } from 'react';
import type { Task } from '../backend/types';
import { Icon } from '../icons';
import { formatDate, startOfDay, uid } from '../util';
import { Modal } from './Dialogs';

export const newTask = (): Task => ({ id: '', title: '', due: null, done: false, important: false, notes: '' });

export type TaskFilter = 'open' | 'all' | 'done';

const overdue = (t: Task) => !t.done && !!t.due && new Date(t.due + 'T23:59:59') < new Date();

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
    .filter((t) => (props.filter === 'all' ? true : props.filter === 'done' ? t.done : !t.done))
    .filter((t) => !needle || t.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title, 'de'));

  return (
    <div className="tasks">
      <div className="tasks-quick">
        <Icon name="plus" size={16} />
        <input
          placeholder="Neue Aufgabe eingeben und mit der Eingabetaste anlegen"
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
      <div className="tasks-head"><span /><span>Betreff</span><span>Fällig am</span><span /></div>
      <div className="tasks-list">
        {list.length === 0 && <div className="list-note">In dieser Ansicht gibt es keine Aufgaben.</div>}
        {list.map((t) => (
          <div key={t.id} className={`task-row${t.done ? ' is-done' : ''}${overdue(t) ? ' is-overdue' : ''}`} onDoubleClick={() => props.onEdit(t)}>
            <button className={`task-check${t.done ? ' is-set' : ''}`} title={t.done ? 'Als nicht erledigt markieren' : 'Als erledigt markieren'} onClick={() => props.onChange({ ...t, done: !t.done })}>
              {t.done && <Icon name="check" size={12} />}
            </button>
            <span className="task-title" onClick={() => props.onEdit(t)}>{t.title}</span>
            <span className="task-due">{t.due ? formatDate(startOfDay(new Date(t.due + 'T00:00'))) : 'Kein Datum'}</span>
            <button className={`row-action row-flag${t.important ? ' is-set' : ''}`} title="Wichtig" onClick={() => props.onChange({ ...t, important: !t.important })}>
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
      title={isNew ? 'Neue Aufgabe' : 'Aufgabe'}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          {!isNew && <button className="button is-left" onClick={() => props.onDelete(form.id)}><Icon name="trash" size={14} /> Löschen</button>}
          <button className="button is-primary" onClick={save} disabled={!valid}>Speichern &amp; schließen</button>
          <button className="button" onClick={props.onClose}>Abbrechen</button>
        </>
      }
    >
      <label className="field"><span>Betreff</span><input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} /></label>
      <label className="field"><span>Fällig am</span><input type="date" value={form.due || ''} onChange={(e) => setForm({ ...form, due: e.target.value || null })} /></label>
      <label className="field is-check"><input type="checkbox" checked={form.important} onChange={(e) => setForm({ ...form, important: e.target.checked })} /><span>Wichtig</span></label>
      <label className="field is-check"><input type="checkbox" checked={form.done} onChange={(e) => setForm({ ...form, done: e.target.checked })} /><span>Erledigt</span></label>
      <label className="field is-top"><span>Notizen</span><textarea rows={5} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
    </Modal>
  );
}
