import { t } from './i18n';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { backend, enableDemo, inApp } from './backend';
import type { DavCollection, DavInfo, DavSnapshot, Invite, InviteAnswer } from './backend/types';

/** Unter dieser Kennung stehen abonnierte Kalender dort, wo sonst das Konto steht. */
const SUBSCRIPTION = 'abo';
import type { AccountInfo, CalEvent, Contact, Draft, Folder, ImportProgress, MessageFull, MessageSummary, NewAccount, SortOrder, Task, UpdateInfo } from './backend/types';
import { MAIL_CATEGORIES } from './categories';
import { planRules, type Rule } from './rules';
import { buildRows } from './threads';
import { CalendarView, CATEGORIES, EventDialog, SubscribeDialog, MiniCalendar, newEvent, nextSlot, type CalendarViewMode } from './components/Calendar';
import { Compose, type ComposeInit } from './components/Compose';
import { AccountDialog } from './components/Account';
import { Backstage, type BackstagePage } from './components/Backstage';
import { ConfirmDialog, ContextMenu, Modal, PromptDialog, type MenuItem } from './components/Dialogs';
import { FolderPane, type FolderRef } from './components/FolderPane';
import { MessageList } from './components/MessageList';
import { ContactDialog, newContact, PeopleView } from './components/People';
import { ReadingPane } from './components/ReadingPane';
import { ImportDialog } from './components/Import';
import { TransferDialog } from './components/Transfer';
import { DavDialog } from './components/Dav';
import { RulesDialog } from './components/Rules';
import { Ribbon, type RibbonGroup, type RibbonTab } from './components/Ribbon';
import { newTask, TaskDialog, TasksView, type TaskFilter } from './components/Tasks';
import { Icon, type IconName } from './icons';
import { DEFAULT_SETTINGS, signatureBlock, signatureHtml, withDefaults, type Settings } from './settings';
import {
  childrenOf, escapeHtml, folderName, formatAddress, formatAddresses, formatLong, sanitize, stripRemoteImages,
  textToHtml, uid, useStored,
} from './util';

type Module = 'mail' | 'calendar' | 'people' | 'tasks';
type ReadingPosition = 'right' | 'bottom' | 'off';

type DialogState =
  | { kind: 'account' }
  | { kind: 'prompt'; title: string; label: string; initial?: string; confirm: string; onSubmit: (value: string) => void }
  | { kind: 'confirm'; title: string; text: string; confirm: string; onConfirm: () => void }
  | { kind: 'move' }
  | { kind: 'categories' }
  | { kind: 'rules' }
  | { kind: 'outbox' }
  | { kind: 'import'; targetId?: string }
  | { kind: 'transfer'; mode: 'export' | 'import' }
  | { kind: 'dav'; accountId: string }
  | { kind: 'subscribe' }
  | { kind: 'shortcuts' }
  | { kind: 'event'; event: CalEvent }
  | { kind: 'contact'; contact: Contact }
  | { kind: 'task'; task: Task };

/** Ein offenes Verfassen-Fenster. Mehrere können zugleich offen sein; eines liegt vorn, die anderen sind abgelegt. */
interface OpenCompose extends ComposeInit {
  key: string;
}

/** Eine Nachricht, die zu einem späteren Zeitpunkt gesendet wird. Sie liegt bis dahin als Entwurf auf dem Server. */
interface Scheduled {
  id: string;
  accountId: string;
  draftId: string;
  sendAt: string;
  subject: string;
  to: string;
  draft: Omit<Draft, 'attachments' | 'draftId'>;
  /** Die Meldung, wenn das Senden gescheitert ist; dann wird nicht von selbst erneut versucht. */
  error?: string;
}

const MODULES: { id: Module; label: string; icon: IconName }[] = [
  { id: 'mail', label: t('E-Mail'), icon: 'mail' },
  { id: 'calendar', label: t('Kalender'), icon: 'calendar' },
  { id: 'people', label: t('Personen'), icon: 'people' },
  { id: 'tasks', label: t('Aufgaben'), icon: 'tasks' },
];

const SHORTCUTS: [string, string][] = [
  [t('Strg+N'), t('Neue E-Mail (bzw. neuer Termin, Kontakt, Aufgabe)')],
  [t('Strg+R'), t('Antworten')],
  [t('Strg+Umschalt+R'), t('Allen antworten')],
  [t('Strg+F'), t('Weiterleiten')],
  [t('Strg+P'), t('Drucken')],
  [t('Entf'), t('Löschen')],
  [t('Rücktaste'), t('Archivieren')],
  [t('Strg+Q / Strg+U'), t('Als gelesen / ungelesen markieren')],
  [t('Einfg'), t('Zur Nachverfolgung kennzeichnen')],
  [t('Strg+Umschalt+V'), t('In Ordner verschieben')],
  [t('Strg+E oder F3'), t('Suchen')],
  [t('F9'), t('Alle Ordner senden/empfangen')],
  [t('Strg+1 … Strg+4'), t('E-Mail, Kalender, Personen, Aufgaben')],
  [t('Strg+Eingabe'), t('Nachricht senden')],
  [t('Pfeil auf/ab'), t('Vorherige / nächste Nachricht')],
];

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/** Breite einer Spalte, die sich an ihrem Rand ziehen lässt. */
function useResizable(initial: number, min: number, max: number) {
  const [size, setSize] = useState(initial);
  const start = (event: ReactPointerEvent, axis: 'x' | 'y' = 'x', invert = false) => {
    event.preventDefault();
    const origin = axis === 'x' ? event.clientX : event.clientY;
    const base = size;
    const move = (e: PointerEvent) => {
      const delta = (axis === 'x' ? e.clientX : e.clientY) - origin;
      setSize(Math.max(min, Math.min(max, base + (invert ? -delta : delta))));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      document.body.classList.remove('is-resizing');
    };
    document.body.classList.add('is-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  return [size, start] as const;
}

const withPrefix = (prefix: string, pattern: RegExp, subject: string) => (pattern.test(subject) ? subject : `${prefix} ${subject}`);

export function App() {
  // ---- Zustand ------------------------------------------------------------
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [booted, setBooted] = useState(false);
  const [folders, setFolders] = useState<Record<string, Folder[]>>({});
  const [current, setCurrent] = useState<FolderRef | null>(null);
  const [items, setItems] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(50);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState<MessageFull | null>(null);
  const [messageLoading, setMessageLoading] = useState(false);
  const [module, setModule] = useState<Module>('mail');
  const [tab, setTab] = useState('home');
  const [backstage, setBackstage] = useState<BackstagePage | null>(null);
  const [composes, setComposes] = useState<OpenCompose[]>([]);
  const [activeCompose, setActiveCompose] = useState<string | null>(null);
  const [outbox, setOutbox, outboxLoaded] = useStored<Scheduled[]>('outbox', []);
  const [rules, setRules] = useStored<Rule[]>('rules', []);
  /** Je Konto der Zeitpunkt der neuesten Nachricht, auf die die Regeln schon angewendet wurden. */
  const [rulesSeen, setRulesSeen] = useStored<Record<string, string>>('rulesSeen', {});

  /** Öffnet ein Verfassen-Fenster. Ein Entwurf, der schon offen ist, kommt nach vorn statt doppelt aufzugehen. */
  const setCompose = (init: ComposeInit) => {
    const open = init.draftId ? composes.find((c) => c.draftId === init.draftId) : undefined;
    if (open) return setActiveCompose(open.key);
    const key = uid();
    setComposes((list) => [...list, { ...init, key }]);
    setActiveCompose(key);
  };

  const closeCompose = (key: string) => {
    setComposes((list) => list.filter((c) => c.key !== key));
    setActiveCompose((active) => (active === key ? null : active));
  };
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [reload, setReload] = useState(0);
  const [reading, setReading] = useStored<ReadingPosition>('readingPane', 'right');
  const [sort, setSortOrder] = useStored<SortOrder>('sort', { by: 'date', ascending: false });
  /** Sucht die laufende Suche in allen Ordnern statt nur im gewählten? */
  const [everywhere, setEverywhere] = useState(false);
  /** Aufgeklappte Unterhaltungen. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** Die gewählte Nachricht füllt den ganzen Arbeitsbereich (Doppelklick). */
  const [zoomed, setZoomed] = useState(false);
  const printRef = useRef<(() => void) | null>(null);
  const [showFolders, setShowFolders] = useStored('folderPane', true);
  const [storedSettings, setSettings, settingsLoaded] = useStored<Settings>('settings', DEFAULT_SETTINGS);
  const [version, setVersion] = useState('');
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updating, setUpdating] = useState(false);
  const settings = useMemo(() => withDefaults(storedSettings), [storedSettings]);

  // Das Design gilt für das ganze Dokument; „Wie das System“ folgt der Einstellung des Betriebssystems.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : settings.theme;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  const [events, setEvents, eventsLoaded] = useStored<CalEvent[]>('calendar', []);
  const [contacts, setContacts, contactsLoaded] = useStored<Contact[]>('contacts', []);
  // Kalender und Adressbücher auf den Servern der Konten. Was dort liegt, steht zusammen mit den lokalen
  // Einträgen in denselben Listen; so bleibt es auch ohne Verbindung sichtbar.
  const [davInfos, setDavInfos] = useState<DavInfo[]>([]);
  const [collections, setCollections, collectionsLoaded] = useStored<DavCollection[]>('davCollections', []);
  /** Wohin neue Termine und Kontakte zuletzt gespeichert wurden; das wird beim nächsten Mal vorgeschlagen. */
  const [davDefaults, setDavDefaults] = useStored<{ calendar: string; book: string }>('davDefaults', { calendar: '', book: '' });
  const [tasks, setTasks] = useStored<Task[]>('tasks', []);
  const [calendarDate, setCalendarDate] = useState(new Date());
  const [calendarView, setCalendarView] = useState<CalendarViewMode>('workweek');
  const [contactId, setContactId] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('open');

  useEffect(() => {
    backend.version().then(setVersion).catch(() => undefined);
  }, []);

  // Beim Start und danach einmal am Tag nach einer neueren Fassung sehen, sofern der Nutzer das nicht abgestellt hat.
  useEffect(() => {
    if (!inApp || !settingsLoaded || !settings.updateCheck) return;
    const look = () => backend.checkUpdate().then((found) => found && setUpdate(found)).catch(() => undefined);
    void look();
    const timer = setInterval(look, 24 * 3600_000);
    return () => clearInterval(timer);
  }, [settingsLoaded, settings.updateCheck]);

  const searchUpdate = () => {
    setStatus(t('Nach Updates wird gesucht …'));
    backend
      .checkUpdate()
      .then((found) => {
        setUpdate(found);
        setStatus(found ? t('FreeLook {version} ist verfügbar.', { version: found.version }) : t('FreeLook ist auf dem neuesten Stand.'));
      })
      .catch((e) => {
        setStatus('');
        fail(e);
      });
  };

  const installUpdate = () => {
    if (!update) return;
    if (!update.installable) return void backend.openUpdatePage(update).catch(fail);
    setUpdating(true);
    backend.installUpdate(update).catch((e) => {
      setUpdating(false);
      fail(e);
    });
  };

  const [folderWidth, dragFolders] = useResizable(240, 160, 420);
  const [listWidth, dragList] = useResizable(380, 260, 700);
  const [listHeight, dragListHeight] = useResizable(280, 120, 600);
  const searchBox = useRef<HTMLInputElement>(null);
  const anchor = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  /** Konten, deren Mailserver nicht erreichbar ist; für sie wird der zuletzt geladene Stand angezeigt. */
  const [offlineAccounts, setOfflineAccounts] = useState<string[]>([]);
  useEffect(() => {
    window.freelook?.onOffline?.((ids) => setOfflineAccounts((prev) => (prev.join() === ids.join() ? prev : ids)));
  }, []);
  const account = accounts.find((a) => a.id === current?.accountId) || null;
  const offline = !!account && offlineAccounts.includes(account.id);
  const accountFolders = current ? folders[current.accountId] || [] : [];
  const folder = accountFolders.find((f) => f.id === current?.folderId);
  const byRole = (role: string) => accountFolders.find((f) => f.role === role);
  const selectedItems = items.filter((i) => selected.includes(i.id));
  const hasSelection = selectedItems.length > 0;

  const fail = useCallback((e: unknown) => {
    setError((e as Error)?.message || String(e));
  }, []);

  // ---- Konten und Ordner --------------------------------------------------
  /** Stand des Posteingangs je Konto beim letzten Abruf, um neue Post zu erkennen. */
  const inboxSeen = useRef(new Map<string, { total: number; unread: number }>());
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  /** Läuft ein Import, kommen viele Nachrichten auf einmal; dann soll nicht jede als neue Post gemeldet werden. */
  const importing = useRef(false);
  useEffect(() => {
    window.freelook?.onImport(setImportProgress);
  }, []);

  const refreshFolders = useCallback(async (accountId: string) => {
    const list = await backend.folders(accountId);
    const inbox = list.find((f) => f.role === 'inbox');
    if (inbox) {
      const before = inboxSeen.current.get(accountId);
      // Nur wenn Nachrichten dazugekommen sind; „als ungelesen markieren“ ändert die Gesamtzahl nicht.
      if (!importing.current && before && inbox.total > before.total && inbox.unread > before.unread && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const count = inbox.unread - before.unread;
        new Notification('FreeLook', { body: count === 1 ? t('Eine neue Nachricht im Posteingang') : t('{count} neue Nachrichten im Posteingang', { count }) });
      }
      inboxSeen.current.set(accountId, { total: inbox.total, unread: inbox.unread });
    }
    setFolders((prev) => ({ ...prev, [accountId]: list }));
    return list;
  }, []);

  // ---- Regeln für eingehende Post ------------------------------------------
  // Die Rückrufe unten leben länger als ein Zeichnen; über diese Verweise sehen sie den aktuellen Stand.
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const rulesSeenRef = useRef(rulesSeen);
  rulesSeenRef.current = rulesSeen;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const rulesBusy = useRef(new Set<string>());

  /** Führt aus, was die Regeln für die genannten Nachrichten vorsehen. Liefert die Zahl der betroffenen Nachrichten. */
  const applyRules = useCallback(async (accountId: string, messages: MessageSummary[]): Promise<number> => {
    const plan = planRules(rulesRef.current, accountId, messages);
    for (const [folderId, ids] of plan.moves) await backend.move(accountId, ids, folderId);
    for (const [category, ids] of plan.categories) await backend.setCategories(accountId, ids, [category], []);
    if (plan.read.length) await backend.setFlags(accountId, plan.read, { seen: true });
    if (plan.flag.length) await backend.setFlags(accountId, plan.flag, { flagged: true });
    if (plan.remove.length) await backend.remove(accountId, plan.remove, false);
    return plan.count;
  }, []);

  /** Wendet die Regeln auf Nachrichten an, die seit dem letzten Mal im Posteingang eingetroffen sind. */
  const checkRules = useCallback(async (accountId: string) => {
    if (!rulesRef.current.some((r) => r.enabled && r.accountId === accountId) || rulesBusy.current.has(accountId)) return;
    const inbox = (foldersRef.current[accountId] || []).find((f) => f.role === 'inbox');
    if (!inbox) return;
    rulesBusy.current.add(accountId);
    try {
      const since = rulesSeenRef.current[accountId];
      // Beim ersten Mal gilt nur, was ab jetzt kommt; die vorhandene Post bleibt unberührt.
      if (!since) return setRulesSeen((seen) => ({ ...seen, [accountId]: new Date().toISOString() }));
      const { items: newest } = await backend.messages(accountId, inbox.id, { position: 0, limit: 50 });
      const fresh = newest.filter((m) => m.receivedAt > since && !m.draft);
      if (!fresh.length) return;
      const latest = fresh.reduce((max, m) => (m.receivedAt > max ? m.receivedAt : max), since);
      const count = await applyRules(accountId, fresh);
      setRulesSeen((seen) => ({ ...seen, [accountId]: latest }));
      if (count) {
        setStatus(count === 1 ? t('Eine Regel wurde auf eine neue Nachricht angewendet.') : t('Regeln wurden auf {count} neue Nachrichten angewendet.', { count }));
        await refreshFolders(accountId);
        setReload((n) => n + 1);
      }
    } catch (e) {
      fail(e);
    } finally {
      rulesBusy.current.delete(accountId);
    }
  }, [applyRules, refreshFolders, setRulesSeen, fail]);

  const loadAccounts = useCallback(async () => {
    const list = await backend.accounts();
    setAccounts(list);
    setBooted(true);
    if (!list.length) {
      setCurrent(null);
      setItems([]);
      if (inApp) setDialog({ kind: 'account' });
      return;
    }
    const results = await Promise.allSettled(list.map((a) => refreshFolders(a.id)));
    results.forEach((r) => r.status === 'rejected' && fail(r.reason));
    setCurrent((prev) => {
      if (prev && list.some((a) => a.id === prev.accountId)) return prev;
      for (let i = 0; i < list.length; i++) {
        const r = results[i];
        if (r.status === 'fulfilled') {
          const inbox = r.value.find((f) => f.role === 'inbox') || r.value[0];
          if (inbox) return { accountId: list[i].id, folderId: inbox.id };
        }
      }
      return null;
    });
  }, [refreshFolders, fail]);

  useEffect(() => {
    loadAccounts().catch(fail);
  }, [loadAccounts, fail]);

  // ---- Kalender und Kontakte auf dem Server ---------------------------------
  /** Die Kennung eines Kalenders oder Adressbuchs beginnt mit dem Konto, zu dem es gehört. */
  const ownerOf = (collectionId: string | undefined) => (collectionId ? collectionId.split('\n')[0] : '');

  /** Ersetzt alles, was von diesem Konto in den Listen steht, durch den Stand des Servers. */
  const syncDav = useCallback(async (id: string) => {
    const snapshot = await backend.davSync(id);
    setCollections((list) => [...list.filter((c) => c.accountId !== id), ...snapshot.collections]);
    setEvents((list) => [...list.filter((e) => ownerOf(e.calendarId) !== id), ...snapshot.events]);
    setContacts((list) => [...list.filter((c) => ownerOf(c.bookId) !== id), ...snapshot.contacts]);
    if (snapshot.errors.length) throw new Error(snapshot.errors.join(' '));
  }, [setCollections, setEvents, setContacts]);

  /** Entfernt alles aus den Listen, was von einem nicht mehr verbundenen Konto stammt. */
  const dropDav = useCallback((id: string) => {
    setCollections((list) => list.filter((c) => c.accountId !== id));
    setEvents((list) => list.filter((e) => ownerOf(e.calendarId) !== id));
    setContacts((list) => list.filter((c) => ownerOf(c.bookId) !== id));
  }, [setCollections, setEvents, setContacts]);

  /** Übernimmt den Stand der abonnierten Kalender. Was gerade nicht erreichbar war, bleibt mit dem letzten Stand stehen. */
  const applySubscriptions = useCallback((snapshot: DavSnapshot) => {
    const kept = snapshot.kept || [];
    setCollections((list) => [...list.filter((c) => c.accountId !== SUBSCRIPTION), ...snapshot.collections]);
    setEvents((list) => [...list.filter((e) => ownerOf(e.calendarId) !== SUBSCRIPTION || kept.includes(e.calendarId!)), ...snapshot.events]);
  }, [setCollections, setEvents]);

  const syncAllDav = useCallback(async (quiet: boolean) => {
    if (!inApp) return;
    try {
      // Von Hand angestoßen (F9) wird auf jeden Fall neu geholt, im Hintergrund nur nach Ablauf der Frist.
      const snapshot = await backend.syncSubscriptions(!quiet);
      applySubscriptions(snapshot);
      if (snapshot.errors.length && !quiet) setError(snapshot.errors.join(' '));
    } catch (e) {
      if (!quiet) fail(e);
    }
    const infos = await backend.davAccounts();
    setDavInfos(infos);
    for (const info of infos) {
      try {
        await syncDav(info.accountId);
      } catch (e) {
        // Der Abgleich im Hintergrund soll nicht alle paar Minuten dieselbe Meldung zeigen.
        if (!quiet) fail(e);
      }
    }
  }, [syncDav, fail, applySubscriptions]);

  // Erst abgleichen, wenn die gespeicherten Listen geladen sind: Sonst überschriebe der Stand des Servers die lokalen Einträge.
  const davReady = booted && eventsLoaded && contactsLoaded && collectionsLoaded;
  useEffect(() => {
    if (!davReady) return;
    void syncAllDav(false);
    const timer = setInterval(() => void syncAllDav(true), 5 * 60_000);
    return () => clearInterval(timer);
  }, [davReady, syncAllDav]);

  const sendReceive = useCallback(async () => {
    setStatus(t('Senden/Empfangen …'));
    try {
      void syncAllDav(false);
      await Promise.all(accounts.map((a) => refreshFolders(a.id)));
      accounts.forEach((a) => void checkRules(a.id));
      setReload((n) => n + 1);
      setStatus(t('Alle Ordner sind auf dem neuesten Stand.'));
    } catch (e) {
      setStatus(t('Fehler beim Senden/Empfangen'));
      fail(e);
    }
  }, [accounts, refreshFolders, checkRules, fail, syncAllDav]);

  // Regelmäßig nachsehen, ob neue Post da ist. Push über JMAP folgt später.
  useEffect(() => {
    if (!accounts.length) return;
    const timer = setInterval(() => {
      accounts.forEach((a) => refreshFolders(a.id).then(() => checkRules(a.id)).catch(() => undefined));
      setReload((n) => n + 1);
    }, 60_000);
    return () => clearInterval(timer);
  }, [accounts, refreshFolders, checkRules]);

  const selectFolder = (ref: FolderRef) => {
    setModule('mail');
    if (current?.accountId === ref.accountId && current.folderId === ref.folderId && !search) return;
    setCurrent(ref);
    setItems([]);
    setTotal(0);
    setLimit(50);
    setSelected([]);
    setMessage(null);
    setSearch('');
    setSearchInput('');
    setExpanded(new Set());
    setZoomed(false);
  };

  // ---- Nachrichtenliste ---------------------------------------------------
  const request = useRef(0);
  useEffect(() => {
    if (!current) return;
    const mine = ++request.current;
    setLoading(true);
    backend
      .messages(current.accountId, current.folderId, { position: 0, limit, search: search || undefined, unreadOnly: filter === 'unread', allFolders: !!search && everywhere, sort })
      .then((result) => {
        if (mine !== request.current) return;
        setItems(result.items);
        setTotal(result.total);
        setSelected((prev) => prev.filter((id) => result.items.some((i) => i.id === id)));
      })
      .catch((e) => mine === request.current && fail(e))
      .finally(() => mine === request.current && setLoading(false));
  }, [current, filter, search, limit, reload, fail, sort, everywhere]);

  // ---- Lesebereich --------------------------------------------------------
  const singleId = selected.length === 1 ? selected[0] : null;
  const accountId = current?.accountId || null;
  useEffect(() => {
    if (!singleId || !accountId) {
      setMessage(null);
      return;
    }
    let alive = true;
    setMessageLoading(true);
    backend
      .message(accountId, singleId)
      .then((full) => {
        if (!alive) return;
        setMessage(full);
        // Wie in Outlook gilt eine Nachricht als gelesen, sobald sie im Lesebereich steht.
        if (!full.seen) {
          setItems((list) => list.map((i) => (i.id === full.id ? { ...i, seen: true } : i)));
          backend.setFlags(accountId, [full.id], { seen: true }).then(() => refreshFolders(accountId)).catch(() => undefined);
        }
      })
      .catch((e) => alive && fail(e))
      .finally(() => alive && setMessageLoading(false));
    return () => { alive = false; };
  }, [singleId, accountId, refreshFolders, fail]);

  // Unterhaltungen gibt es nur in der gewohnten Reihenfolge nach Datum und nicht in Suchergebnissen.
  const rows = useMemo(
    () => buildRows(items, settings.conversations && sort.by === 'date' && !search, expanded),
    [items, settings.conversations, sort.by, search, expanded],
  );
  /** Die Nachrichten in der Reihenfolge, in der sie auf dem Bildschirm stehen. */
  const visible = rows.map((row) => row.item);

  useEffect(() => {
    if (selected.length !== 1) setZoomed(false);
  }, [selected.length]);

  // Meldet der Server von sich aus eine Änderung, wird sofort nachgesehen statt erst beim nächsten Takt.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    window.freelook?.onChanged((id) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        refreshFolders(id).then(() => checkRules(id)).catch(() => undefined);
        setReload((n) => n + 1);
      }, 800);
    });
  }, [refreshFolders, checkRules]);

  const setSort = (next: SortOrder) => {
    setSortOrder(next);
    setLimit(50);
    setItems([]);
    setSelected([]);
  };

  const selectMessage = (id: string, mods: { ctrl: boolean; shift: boolean }) => {
    if (mods.shift && anchor.current) {
      const ids = visible.map((i) => i.id);
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(id)].sort((x, y) => x - y);
      if (a >= 0) return setSelected(ids.slice(a, b + 1));
    }
    anchor.current = id;
    if (mods.ctrl) setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    else setSelected([id]);
  };

  const moveCursor = (direction: number) => {
    if (!visible.length) return;
    const index = visible.findIndex((i) => i.id === selected[selected.length - 1]);
    const next = visible[Math.max(0, Math.min(visible.length - 1, index < 0 ? 0 : index + direction))];
    anchor.current = next.id;
    setSelected([next.id]);
  };

  // ---- Aktionen auf Nachrichten -------------------------------------------
  /** Nimmt Nachrichten sofort aus der Liste und wählt die nächste aus, wie Outlook nach dem Löschen. */
  const dropFromList = (ids: string[]) => {
    const list = itemsRef.current;
    const firstIndex = list.findIndex((i) => ids.includes(i.id));
    const rest = list.filter((i) => !ids.includes(i.id));
    const next = rest[Math.min(firstIndex, rest.length - 1)];
    setItems(rest);
    setTotal((t) => Math.max(0, t - ids.length));
    setSelected(next && firstIndex >= 0 ? [next.id] : []);
    anchor.current = next?.id || null;
  };

  const afterChange = (id: string) => {
    refreshFolders(id).catch(() => undefined);
  };

  const run = (work: Promise<unknown>, done?: string) => {
    if (!accountId) return;
    work
      .then(() => done && setStatus(done))
      .catch((e) => {
        fail(e);
        setReload((n) => n + 1);
      })
      .finally(() => afterChange(accountId));
  };

  const removeMessages = (ids: string[]) => {
    if (!accountId || !ids.length) return;
    const permanent = folder?.role === 'trash';
    const go = () => {
      dropFromList(ids);
      run(backend.remove(accountId, ids, permanent));
    };
    if (permanent) {
      setDialog({
        kind: 'confirm',
        title: t('Endgültig löschen'),
        text: ids.length === 1 ? t('Dieses Element wird endgültig gelöscht. Möchten Sie den Vorgang fortsetzen?') : t('{count} Elemente werden endgültig gelöscht. Möchten Sie den Vorgang fortsetzen?', { count: ids.length }),
        confirm: t('Löschen'),
        onConfirm: () => { setDialog(null); go(); },
      });
    } else go();
  };

  const moveMessages = (ids: string[], target: FolderRef) => {
    if (!accountId || !ids.length || target.accountId !== accountId) return;
    if (target.folderId === current?.folderId && !search) return;
    dropFromList(ids);
    run(backend.move(accountId, ids, target.folderId));
  };

  const moveToRole = (role: string) => {
    const target = byRole(role);
    if (target && accountId) moveMessages(selected, { accountId, folderId: target.id });
  };

  const setSeen = (ids: string[], seen: boolean) => {
    if (!accountId || !ids.length) return;
    setItems((list) => list.map((i) => (ids.includes(i.id) ? { ...i, seen } : i)));
    run(backend.setFlags(accountId, ids, { seen }));
  };

  /** Setzt eine Kategorie; tragen alle gewählten Nachrichten sie schon, wird sie entfernt. */
  const toggleCategory = (ids: string[], category: string) => {
    if (!accountId || !ids.length) return;
    const chosen = items.filter((i) => ids.includes(i.id));
    const remove = chosen.length > 0 && chosen.every((i) => i.categories.includes(category));
    const apply = <T extends MessageSummary>(m: T): T =>
      ids.includes(m.id)
        ? { ...m, categories: remove ? m.categories.filter((c) => c !== category) : [...new Set([...m.categories, category])].sort() }
        : m;
    setItems((list) => list.map(apply));
    setMessage((m) => (m ? apply(m) : m));
    run(backend.setCategories(accountId, ids, remove ? [] : [category], remove ? [category] : []));
  };

  const setFlagged = (ids: string[], flagged: boolean) => {
    if (!accountId || !ids.length) return;
    setItems((list) => list.map((i) => (ids.includes(i.id) ? { ...i, flagged } : i)));
    run(backend.setFlags(accountId, ids, { flagged }));
  };

  // ---- Verfassen ----------------------------------------------------------
  const newMail = (to = '') => {
    const target = accountId || accounts[0]?.id;
    if (!target) return setDialog({ kind: 'account' });
    setCompose({ accountId: target, title: t('Unbenannt'), to, cc: '', bcc: '', subject: '', html: '<p><br></p>' + signatureHtml(settings, target, 'new'), attachments: [] });
  };

  const respond = (mode: 'reply' | 'replyAll' | 'forward') => {
    if (!message || !account) return;
    const m = message;
    const me = account.email.toLowerCase();
    const notMe = (a: { email: string }) => a.email.toLowerCase() !== me;
    const fromMe = m.from.some((a) => !notMe(a));
    const original = stripRemoteImages(sanitize(m.html ?? textToHtml(m.text || '')));
    const head =
      `<hr style="border:none;border-top:1px solid #e1e1e1"><p><b>${t('Von:')}</b> ${escapeHtml(formatAddresses(m.from))}<br>` +
      `<b>${t('Gesendet:')}</b> ${escapeHtml(formatLong(m.receivedAt))}<br><b>${t('An:')}</b> ${escapeHtml(formatAddresses(m.to))}<br>` +
      (m.cc.length ? `<b>${t('Cc:')}</b> ${escapeHtml(formatAddresses(m.cc))}<br>` : '') +
      `<b>${t('Betreff:')}</b> ${escapeHtml(m.subject)}</p>`;
    const html = `<p><br></p>${signatureHtml(settings, account.id, 'reply') || '<p><br></p>'}${head}${original}`;
    const thread = { inReplyTo: m.messageId, references: [...m.references, ...m.messageId] };

    if (mode === 'forward') {
      setCompose({
        accountId: account.id, title: t('Weiterleiten'), to: '', cc: '', bcc: '',
        subject: withPrefix(t('WG:'), /^\s*(WG|FW|FWD):/i, m.subject), html,
        attachments: m.attachments.filter((a) => !a.inline), forwardedId: m.id,
      });
      return;
    }
    const primary = fromMe ? m.to : m.replyTo.length ? m.replyTo : m.from;
    const others = mode === 'replyAll' ? [...(fromMe ? [] : m.to), ...m.cc].filter(notMe).filter((a) => !primary.some((p) => p.email === a.email)) : [];
    const join = (list: { name?: string; email: string }[]) => (list.length ? list.map(formatAddress).join('; ') + '; ' : '');
    setCompose({
      accountId: account.id, title: t('Antworten'), to: join(primary), cc: join(others), bcc: '',
      subject: withPrefix(t('AW:'), /^\s*(AW|RE):/i, m.subject), html, attachments: [], answeredId: m.id, ...thread,
    });
  };

  const editDraft = (full: MessageFull) => {
    if (!account) return;
    const join = (list: { name?: string; email: string }[]) => (list.length ? list.map(formatAddress).join('; ') + '; ' : '');
    setCompose({
      accountId: account.id, title: t('Entwurf'), to: join(full.to), cc: join(full.cc), bcc: join(full.bcc), subject: full.subject,
      html: sanitize(full.html ?? textToHtml(full.text || '')), attachments: full.attachments.filter((a) => !a.inline), draftId: full.id,
    });
  };

  /** Doppelklick oder Eingabetaste: ein Entwurf geht ins Verfassen-Fenster, jede andere Nachricht füllt den Arbeitsbereich. */
  const openItem = (item: MessageSummary) => {
    if (!accountId) return;
    if (item.draft) return void backend.message(accountId, item.id).then(editDraft).catch(fail);
    anchor.current = item.id;
    setSelected([item.id]);
    setZoomed(true);
  };

  const sendDraft = async (id: string, draft: Draft) => {
    await backend.send(id, draft);
    setStatus(t('Die Nachricht wurde gesendet.'));
    afterChange(id);
    setReload((n) => n + 1);
  };

  const saveDraft = async (id: string, draft: Draft) => {
    const draftId = await backend.saveDraft(id, draft);
    setStatus(t('Der Entwurf wurde gespeichert.'));
    afterChange(id);
    setReload((n) => n + 1);
    return draftId;
  };

  // ---- Später senden ------------------------------------------------------
  /**
   * Merkt eine Nachricht für später vor. Sie wird als Entwurf auf dem Server
   * abgelegt, damit auch ihre Anlagen einen Neustart überstehen; gesendet wird
   * sie von hier aus, sobald der Zeitpunkt erreicht ist und FreeLook läuft.
   */
  const scheduleDraft = async (id: string, draft: Draft, sendAt: string) => {
    const draftId = await backend.saveDraft(id, draft);
    if (!draftId) throw new Error(t('Dieser Mailserver meldet gespeicherte Entwürfe nicht zurück. Die Nachricht lässt sich deshalb nicht vormerken; sie liegt jetzt in den Entwürfen.'));
    const { attachments: _attachments, draftId: _old, ...rest } = draft;
    setOutbox((list) => [...list, { id: uid(), accountId: id, draftId, sendAt, subject: draft.subject, to: formatAddresses(draft.to), draft: rest }]);
    setStatus(t('Die Nachricht wird am {time} gesendet.', { time: formatLong(sendAt) }));
    afterChange(id);
    setReload((n) => n + 1);
  };

  const sendingNow = useRef(new Set<string>());
  const sendScheduled = useCallback(async (entry: Scheduled) => {
    if (sendingNow.current.has(entry.id)) return;
    sendingNow.current.add(entry.id);
    try {
      // Die Anlagen stehen im Entwurf auf dem Server; von dort werden sie mitgenommen.
      const stored = await backend.message(entry.accountId, entry.draftId);
      await backend.send(entry.accountId, { ...entry.draft, attachments: stored.attachments.filter((a) => !a.inline), draftId: entry.draftId });
      setOutbox((list) => list.filter((e) => e.id !== entry.id));
      setStatus(t('Die vorgemerkte Nachricht „{subject}“ wurde gesendet.', { subject: entry.subject }));
      refreshFolders(entry.accountId).catch(() => undefined);
      setReload((n) => n + 1);
    } catch (e) {
      const detail = (e as Error).message;
      setOutbox((list) => list.map((x) => (x.id === entry.id ? { ...x, error: detail } : x)));
      setError(t('Die vorgemerkte Nachricht „{subject}“ wurde nicht gesendet: {detail}', { subject: entry.subject, detail }));
    } finally {
      sendingNow.current.delete(entry.id);
    }
  }, [setOutbox, refreshFolders]);

  // Alle zwanzig Sekunden nachsehen, ob eine vorgemerkte Nachricht fällig ist; auch gleich nach dem Start.
  useEffect(() => {
    if (!outboxLoaded || !accounts.length) return;
    const due = () =>
      outbox
        .filter((e) => !e.error && new Date(e.sendAt).getTime() <= Date.now() && accounts.some((a) => a.id === e.accountId))
        .forEach((e) => void sendScheduled(e));
    due();
    const timer = setInterval(due, 20_000);
    return () => clearInterval(timer);
  }, [outbox, outboxLoaded, accounts, sendScheduled]);

  useEffect(() => {
    window.freelook?.onMailto((url) => {
      try {
        newMail(decodeURIComponent(new URL(url).pathname));
      } catch {
        /* unlesbarer Verweis: nichts tun */
      }
    });
    // Der Empfänger wird einmal angemeldet; newMail liest den Zustand zum Zeitpunkt des Aufrufs nicht.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Ordner bearbeiten --------------------------------------------------
  const folderAction = (id: string, work: () => Promise<unknown>) => {
    setDialog(null);
    work().then(() => refreshFolders(id)).then(() => setReload((n) => n + 1)).catch(fail);
  };

  const createFolder = (id: string, parent: Folder | null) =>
    setDialog({
      kind: 'prompt', title: t('Neuen Ordner erstellen'), label: t('Name'), confirm: t('OK'),
      onSubmit: (name) => folderAction(id, () => backend.createFolder(id, name, parent?.id || null)),
    });

  const renameFolder = (id: string, f: Folder) =>
    setDialog({
      kind: 'prompt', title: t('Ordner umbenennen'), label: t('Name'), initial: f.name, confirm: t('OK'),
      onSubmit: (name) => folderAction(id, () => backend.renameFolder(id, f.id, name)),
    });

  const deleteFolder = (id: string, f: Folder) =>
    setDialog({
      kind: 'confirm', title: t('Ordner löschen'), confirm: t('Ja'),
      text: t('Der Ordner „{name}“ wird mit seinem gesamten Inhalt in den Ordner „Gelöschte Elemente“ verschoben. Liegt er dort schon, wird er endgültig gelöscht. Fortsetzen?', { name: folderName(f) }),
      onConfirm: () => {
        if (current?.folderId === f.id) {
          const inbox = (folders[id] || []).find((x) => x.role === 'inbox');
          if (inbox) selectFolder({ accountId: id, folderId: inbox.id });
        }
        folderAction(id, () => backend.deleteFolder(id, f.id));
      },
    });

  const emptyFolder = (id: string, f: Folder) =>
    setDialog({
      kind: 'confirm', title: t('Ordner leeren'), confirm: t('Ja'),
      text: t('Alle Elemente im Ordner „{name}“ werden endgültig gelöscht. Fortsetzen?', { name: folderName(f) }),
      onConfirm: () => folderAction(id, () => backend.emptyFolder(id, f.id)),
    });

  const markAllRead = (id: string, f: Folder) => folderAction(id, () => backend.markAllRead(id, f.id));

  const folderMenu = (event: MouseEvent, id: string, f: Folder) => {
    event.preventDefault();
    setMenu({
      x: event.clientX, y: event.clientY,
      items: [
        { label: t('Neuer Ordner …'), icon: 'folderPlus', onClick: () => createFolder(id, f) },
        { label: t('Ordner umbenennen …'), icon: 'pencil', disabled: !!f.role, onClick: () => renameFolder(id, f) },
        { label: t('Ordner löschen'), icon: 'trash', disabled: !!f.role, onClick: () => deleteFolder(id, f) },
        { label: '', separator: true },
        { label: t('Alle als gelesen markieren'), icon: 'mailOpen', disabled: !f.unread, onClick: () => markAllRead(id, f) },
        { label: t('Ordner leeren'), icon: 'trash', disabled: !(f.role === 'trash' || f.role === 'junk') || !f.total, onClick: () => emptyFolder(id, f) },
      ],
    });
  };

  const messageMenu = (event: MouseEvent, item: MessageSummary) => {
    event.preventDefault();
    const ids = selected.includes(item.id) ? selected : [item.id];
    if (!selected.includes(item.id)) {
      anchor.current = item.id;
      setSelected([item.id]);
    }
    const single = ids.length === 1;
    const sender = item.from[0];
    setMenu({
      x: event.clientX, y: event.clientY,
      items: [
        { label: t('Antworten'), icon: 'reply', disabled: !single || message?.id !== item.id, onClick: () => respond('reply') },
        { label: t('Allen antworten'), icon: 'replyAll', disabled: !single || message?.id !== item.id, onClick: () => respond('replyAll') },
        { label: t('Weiterleiten'), icon: 'forward', disabled: !single || message?.id !== item.id, onClick: () => respond('forward') },
        { label: '', separator: true },
        { label: item.seen ? t('Als ungelesen markieren') : t('Als gelesen markieren'), icon: item.seen ? 'mail' : 'mailOpen', onClick: () => setSeen(ids, !item.seen) },
        { label: item.flagged ? t('Kennzeichnung löschen') : t('Zur Nachverfolgung'), icon: 'flag', onClick: () => setFlagged(ids, !item.flagged) },
        { label: '', separator: true },
        ...MAIL_CATEGORIES.map((c) => ({ label: t(c.name), color: c.color, onClick: () => toggleCategory(ids, c.id) })),
        { label: '', separator: true },
        { label: t('Verschieben …'), icon: 'move', onClick: () => setDialog({ kind: 'move' }) },
        { label: t('Archivieren'), icon: 'archive', disabled: !byRole('archive') || folder?.role === 'archive', onClick: () => moveToRole('archive') },
        { label: t('Junk-E-Mail'), icon: 'junk', disabled: !byRole('junk') || folder?.role === 'junk', onClick: () => moveToRole('junk') },
        { label: t('Löschen'), icon: 'trash', onClick: () => removeMessages(ids) },
        { label: '', separator: true },
        {
          label: t('Zu Kontakten hinzufügen'), icon: 'user', disabled: !single || !sender || contacts.some((c) => c.email.toLowerCase() === sender.email.toLowerCase()),
          onClick: () => sender && setDialog({ kind: 'contact', contact: { ...newContact(), name: sender.name || '', email: sender.email } }),
        },
      ],
    });
  };

  // ---- Konten -------------------------------------------------------------
  const addAccount = async (input: NewAccount, importAfter: boolean) => {
    const created = await backend.addAccount(input);
    enableDemo(false);
    setDialog(null);
    setBackstage(null);
    setCurrent(null);
    await loadAccounts();
    // Gleich im Anschluss die alte Post holen, wenn das beim Anlegen so gewählt wurde.
    if (importAfter) setDialog({ kind: 'import', targetId: created.id });
  };

  const removeAccount = (a: AccountInfo) =>
    setDialog({
      kind: 'confirm', title: t('Konto entfernen'), confirm: t('Entfernen'),
      text: t('Das Konto {email} wird aus FreeLook entfernt. Die Nachrichten auf dem Server bleiben erhalten.', { email: a.email }),
      onConfirm: () => {
        setDialog(null);
        backend.removeAccount(a.id).then(() => { setCurrent(null); dropDav(a.id); setDavInfos((list) => list.filter((d) => d.accountId !== a.id)); return loadAccounts(); }).catch(fail);
      },
    });

  // ---- Modulwechsel und Suche --------------------------------------------
  const switchModule = (next: Module) => {
    setModule(next);
    setTab('home');
    setBackstage(null);
    setSearchInput(next === 'mail' ? search : '');
  };

  const applySearch = (value: string) => {
    if (module !== 'mail') return;
    setLimit(50);
    setSelected([]);
    setItems([]);
    setSearch(value.trim());
  };

  const newItem = () => {
    if (module === 'mail') newMail();
    else if (module === 'calendar') setDialog({ kind: 'event', event: newEvent(nextSlot(calendarDate)) });
    else if (module === 'people') setDialog({ kind: 'contact', contact: newContact() });
    else setDialog({ kind: 'task', task: newTask() });
  };

  // ---- Tastatur -----------------------------------------------------------
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    if (activeCompose || dialog || backstage) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const typing = isTyping(e.target);
    const stop = () => e.preventDefault();

    if (ctrl && ['1', '2', '3', '4'].includes(key)) return stop(), switchModule(MODULES[Number(key) - 1].id);
    if ((ctrl && key === 'e') || e.key === 'F3') return stop(), searchBox.current?.focus(), searchBox.current?.select();
    if (e.key === 'F9') return stop(), void sendReceive();
    if (ctrl && key === 'n' && !e.shiftKey) return stop(), newItem();
    if (typing || module !== 'mail') return;

    if (ctrl && e.shiftKey && key === 'r') return stop(), respond('replyAll');
    if (ctrl && key === 'r') return stop(), respond('reply');
    if (ctrl && key === 'f') return stop(), respond('forward');
    if (ctrl && key === 'p') return stop(), printRef.current?.();
    if (e.key === 'Escape' && zoomed) return stop(), setZoomed(false);
    if (ctrl && e.shiftKey && key === 'v') return stop(), hasSelection ? setDialog({ kind: 'move' }) : undefined;
    if (ctrl && key === 'q') return stop(), setSeen(selected, true);
    if (ctrl && key === 'u') return stop(), setSeen(selected, false);
    if (ctrl && key === 'a') return stop(), setSelected(items.map((i) => i.id));
    if (e.key === 'Delete') return stop(), removeMessages(selected);
    if (e.key === 'Backspace') return stop(), moveToRole('archive');
    if (e.key === 'Insert') return stop(), setFlagged(selected, !selectedItems.every((i) => i.flagged));
    if (e.key === 'ArrowDown') return stop(), moveCursor(1);
    if (e.key === 'ArrowUp') return stop(), moveCursor(-1);
    if (e.key === 'Enter' && selectedItems.length === 1) return stop(), openItem(selectedItems[0]);
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ---- Menüband ----------------------------------------------------------
  const tabs: RibbonTab[] = module === 'mail'
    ? [{ id: 'file', label: t('Datei') }, { id: 'home', label: t('Start') }, { id: 'sendreceive', label: t('Senden/Empfangen') }, { id: 'folder', label: t('Ordner') }, { id: 'view', label: t('Ansicht') }, { id: 'help', label: t('Hilfe') }]
    : [{ id: 'file', label: t('Datei') }, { id: 'home', label: t('Start') }, { id: 'help', label: t('Hilfe') }];

  const groups: RibbonGroup[] = useMemo(() => {
    const canAct = hasSelection ? true : undefined;
    const loaded = !!message && selected.length === 1 && !message.draft;
    const help: RibbonGroup[] = [{
      label: t('Hilfe'),
      buttons: [
        { id: 'shortcuts', label: t('Tasten-\nkombinationen'), icon: 'list', large: true, onClick: () => setDialog({ kind: 'shortcuts' }) },
        { id: 'update', label: t('Nach Updates\nsuchen'), icon: 'download', large: true, onClick: inApp ? searchUpdate : undefined },
        { id: 'log', label: t('Protokoll\nanzeigen'), icon: 'file', large: true, title: t('Zeigt die Protokolldatei mit den Fehlermeldungen; sie enthält keine Kennwörter und keine Nachrichten.'), onClick: () => backend.openLog().catch(fail) },
        { id: 'about', label: t('Über\nFreeLook'), icon: 'info', large: true, onClick: () => setBackstage('about') },
      ],
    }];
    if (tab === 'help') return help;

    if (module === 'calendar') {
      const view = (id: CalendarViewMode, label: string, icon: IconName) => ({ id, label, icon, large: true, active: calendarView === id, onClick: () => setCalendarView(id) });
      return [
        { label: t('Neu'), buttons: [{ id: 'new', label: t('Neuer\nTermin'), icon: 'calendar', large: true, tone: 'blue', onClick: newItem }] },
        { label: t('Gehe zu'), buttons: [{ id: 'today', label: t('Heute'), icon: 'today', large: true, onClick: () => setCalendarDate(new Date()) }] },
        { label: t('Anordnen'), buttons: [view('day', t('Tag'), 'file'), view('workweek', t('Arbeits-\nwoche'), 'list'), view('week', t('Woche'), 'calendar'), view('month', t('Monat'), 'today')] },
        { label: t('Kalender'), buttons: [{ id: 'subscribe', label: t('Kalender\nabonnieren'), icon: 'download', large: true, onClick: inApp ? () => setDialog({ kind: 'subscribe' }) : undefined }] },
      ];
    }
    if (module === 'people') {
      const contact = contacts.find((c) => c.id === contactId);
      return [
        { label: t('Neu'), buttons: [{ id: 'new', label: t('Neuer\nKontakt'), icon: 'user', large: true, tone: 'blue', onClick: newItem }] },
        {
          label: t('Aktionen'),
          buttons: [
            { id: 'edit', label: t('Bearbeiten'), icon: 'pencil', large: true, onClick: contact ? () => setDialog({ kind: 'contact', contact }) : undefined },
            { id: 'delete', label: t('Löschen'), icon: 'trash', large: true, tone: 'red', onClick: contact ? () => deleteContact(contact) : undefined },
            { id: 'mail', label: t('E-Mail'), icon: 'mail', large: true, onClick: contact?.email ? () => newMail(formatAddress(contact) + '; ') : undefined },
          ],
        },
      ];
    }
    if (module === 'tasks') {
      const show = (id: TaskFilter, label: string, icon: IconName) => ({ id, label, icon, large: true, active: taskFilter === id, onClick: () => setTaskFilter(id) });
      return [
        { label: t('Neu'), buttons: [{ id: 'new', label: t('Neue\nAufgabe'), icon: 'tasks', large: true, tone: 'blue', onClick: newItem }] },
        { label: t('Aktuelle Ansicht'), buttons: [show('open', t('Aktiv'), 'flag'), show('done', t('Erledigt'), 'check'), show('all', t('Alle'), 'list')] },
      ];
    }

    if (tab === 'sendreceive') {
      return [{
        label: t('Senden und Empfangen'),
        buttons: [
          { id: 'all', label: t('Alle Ordner\nsenden/empfangen'), icon: 'sync', large: true, tone: 'blue', onClick: () => void sendReceive() },
          { id: 'one', label: t('Ordner aktualisieren'), icon: 'sync', onClick: () => setReload((n) => n + 1) },
        ],
      }, {
        label: t('Später senden'),
        buttons: [{
          id: 'outbox', label: outbox.length ? t('Postausgang\n({count})', { count: outbox.length }) : t('Postausgang'), icon: 'clock', large: true,
          title: t('Nachrichten, die zu einem späteren Zeitpunkt gesendet werden'), onClick: () => setDialog({ kind: 'outbox' }),
        }],
      }];
    }
    if (tab === 'folder') {
      const id = accountId;
      return [
        {
          label: t('Umzug'),
          buttons: [{
            id: 'import', label: t('Alte Mails\nimportieren'), icon: 'download', large: true, tone: 'blue',
            title: t('Post aus einer Exportdatei Ihres bisherigen Mail-Programms in dieses Konto laden'), onClick: () => setDialog({ kind: 'import' }),
          }],
        },
        { label: t('Neu'), buttons: [{ id: 'new', label: t('Neuer\nOrdner'), icon: 'folderPlus', large: true, tone: 'orange', onClick: id ? () => createFolder(id, folder && !folder.role ? folder : null) : undefined }] },
        {
          label: t('Aktionen'),
          buttons: [
            { id: 'rename', label: t('Ordner\numbenennen'), icon: 'pencil', large: true, onClick: id && folder && !folder.role ? () => renameFolder(id, folder) : undefined },
            { id: 'delete', label: t('Ordner\nlöschen'), icon: 'trash', large: true, tone: 'red', onClick: id && folder && !folder.role ? () => deleteFolder(id, folder) : undefined },
          ],
        },
        {
          label: t('Aufräumen'),
          buttons: [
            { id: 'read', label: t('Alle als gelesen\nmarkieren'), icon: 'mailOpen', large: true, onClick: id && folder?.unread ? () => markAllRead(id, folder) : undefined },
            { id: 'empty', label: t('Ordner\nleeren'), icon: 'trash', large: true, onClick: id && folder && (folder.role === 'trash' || folder.role === 'junk') && folder.total ? () => emptyFolder(id, folder) : undefined },
          ],
        },
      ];
    }
    if (tab === 'view') {
      const pane = (id: ReadingPosition, label: string) => ({ id, label, icon: 'file' as IconName, active: reading === id, onClick: () => setReading(id) });
      return [
        { label: t('Layout'), buttons: [{ id: 'folders', label: t('Ordner-\nbereich'), icon: 'folder', large: true, active: showFolders, onClick: () => setShowFolders(!showFolders) }] },
        { label: t('Lesebereich'), buttons: [pane('right', t('Rechts')), pane('bottom', t('Unten')), pane('off', t('Aus'))] },
        {
          label: t('Anordnung'),
          buttons: [{
            id: 'threads', label: t('Als Unter-\nhaltungen'), icon: 'list', large: true, active: settings.conversations,
            title: t('Nachrichten eines Verlaufs zusammenfassen. Gilt bei Reihenfolge nach Datum.'),
            onClick: () => setSettings({ ...settings, conversations: !settings.conversations }),
          }],
        },
      ];
    }

    return [
      { label: t('Neu'), buttons: [{ id: 'new', label: t('Neue\nE-Mail'), icon: 'newMail', large: true, tone: 'blue', onClick: newItem }] },
      {
        label: t('Löschen'),
        buttons: [
          { id: 'delete', label: t('Löschen'), icon: 'trash', large: true, tone: 'red', onClick: canAct && (() => removeMessages(selected)) },
          { id: 'archive', label: t('Archivieren'), icon: 'archive', large: true, tone: 'green', onClick: canAct && byRole('archive') && folder?.role !== 'archive' ? () => moveToRole('archive') : undefined },
          { id: 'junk', label: t('Junk-E-Mail'), icon: 'junk', onClick: canAct && byRole('junk') && folder?.role !== 'junk' ? () => moveToRole('junk') : undefined },
        ],
      },
      {
        label: t('Antworten'),
        buttons: [
          { id: 'reply', label: t('Antworten'), icon: 'reply', large: true, onClick: loaded ? () => respond('reply') : undefined },
          { id: 'replyAll', label: t('Allen\nantworten'), icon: 'replyAll', large: true, onClick: loaded ? () => respond('replyAll') : undefined },
          { id: 'forward', label: t('Weiterleiten'), icon: 'forward', large: true, tone: 'blue', onClick: loaded ? () => respond('forward') : undefined },
        ],
      },
      {
        label: t('Verschieben'),
        buttons: [
          { id: 'move', label: t('Verschieben'), icon: 'move', large: true, tone: 'orange', onClick: canAct && (() => setDialog({ kind: 'move' })) },
          { id: 'rules', label: t('Regeln'), icon: 'rules', large: true, onClick: () => setDialog({ kind: 'rules' }) },
        ],
      },
      {
        label: t('Kategorien'),
        buttons: [
          { id: 'categorize', label: t('Kategorisieren'), icon: 'tag', tone: 'orange', onClick: canAct && (() => setDialog({ kind: 'categories' })) },
          { id: 'unread', label: t('Ungelesen/Gelesen'), icon: 'mail', onClick: canAct && (() => setSeen(selected, !selectedItems.every((i) => i.seen))) },
          { id: 'flag', label: t('Zur Nachverfolgung'), icon: 'flag', tone: 'red', onClick: canAct && (() => setFlagged(selected, !selectedItems.every((i) => i.flagged))) },
          { id: 'allread', label: t('Alle als gelesen'), icon: 'mailOpen', onClick: accountId && folder?.unread ? () => markAllRead(accountId, folder) : undefined },
        ],
      },
      {
        label: t('Suchen'),
        buttons: [
          { id: 'people', label: t('Adressbuch'), icon: 'book', onClick: () => switchModule('people') },
          { id: 'filter', label: filter === 'unread' ? t('Alle anzeigen') : t('Nur ungelesene'), icon: 'filter', active: filter === 'unread', onClick: () => setFilter(filter === 'unread' ? 'all' : 'unread') },
        ],
      },
      {
        label: t('Optionen'),
        buttons: [
          { id: 'optDisplay', label: t('Anzeige'), icon: 'settings', onClick: () => setBackstage('display') },
          { id: 'optSignature', label: t('Signatur'), icon: 'pencil', onClick: () => setBackstage('signature') },
          { id: 'optAttachments', label: t('Anhänge'), icon: 'attach', onClick: () => setBackstage('attachments') },
        ],
      },
      { label: t('Senden/Empfangen'), buttons: [{ id: 'sync', label: t('Alle Ordner\nsenden/empfangen'), icon: 'sync', large: true, tone: 'blue', onClick: () => void sendReceive() }] },
    ];
    // Die Aktionen lesen den aktuellen Zustand; neu berechnet wird bei jeder Änderung, die eine Schaltfläche betrifft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, tab, selected, items, message, folder, accountId, filter, reading, showFolders, calendarView, calendarDate, taskFilter, contactId, contacts, accounts, settings, outbox]);

  // ---- Darstellung --------------------------------------------------------
  const moduleLabel = MODULES.find((m) => m.id === module)!.label;
  const windowTitle = module === 'mail' && folder && account ? `${search ? t('Suchergebnisse') : folderName(folder)} - ${account.email} - FreeLook` : `${moduleLabel} - FreeLook`;
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);

  const flatFolders = (all: Folder[], parentId: string | null = null, depth = 0): { folder: Folder; depth: number }[] =>
    childrenOf(all, parentId).flatMap((f) => [{ folder: f, depth }, ...flatFolders(all, f.id, depth + 1)]);

  const myEmails = accounts.filter((a) => !a.demo).map((a) => a.email.toLowerCase());
  const calendars = collections.filter((c) => c.kind === 'calendar');
  const books = collections.filter((c) => c.kind === 'contacts');
  /** Alle Vorkommen desselben Eintrags auf dem Server; bei einer Serie sind das viele Termine in der Liste. */
  const sameEntry = (a: CalEvent, b: CalEvent) => (b.href ? a.calendarId === b.calendarId && a.href === b.href : a.id === b.id);

  /** Speichert einen Termin lokal oder auf dem Server und verschickt auf Wunsch die Einladungen. */
  const saveEvent = async (event: CalEvent, notify: boolean) => {
    // Das Konto, zu dem der Kalender gehört, verschickt auch die Einladungen; bei lokalen Terminen das gerade gewählte.
    const owner = ownerOf(event.calendarId) || accountId || accounts.find((a) => !a.demo)?.id || '';
    const previous = events.find((e) => e.id === event.id);
    let saved = event;
    if (event.attendees?.length) {
      const sender = accounts.find((a) => a.id === owner && !a.demo);
      if (!sender) throw new Error(t('Für eine Besprechung braucht es ein Mailkonto, das die Einladungen verschickt.'));
      saved = {
        ...saved,
        organizer: saved.organizer || { name: sender.name, email: sender.email },
        uid: saved.uid || `${saved.id}@freelook`,
        // Auf dem Server zählt dieser die Änderungen selbst; lokal zählt FreeLook mit.
        sequence: previous && !event.calendarId ? (previous.sequence || 0) + 1 : saved.sequence || 0,
      };
    }
    if (saved.calendarId) saved = await backend.davSaveEvent(owner, saved);
    const stored = saved;
    setEvents((list) => [...list.filter((e) => e.id !== event.id && e.id !== stored.id), stored]);
    if (!previous) setDavDefaults((d) => ({ ...d, calendar: event.calendarId || '' }));
    setDialog(null);
    if (notify && stored.attendees?.length) {
      try {
        await backend.sendMeeting(owner, stored, 'REQUEST');
        setStatus(t('Die Einladung wurde an die Teilnehmer gesendet.'));
      } catch (e) {
        setError(t('Der Termin ist gespeichert, die Einladung wurde aber nicht gesendet: {detail}', { detail: (e as Error).message }));
      }
    }
  };

  /** Löscht einen Termin; bei eigenen Besprechungen erfahren es die Teilnehmer. */
  const deleteEvent = (event: CalEvent) => {
    const owner = ownerOf(event.calendarId) || accountId || accounts.find((a) => !a.demo)?.id || '';
    const mine = !!event.organizer && myEmails.includes(event.organizer.email.toLowerCase());
    const cancel = mine && !!event.attendees?.length;
    const run = async () => {
      setDialog(null);
      try {
        if (cancel) await backend.sendMeeting(owner, event, 'CANCEL');
        if (event.calendarId) await backend.davDeleteEvent(owner, event);
        setEvents((list) => list.filter((e) => !sameEntry(e, event)));
        if (cancel) setStatus(t('Die Absage wurde an die Teilnehmer gesendet.'));
      } catch (e) {
        fail(e);
      }
    };
    if (!cancel && !event.recurring) return void run();
    setDialog({
      kind: 'confirm', title: t('Termin löschen'), confirm: t('Löschen'),
      text: [
        event.recurring ? t('Der Termin gehört zu einer Serie. Gelöscht wird die ganze Serie mit allen Vorkommen.') : '',
        cancel ? t('Die Teilnehmer erhalten eine Absage per Mail.') : '',
      ].filter(Boolean).join(' '),
      onConfirm: () => void run(),
    });
  };

  const saveContact = async (contact: Contact) => {
    const isNew = !contacts.some((c) => c.id === contact.id);
    const saved = contact.bookId ? await backend.davSaveContact(ownerOf(contact.bookId), contact) : contact;
    setContacts((list) => [...list.filter((c) => c.id !== contact.id && c.id !== saved.id), saved]);
    if (isNew) setDavDefaults((d) => ({ ...d, book: contact.bookId || '' }));
    setContactId(saved.id);
    setDialog(null);
  };

  const deleteContact = (contact: Contact) => {
    setDialog(null);
    (contact.bookId ? backend.davDeleteContact(ownerOf(contact.bookId), contact) : Promise.resolve())
      .then(() => setContacts((list) => list.filter((c) => c.id !== contact.id)))
      .catch(fail);
  };

  /** Beendet das Abo eines Kalenders; seine Termine verschwinden aus FreeLook, beim Herausgeber ändert sich nichts. */
  const unsubscribe = (calendar: DavCollection) =>
    setDialog({
      kind: 'confirm', title: t('Abo beenden'), confirm: t('Abo beenden'),
      text: t('Der Kalender „{name}“ wird nicht mehr angezeigt. Am Kalender selbst ändert sich nichts.', { name: calendar.name }),
      onConfirm: () => {
        setDialog(null);
        backend.unsubscribeCalendar(calendar.id).then(() => {
          setCollections((list) => list.filter((c) => c.id !== calendar.id));
          setEvents((list) => list.filter((e) => e.calendarId !== calendar.id));
        }).catch(fail);
      },
    });

  // ---- Besprechungsanfragen in Nachrichten -----------------------------------
  /** Der Kalender, in den eine angenommene Einladung dieses Kontos kommt: ein eigener auf dem Server, sonst der lokale. */
  const inviteCalendar = (id: string): string | null => {
    const own = calendars.filter((c) => c.accountId === id && !c.readOnly);
    return (own.find((c) => c.id === davDefaults.calendar) || own[0])?.id || null;
  };

  const answerInvite = async (blobId: string, invite: Invite, answer: InviteAnswer) => {
    if (!accountId) return;
    const target = inviteCalendar(accountId);
    const event = await backend.answerInvite(accountId, blobId, answer, target);
    // Eine frühere Antwort auf dieselbe Einladung wird ersetzt, gleich in welchem Kalender sie lag.
    setEvents((list) => [...list.filter((e) => !(e.uid && e.uid === invite.uid) || ownerOf(e.calendarId) === SUBSCRIPTION), ...(event ? [event] : [])]);
  };

  const removeInvite = async (invite: Invite) => {
    // Abonnierte Kalender lassen sich nicht ändern; was dort steht, verschwindet erst, wenn sein Herausgeber es entfernt.
    const own = (e: CalEvent) => !!e.uid && e.uid === invite.uid && ownerOf(e.calendarId) !== SUBSCRIPTION;
    for (const event of events.filter(own)) {
      if (event.calendarId) await backend.davDeleteEvent(ownerOf(event.calendarId), event);
    }
    setEvents((list) => list.filter((e) => !own(e)));
  };

  const applyInviteReply = async (blobId: string, event: CalEvent) => {
    if (!accountId) return;
    const attendees = await backend.applyInviteReply(accountId, blobId, event);
    if (!attendees) throw new Error(t('Der Absender dieser Antwort steht nicht auf der Teilnehmerliste des Termins.'));
    setEvents((list) => list.map((e) => (sameEntry(e, event) ? { ...e, attendees } : e)));
  };
  const saveTask = (task: Task) => {
    setTasks((list) => (list.some((t) => t.id === task.id) ? list.map((t) => (t.id === task.id ? task : t)) : [...list, task]));
    setDialog(null);
  };

  const navigation = (
    <div className="module-nav">
      {MODULES.map((m, i) => (
        <button key={m.id} className={module === m.id ? 'is-current' : ''} title={t('{name} (Strg+{digit})', { name: m.label, digit: i + 1 })} onClick={() => switchModule(m.id)}>
          <Icon name={m.icon} size={20} />
        </button>
      ))}
    </div>
  );

  return (
    <div className={`app${inApp ? ' in-app' : ''}${settings.density === 'compact' ? ' is-compact' : ''} platform-${window.freelook?.platform || 'web'}`}>
      <div className="titlebar">
        <div className="titlebar-quick">
          <span className="app-mark" title="FreeLook">F</span>
          <button title={t('Alle Ordner senden/empfangen (F9)')} onClick={() => void sendReceive()}><Icon name="sync" size={15} /></button>
        </div>
        <div className="titlebar-search">
          <Icon name="search" size={14} />
          <input
            ref={searchBox}
            placeholder={t('Suchen')}
            title={t('Suchen in Absender, Betreff und Text. Filter: von:, an:, betreff:, ist:ungelesen, ist:gekennzeichnet')}
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (!e.target.value && search) applySearch('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applySearch(searchInput);
              if (e.key === 'Escape') {
                setSearchInput('');
                if (search) applySearch('');
                e.currentTarget.blur();
              }
            }}
          />
          {searchInput && (
            <button title={t('Suche schließen')} onClick={() => { setSearchInput(''); if (search) applySearch(''); }}><Icon name="close" size={12} /></button>
          )}
        </div>
        <div className="titlebar-title">{windowTitle}</div>
      </div>

      <Ribbon
        tabs={tabs}
        tab={tab}
        groups={groups}
        onTab={(id) => (id === 'file' ? setBackstage('info') : setTab(id))}
      />

      {update && (
        <div className="update-bar" role="status">
          <Icon name="download" size={16} />
          <span>
            {updating
              ? t('FreeLook {version} wird heruntergeladen. Danach startet der Installer, und FreeLook öffnet sich neu.', { version: update.version })
              : t('FreeLook {version} ist verfügbar. Sie verwenden {current}.', { version: update.version, current: version })}
          </span>
          {!updating && (
            <>
              <button className="button is-primary" onClick={installUpdate}>{update.installable ? t('Jetzt installieren') : t('Zur Download-Seite')}</button>
              <button className="button" onClick={() => void backend.openUpdatePage(update).catch(fail)}>{t('Was ist neu?')}</button>
              <button className="button" onClick={() => setUpdate(null)}>{t('Später')}</button>
            </>
          )}
        </div>
      )}

      <div className="workspace">
        {showFolders && (
          <>
            <div className="left-pane" style={{ width: folderWidth }}>
              {module === 'mail' && (
                <FolderPane
                  accounts={accounts}
                  folders={folders}
                  current={current}
                  onSelect={selectFolder}
                  onDropMessages={(ref, ids) => moveMessages(ids, ref)}
                  onContextMenu={folderMenu}
                />
              )}
              {module === 'calendar' && (
                <div className="folder-pane">
                  <MiniCalendar date={calendarDate} events={events} onPick={setCalendarDate} />
                  <div className="folder-heading"><Icon name="chevronDown" size={12} /><span>{t('Meine Kalender')}</span></div>
                  <div className="pane-note"><Icon name="calendar" size={14} /> {t('Kalender (dieser Computer)')}</div>
                  {calendars.map((c) => (
                    <div className="pane-note" key={c.id} title={c.category ? t('Abonnierter Kalender (nur lesen)') : accounts.find((a) => a.id === c.accountId)?.email}>
                      <span className="pane-dot" style={{ background: (c.category && CATEGORIES[c.category]?.color) || c.color || 'var(--brand)' }} /> <span className="pane-name">{c.name}</span>
                      {c.category && <button className="pane-remove" title={t('Abo beenden')} onClick={() => unsubscribe(c)}><Icon name="close" size={12} /></button>}
                    </div>
                  ))}
                </div>
              )}
              {module === 'people' && (
                <div className="folder-pane">
                  <div className="folder-heading"><Icon name="chevronDown" size={12} /><span>{t('Meine Kontakte')}</span></div>
                  <div className="pane-note"><Icon name="people" size={14} /> {t('Kontakte (dieser Computer)')} · {contacts.filter((c) => !c.bookId).length}</div>
                  {books.map((b) => (
                    <div className="pane-note" key={b.id} title={accounts.find((a) => a.id === b.accountId)?.email}>
                      <Icon name="people" size={14} /> {b.name} · {contacts.filter((c) => c.bookId === b.id).length}
                    </div>
                  ))}
                </div>
              )}
              {module === 'tasks' && (
                <div className="folder-pane">
                  <div className="folder-heading"><Icon name="chevronDown" size={12} /><span>{t('Meine Aufgaben')}</span></div>
                  <div className="pane-note"><Icon name="tasks" size={14} /> {t('Aufgaben (dieser Computer) · {count} offen', { count: tasks.filter((x) => !x.done).length })}</div>
                </div>
              )}
              {navigation}
            </div>
            <div className="splitter" onPointerDown={(e) => dragFolders(e)} />
          </>
        )}

        {module === 'mail' && (
          <div className={`mail-area reading-${reading}${zoomed ? ' is-zoomed' : ''}`}>
            <div className="list-wrap" style={reading === 'right' ? { width: listWidth } : reading === 'bottom' ? { height: listHeight } : undefined}>
              <MessageList
                rows={rows}
                loaded={items.length}
                total={total}
                loading={loading && items.length === 0}
                folder={folder}
                search={search}
                everywhere={everywhere}
                filter={filter}
                preview={settings.preview}
                sort={sort}
                selected={selected}
                folderLabel={(item) => {
                  if (!search || !everywhere) return undefined;
                  const found = accountFolders.find((f) => f.id === item.folderIds[0]);
                  return found ? folderName(found) : undefined;
                }}
                onFilter={(f) => { setFilter(f); setLimit(50); }}
                onSort={setSort}
                onEverywhere={(all) => { setEverywhere(all); setLimit(50); setItems([]); setSelected([]); }}
                onToggleThread={(thread) =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(thread)) next.delete(thread);
                    else next.add(thread);
                    return next;
                  })
                }
                onSelect={selectMessage}
                onOpen={openItem}
                onFlag={(item) => setFlagged([item.id], !item.flagged)}
                onDelete={(item) => removeMessages([item.id])}
                onContextMenu={messageMenu}
                onLoadMore={() => setLimit((l) => l + 50)}
              />
            </div>
            {(reading !== 'off' || zoomed) && (
              <>
                <div className={`splitter${reading === 'bottom' ? ' is-horizontal' : ''}`} onPointerDown={(e) => (reading === 'right' ? dragList(e) : dragListHeight(e, 'y'))} />
                <ReadingPane
                  accountId={accountId}
                  message={message && selected.length === 1 ? message : null}
                  loading={messageLoading}
                  selectedCount={selected.length}
                  autoImages={settings.autoImages}
                  zoomed={zoomed}
                  onClose={() => setZoomed(false)}
                  printRef={printRef}
                  onStatus={setStatus}
                  onReply={() => respond('reply')}
                  onReplyAll={() => respond('replyAll')}
                  onForward={() => respond('forward')}
                  onEditDraft={() => message && editDraft(message)}
                  onError={setError}
                  invites={{ events: events.filter((e) => ownerOf(e.calendarId) !== SUBSCRIPTION), onAnswer: answerInvite, onRemove: removeInvite, onReply: applyInviteReply }}
                />
              </>
            )}
          </div>
        )}
        {module === 'calendar' && (
          <CalendarView
            date={calendarDate}
            view={calendarView}
            events={events}
            onDate={setCalendarDate}
            onOpen={(event) => setDialog({ kind: 'event', event })}
            onCreate={(start, allDay) => setDialog({ kind: 'event', event: newEvent(start, allDay) })}
          />
        )}
        {module === 'people' && (
          <PeopleView
            contacts={contacts}
            selectedId={contactId}
            search={searchInput}
            onSelect={setContactId}
            onEdit={(contact) => setDialog({ kind: 'contact', contact })}
            onMail={(c) => newMail(formatAddress(c) + '; ')}
          />
        )}
        {module === 'tasks' && (
          <TasksView
            tasks={tasks}
            filter={taskFilter}
            search={searchInput}
            onChange={(task) => setTasks((list) => list.map((t) => (t.id === task.id ? task : t)))}
            onEdit={(task) => setDialog({ kind: 'task', task })}
            onAdd={(title) => setTasks((list) => [...list, { ...newTask(), id: uid(), title }])}
          />
        )}
      </div>

      <div className="statusbar">
        {module === 'mail' ? (
          <>
            <span>{t('Elemente: {count}', { count: search ? total : folder?.total ?? 0 })}</span>
            {!search && <span>{t('Ungelesen: {count}', { count: folder?.unread ?? 0 })}</span>}
          </>
        ) : (
          <span>{t('Elemente: {count}', { count: module === 'calendar' ? events.length : module === 'people' ? contacts.length : tasks.length })}</span>
        )}
        <span className="statusbar-space" />
        {offline && <span className="statusbar-offline" title={t('Der Mailserver ist nicht erreichbar. Angezeigt wird der zuletzt geladene Stand; Änderungen sind erst wieder mit Verbindung möglich.')}>{t('Offline – zuletzt geladener Stand')}</span>}
        <span>{status}</span>
        {account && !offline && <span>{account.demo ? t('Beispieldaten') : t('Verbunden mit: {server} ({protocol})', { server: account.serverUrl.replace(/^https?:\/\//, ''), protocol: account.protocol === 'imap' ? 'IMAP' : 'JMAP' })}</span>}
      </div>

      {error && (
        <div className="toast" role="alert">
          <Icon name="info" size={16} />
          <span>{error}</span>
          <button className="icon-button" onClick={() => setError('')} title={t('Schließen')}><Icon name="close" size={12} /></button>
        </div>
      )}

      {backstage && (
        <Backstage
          accounts={accounts}
          version={version}
          page={backstage}
          accountId={accountId}
          settings={settings}
          onSettings={setSettings}
          onBack={() => setBackstage(null)}
          onAddAccount={() => setDialog({ kind: 'account' })}
          onImport={(id) => { setBackstage(null); setDialog({ kind: 'import', targetId: id }); }}
          onRemoveAccount={removeAccount}
          onTransfer={(mode) => setDialog({ kind: 'transfer', mode })}
          davInfos={davInfos}
          onDav={(id) => setDialog({ kind: 'dav', accountId: id })}
        />
      )}

      {composes.map((compose) => {
        const owner = accounts.find((a) => a.id === compose.accountId);
        if (!owner) return null;
        // Abgelegte Fenster bleiben bestehen und sind nur ausgeblendet; so geht kein getippter Text verloren.
        return (
          <div key={compose.key} style={compose.key === activeCompose ? undefined : { display: 'none' }}>
            <Compose
              init={compose}
              account={owner}
              contacts={contacts}
              maxAttachMb={settings.maxAttachMb}
              attachReminder={settings.attachReminder}
              signature={signatureBlock(settings, compose.accountId)}
              onEditSignature={() => setBackstage('signature')}
              onSend={(draft) => sendDraft(compose.accountId, draft)}
              onSaveDraft={(draft) => saveDraft(compose.accountId, draft)}
              onSchedule={(draft, sendAt) => scheduleDraft(compose.accountId, draft, sendAt)}
              onUpload={async (file) => backend.uploadAttachment(compose.accountId, file.name, file.type || 'application/octet-stream', await file.arrayBuffer())}
              onMinimize={() => setActiveCompose(null)}
              onClose={() => closeCompose(compose.key)}
            />
          </div>
        );
      })}
      {composes.length > 0 && !activeCompose && (
        <div className="compose-tabs">
          {composes.map((compose) => (
            <button key={compose.key} onClick={() => setActiveCompose(compose.key)} title={t('Dieses Fenster wieder öffnen')}>
              <Icon name="pencil" size={13} /> {compose.subject || compose.title}
            </button>
          ))}
        </div>
      )}

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}

      {dialog?.kind === 'account' && (
        <AccountDialog
          first={booted && accounts.length === 0}
          onAdd={addAccount}
          onTransfer={() => setDialog({ kind: 'transfer', mode: 'import' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'transfer' && (
        <TransferDialog
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          // Konten, Einstellungen und Regeln stehen an vielen Stellen im Speicher; ein neu geladenes Fenster liest alles frisch ein.
          onImported={() => window.location.reload()}
        />
      )}
      {dialog?.kind === 'subscribe' && (
        <SubscribeDialog
          onClose={() => setDialog(null)}
          onSubscribe={async (input) => {
            applySubscriptions(await backend.subscribeCalendar(input));
            setDialog(null);
            setStatus(t('Der Kalender ist abonniert.'));
          }}
        />
      )}
      {dialog?.kind === 'dav' && accounts.some((a) => a.id === dialog.accountId) && (
        <DavDialog
          account={accounts.find((a) => a.id === dialog.accountId)!}
          current={davInfos.find((d) => d.accountId === dialog.accountId) || null}
          onClose={() => setDialog(null)}
          onDone={() => {
            const id = dialog.accountId;
            setDialog(null);
            // Nach dem Trennen verschwindet, was vom Server kam; nach dem Verbinden wird es geladen.
            backend.davAccounts().then((infos) => {
              setDavInfos(infos);
              if (!infos.some((d) => d.accountId === id)) return dropDav(id);
              setStatus(t('Kalender und Kontakte werden geladen …'));
              return syncDav(id).then(() => setStatus(t('Kalender und Kontakte sind auf dem neuesten Stand.')));
            }).catch(fail);
          }}
        />
      )}
      {dialog?.kind === 'prompt' && <PromptDialog {...dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'confirm' && <ConfirmDialog {...dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'move' && (
        <Modal title={t('Elemente verschieben')} onClose={() => setDialog(null)} footer={<button className="button" onClick={() => setDialog(null)}>{t('Abbrechen')}</button>}>
          <p className="modal-text">{t('Ausgewählte Elemente in diesen Ordner verschieben:')}</p>
          <div className="move-list">
            {flatFolders(accountFolders).map(({ folder: f, depth }) => (
              <button
                key={f.id}
                style={{ paddingLeft: 10 + depth * 16 }}
                disabled={f.id === current?.folderId && !search}
                onClick={() => {
                  setDialog(null);
                  if (accountId) moveMessages(selected, { accountId, folderId: f.id });
                }}
              >
                <Icon name="folder" size={15} /> {folderName(f)}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {dialog?.kind === 'categories' && (
        <Modal title={t('Kategorisieren')} onClose={() => setDialog(null)} footer={<button className="button is-primary" onClick={() => setDialog(null)}>{t('Schließen')}</button>}>
          <p className="modal-text">{t('Kategorien liegen auf dem Mailserver und erscheinen auch in anderen Programmen, die sie kennen.')}</p>
          <div className="move-list">
            {MAIL_CATEGORIES.map((c) => {
              const set = selectedItems.length > 0 && selectedItems.every((i) => i.categories.includes(c.id));
              return (
                <button key={c.id} style={{ paddingLeft: 10 }} onClick={() => toggleCategory(selected, c.id)}>
                  <span className="menu-color" style={{ background: c.color }} /> {t(c.name)}
                  {set && <Icon name="check" size={14} className="move-check" />}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          accounts={accounts.filter((a) => !a.demo)}
          targetId={dialog.targetId || accountId}
          progress={importProgress}
          onRunning={(running) => {
            importing.current = running;
            if (running) setImportProgress(null);
          }}
          onDone={(id) => {
            refreshFolders(id).catch(() => undefined);
            setReload((n) => n + 1);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'rules' && (
        <RulesDialog
          rules={rules}
          accounts={accounts.filter((a) => !a.demo || !inApp)}
          folders={folders}
          accountId={accountId}
          onChange={setRules}
          onApplyNow={() => {
            if (!accountId) return;
            applyRules(accountId, items)
              .then((count) => {
                setStatus(t('Die Regeln haben {count} Nachrichten in diesem Ordner erfasst.', { count }));
                afterChange(accountId);
                setReload((n) => n + 1);
              })
              .catch(fail);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'outbox' && (
        <Modal title={t('Postausgang')} width={620} onClose={() => setDialog(null)} footer={<button className="button is-primary" onClick={() => setDialog(null)}>{t('Schließen')}</button>}>
          <p className="modal-text">{t('Diese Nachrichten sendet FreeLook zum genannten Zeitpunkt, sofern das Programm dann läuft; sonst gleich beim nächsten Start. Bis dahin liegen sie in den Entwürfen.')}</p>
          {outbox.length === 0 && <div className="list-note">{t('Es ist keine Nachricht vorgemerkt.')}</div>}
          {outbox.map((entry) => (
            <div className="outbox-row" key={entry.id}>
              <div>
                <div className="outbox-subject">{entry.subject || t('(Kein Betreff)')}</div>
                <div className="outbox-meta">{t('An:')} {entry.to} · {formatLong(entry.sendAt)}</div>
                {entry.error && <div className="outbox-error">{entry.error}</div>}
              </div>
              <button className="button" onClick={() => { setOutbox((list) => list.map((e) => (e.id === entry.id ? { ...e, error: undefined } : e))); void sendScheduled({ ...entry, error: undefined }); }}>{t('Jetzt senden')}</button>
              <button className="button" title={t('Die Nachricht bleibt als Entwurf erhalten')} onClick={() => setOutbox((list) => list.filter((e) => e.id !== entry.id))}>{t('Nicht senden')}</button>
            </div>
          ))}
        </Modal>
      )}
      {dialog?.kind === 'shortcuts' && (
        <Modal title={t('Tastenkombinationen')} width={520} onClose={() => setDialog(null)} footer={<button className="button is-primary" onClick={() => setDialog(null)}>{t('Schließen')}</button>}>
          <table className="shortcuts"><tbody>{SHORTCUTS.map(([k, text]) => <tr key={k}><th>{k}</th><td>{text}</td></tr>)}</tbody></table>
        </Modal>
      )}
      {dialog?.kind === 'event' && (
        <EventDialog event={dialog.event} calendars={calendars} defaultCalendarId={davDefaults.calendar} myEmails={myEmails} onSave={saveEvent} onDelete={deleteEvent} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'contact' && (
        <ContactDialog contact={dialog.contact} books={books} defaultBookId={davDefaults.book} onSave={saveContact} onDelete={deleteContact} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'task' && (
        <TaskDialog task={dialog.task} onSave={saveTask} onDelete={(id) => { setTasks((list) => list.filter((t) => t.id !== id)); setDialog(null); }} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
