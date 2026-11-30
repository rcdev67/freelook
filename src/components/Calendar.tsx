import { locale, t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { CalEvent } from '../backend/types';
import { Icon } from '../icons';
import { addDays, formatTime, sameDay, startOfDay, startOfWeek, toInputValue, uid } from '../util';
import { Modal } from './Dialogs';

export type CalendarViewMode = 'day' | 'workweek' | 'week' | 'month';

export const CATEGORIES: Record<string, { label: string; color: string }> = {
  blue: { label: t('Blaue Kategorie'), color: '#0f6cbd' },
  green: { label: t('Grüne Kategorie'), color: '#498205' },
  orange: { label: t('Orange Kategorie'), color: '#ca5010' },
  red: { label: t('Rote Kategorie'), color: '#c50f1f' },
  purple: { label: t('Lila Kategorie'), color: '#8764b8' },
};

// Monats- und Tagesnamen liefert das System in der Sprache der Oberfläche.
const monthYear = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });
const dayMonth = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' });
/** Montag bis Sonntag; der 1. Januar 2024 war ein Montag. */
const DAYS = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(2024, 0, 1 + i)));
const HOUR = 48;

export function newEvent(start: Date, allDay = false): CalEvent {
  const end = new Date(start.getTime() + (allDay ? 0 : 30 * 60_000));
  return { id: '', title: '', start: start.toISOString(), end: end.toISOString(), allDay, location: '', notes: '', category: 'blue' };
}

/** Die nächste halbe Stunde ab jetzt, am gewählten Tag. */
export function nextSlot(day: Date): Date {
  const now = new Date();
  const d = startOfDay(day);
  d.setHours(now.getHours(), now.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d;
}

const onDay = (e: CalEvent, day: Date) => new Date(e.start) < addDays(startOfDay(day), 1) && new Date(e.end) >= startOfDay(day);

export function stepDate(date: Date, view: CalendarViewMode, direction: number): Date {
  if (view === 'month') return new Date(date.getFullYear(), date.getMonth() + direction, 1);
  return addDays(date, direction * (view === 'day' ? 1 : 7));
}

export function rangeTitle(date: Date, view: CalendarViewMode): string {
  if (view === 'month') return monthYear.format(date);
  if (view === 'day') return fullDate.format(date);
  const from = startOfWeek(date);
  const to = addDays(from, view === 'workweek' ? 4 : 6);
  return fullDate.formatRange(from, to);
}

export function MiniCalendar(props: { date: Date; events: CalEvent[]; onPick: (date: Date) => void }) {
  const [month, setMonth] = useState(new Date(props.date.getFullYear(), props.date.getMonth(), 1));
  useEffect(() => setMonth(new Date(props.date.getFullYear(), props.date.getMonth(), 1)), [props.date]);
  const first = startOfWeek(month);
  const today = new Date();
  return (
    <div className="mini-calendar">
      <div className="mini-head">
        <button className="icon-button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="chevronLeft" size={12} /></button>
        <span>{monthYear.format(month)}</span>
        <button className="icon-button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="chevronRight" size={12} /></button>
      </div>
      <div className="mini-grid">
        {DAYS.map((d) => <span className="mini-weekday" key={d}>{d.slice(0, 2)}</span>)}
        {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((day) => (
          <button
            key={day.getTime()}
            className={`mini-day${day.getMonth() !== month.getMonth() ? ' is-other' : ''}${sameDay(day, today) ? ' is-today' : ''}${sameDay(day, props.date) ? ' is-selected' : ''}${props.events.some((e) => onDay(e, day)) ? ' has-events' : ''}`}
            onClick={() => props.onPick(day)}
          >
            {day.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

function Chip({ event, onOpen, showTime }: { event: CalEvent; onOpen: () => void; showTime?: boolean }) {
  const color = CATEGORIES[event.category]?.color || CATEGORIES.blue.color;
  return (
    <button className="event-chip" style={{ borderLeftColor: color, background: color + '26' }} onClick={(e) => { e.stopPropagation(); onOpen(); }} title={event.title}>
      {showTime && !event.allDay && <span className="event-time">{formatTime(new Date(event.start))} </span>}
      {event.title || t('(Kein Betreff)')}
    </button>
  );
}

function MonthView(props: { date: Date; events: CalEvent[]; onOpen: (e: CalEvent) => void; onCreate: (start: Date, allDay: boolean) => void; onPick: (d: Date) => void }) {
  const first = startOfWeek(new Date(props.date.getFullYear(), props.date.getMonth(), 1));
  const today = new Date();
  return (
    <div className="month-view">
      <div className="month-weekdays">{DAYS.map((d) => <div key={d}>{d}</div>)}</div>
      <div className="month-grid">
        {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((day) => {
          const events = props.events.filter((e) => onDay(e, day)).sort((a, b) => a.start.localeCompare(b.start));
          return (
            <div
              key={day.getTime()}
              className={`month-cell${day.getMonth() !== props.date.getMonth() ? ' is-other' : ''}${sameDay(day, today) ? ' is-today' : ''}`}
              onClick={() => props.onPick(day)}
              onDoubleClick={() => props.onCreate(day, true)}
            >
              <div className="month-date">{day.getDate() === 1 ? dayMonth.format(day) : day.getDate()}</div>
              {events.slice(0, 3).map((e) => <Chip key={e.id} event={e} showTime onOpen={() => props.onOpen(e)} />)}
              {events.length > 3 && <div className="month-more">{t('+{count} weitere', { count: events.length - 3 })}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Verteilt sich überschneidende Termine eines Tages auf Spalten nebeneinander. */
function layout(events: CalEvent[]): { event: CalEvent; column: number; columns: number }[] {
  const sorted = [...events].sort((a, b) => a.start.localeCompare(b.start));
  const ends: number[] = [];
  const placed = sorted.map((event) => {
    const start = new Date(event.start).getTime();
    let column = ends.findIndex((end) => end <= start);
    if (column < 0) column = ends.length;
    ends[column] = new Date(event.end).getTime();
    return { event, column };
  });
  return placed.map((p) => ({ ...p, columns: ends.length }));
}

function WeekView(props: { days: Date[]; events: CalEvent[]; onOpen: (e: CalEvent) => void; onCreate: (start: Date, allDay: boolean) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const today = new Date();
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 7 * HOUR;
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = (d: Date) => d.getHours() * 60 + d.getMinutes();

  return (
    <div className="week-view">
      <div className="week-head">
        <div className="week-gutter" />
        {props.days.map((day) => (
          <div key={day.getTime()} className={`week-day-head${sameDay(day, today) ? ' is-today' : ''}`} onDoubleClick={() => props.onCreate(day, true)}>
            <div className="week-day-name"><b>{day.getDate()}</b> {DAYS[(day.getDay() + 6) % 7]}</div>
            {props.events.filter((e) => e.allDay && onDay(e, day)).map((e) => <Chip key={e.id} event={e} onOpen={() => props.onOpen(e)} />)}
          </div>
        ))}
      </div>
      <div className="week-scroll" ref={scroller}>
        <div className="week-body" style={{ height: 24 * HOUR }}>
          <div className="week-gutter">
            {Array.from({ length: 24 }, (_, h) => <div key={h} className="week-hour" style={{ height: HOUR }}>{String(h).padStart(2, '0')}:00</div>)}
          </div>
          {props.days.map((day) => (
            <div
              key={day.getTime()}
              className={`week-column${sameDay(day, today) ? ' is-today' : ''}`}
              onDoubleClick={(e) => {
                const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                const start = startOfDay(day);
                start.setMinutes(Math.floor(y / (HOUR / 2)) * 30);
                props.onCreate(start, false);
              }}
            >
              {sameDay(day, now) && <div className="week-now" style={{ top: (minutes(now) / 60) * HOUR }} />}
              {layout(props.events.filter((e) => !e.allDay && sameDay(new Date(e.start), day))).map(({ event, column, columns }) => {
                const start = new Date(event.start);
                const end = new Date(event.end);
                const height = Math.max(((end.getTime() - start.getTime()) / 3_600_000) * HOUR, 20);
                const color = CATEGORIES[event.category]?.color || CATEGORIES.blue.color;
                return (
                  <button
                    key={event.id}
                    className="week-event"
                    style={{
                      top: (minutes(start) / 60) * HOUR,
                      height: Math.min(height, 24 * HOUR - (minutes(start) / 60) * HOUR),
                      left: `calc(${(column / columns) * 100}% + 1px)`,
                      width: `calc(${100 / columns}% - 6px)`,
                      borderLeftColor: color,
                      background: color + '26',
                    }}
                    onClick={(e) => { e.stopPropagation(); props.onOpen(event); }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <b>{event.title || t('(Kein Betreff)')}</b>
                    {event.location && <span>{event.location}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CalendarView(props: {
  date: Date;
  view: CalendarViewMode;
  events: CalEvent[];
  onDate: (date: Date) => void;
  onOpen: (event: CalEvent) => void;
  onCreate: (start: Date, allDay: boolean) => void;
}) {
  const { date, view } = props;
  const days = view === 'day' ? [startOfDay(date)] : Array.from({ length: view === 'workweek' ? 5 : 7 }, (_, i) => addDays(startOfWeek(date), i));
  return (
    <div className="calendar">
      <div className="calendar-bar">
        <button className="button" onClick={() => props.onDate(new Date())}>{t('Heute')}</button>
        <button className="icon-button" onClick={() => props.onDate(stepDate(date, view, -1))} title={t('Zurück')}><Icon name="chevronLeft" size={16} /></button>
        <button className="icon-button" onClick={() => props.onDate(stepDate(date, view, 1))} title={t('Weiter')}><Icon name="chevronRight" size={16} /></button>
        <span className="calendar-title">{rangeTitle(date, view)}</span>
      </div>
      {view === 'month' ? (
        <MonthView date={date} events={props.events} onOpen={props.onOpen} onCreate={props.onCreate} onPick={props.onDate} />
      ) : (
        <WeekView days={days} events={props.events} onOpen={props.onOpen} onCreate={props.onCreate} />
      )}
    </div>
  );
}

export function EventDialog(props: { event: CalEvent; onSave: (event: CalEvent) => void; onDelete: (id: string) => void; onClose: () => void }) {
  const [form, setForm] = useState(props.event);
  const isNew = !props.event.id;
  const start = new Date(form.start);
  const end = new Date(form.end);
  const setDate = (key: 'start' | 'end') => (e: { target: { value: string } }) => {
    if (!e.target.value) return;
    const next = new Date(form.allDay ? e.target.value + 'T00:00' : e.target.value);
    setForm((f) => {
      const changed = { ...f, [key]: next.toISOString() };
      // Das Ende darf nicht vor dem Beginn liegen; die Dauer wandert mit.
      if (key === 'start' && new Date(changed.end) <= next) {
        changed.end = new Date(next.getTime() + (f.allDay ? 0 : 30 * 60_000)).toISOString();
      }
      return changed;
    });
  };
  const valid = form.allDay ? startOfDay(end) >= startOfDay(start) : end > start;
  const save = () => {
    if (!valid) return;
    const normalized = form.allDay
      ? { ...form, start: startOfDay(start).toISOString(), end: new Date(startOfDay(end).getTime() + 86_399_000).toISOString() }
      : form;
    props.onSave({ ...normalized, id: form.id || uid() });
  };

  return (
    <Modal
      title={isNew ? t('Neuer Termin') : t('Termin')}
      width={520}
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
      <label className="field"><span>{t('Ort')}</span><input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
      <label className="field">
        <span>{t('Beginn')}</span>
        <input type={form.allDay ? 'date' : 'datetime-local'} value={toInputValue(start, !form.allDay)} onChange={setDate('start')} />
      </label>
      <label className="field">
        <span>{t('Ende')}</span>
        <input type={form.allDay ? 'date' : 'datetime-local'} value={toInputValue(end, !form.allDay)} onChange={setDate('end')} />
      </label>
      <label className="field is-check"><input type="checkbox" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} /><span>{t('Ganztägig')}</span></label>
      <label className="field">
        <span>{t('Kategorie')}</span>
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {Object.entries(CATEGORIES).map(([key, c]) => <option key={key} value={key}>{c.label}</option>)}
        </select>
      </label>
      <label className="field is-top"><span>{t('Notizen')}</span><textarea rows={5} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
      {!valid && <p className="modal-error">{t('Das Ende liegt vor dem Beginn.')}</p>}
    </Modal>
  );
}
