import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions, safeStorage, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { MailClient } from './client';
import { discover } from './discover';
import { setLang, t } from './i18n';
import { ImapClient } from './imap';
import { runImport } from './import';
import { JmapClient, normalizeUrl } from './jmap';
import { checkUpdate, downloadAndRun, REPOSITORY } from './update';
import type { AccountInfo, Attachment, Draft, ImportRequest, ListOptions, NewAccount, ServerSettings, UpdateInfo } from '../src/backend/types';

interface StoredAccount extends AccountInfo {
  settings: ServerSettings;
  /** Kennwort, mit dem Schlüsselspeicher des Betriebssystems verschlüsselt (Base64). */
  secret: string | null;
}

let win: BrowserWindow | null = null;
const clients = new Map<string, MailClient>();
/** Alte Postfächer, die nur für einen Import verbunden sind. Sie stehen in keiner Datei. */
const importSources = new Map<string, MailClient>();
let importRunning = false;
let importCancelled = false;
/** Kennwörter, die sich auf diesem System nicht verschlüsselt ablegen lassen, gelten nur bis zum Beenden. */
const sessionPasswords = new Map<string, string>();

const file = (name: string) => path.join(app.getPath('userData'), name);

/**
 * Protokoll für die Testphase: jeder gescheiterte Aufruf mit Zeit und Meldung.
 * Kennwörter und Inhalte von Nachrichten stehen nie darin.
 */
function log(line: string): void {
  try {
    const target = file('freelook.log');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Das Protokoll soll nicht unbegrenzt wachsen; ab einem Megabyte beginnt es neu.
    if (fs.existsSync(target) && fs.statSync(target).size > 1_000_000) fs.renameSync(target, target + '.alt');
    fs.appendFileSync(target, `${new Date().toISOString()} ${line.replace(/\s+/g, ' ')}\n`, 'utf8');
  } catch {
    /* Ein Protokoll, das sich nicht schreiben lässt, darf die App nicht aufhalten. */
  }
}

function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown): void {
  const target = file(name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt keine halbe Datei.
  fs.writeFileSync(target + '.neu', JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(target + '.neu', target);
}

/** Konten aus der Zeit vor IMAP kennen nur die Adresse des JMAP-Servers; sie werden beim Lesen ergänzt. */
const loadAccounts = (): StoredAccount[] =>
  readJson<StoredAccount[]>('konten.json', []).map((a) => ({
    ...a,
    protocol: a.protocol || 'jmap',
    settings: a.settings || { protocol: 'jmap', username: a.username, jmapUrl: a.serverUrl },
  }));
const publicInfo = ({ secret: _secret, settings: _settings, ...info }: StoredAccount): AccountInfo => info;

function createClient(settings: ServerSettings, password: string, email: string, name: string): MailClient {
  if (settings.protocol === 'imap') {
    if (!settings.imap) throw new Error(t('Für dieses Konto fehlt der Server für den Empfang.'));
    return new ImapClient(settings.imap, settings.smtp, settings.username, password, email, name);
  }
  return new JmapClient(settings.jmapUrl || '', settings.username, password, email, name);
}

/**
 * Probiert die ermittelten Zugänge der Reihe nach durch und liefert den ersten,
 * an dem die Anmeldung gelingt. JMAP hat Vorrang, weil es mehr kann.
 */
async function autoSetup(input: NewAccount): Promise<{ settings: ServerSettings; client: MailClient }> {
  const found = await discover(input.email);
  const candidates: ServerSettings[] = [];
  for (const username of found.usernames) {
    if (found.jmapUrl) candidates.push({ protocol: 'jmap', username, jmapUrl: found.jmapUrl });
  }
  for (const username of found.usernames) {
    if (found.imap) candidates.push({ protocol: 'imap', username, imap: found.imap, smtp: found.smtp || undefined });
  }
  if (!candidates.length) {
    throw new Error(t('Für {domain} ließ sich kein Mailserver ermitteln. Bitte die Servereinstellungen von Hand eintragen.', { domain: found.domain || input.email }));
  }
  let lastError: Error | null = null;
  for (const settings of candidates) {
    const candidate = createClient(settings, input.password, input.email, input.name);
    try {
      await candidate.connect();
      return { settings, client: candidate };
    } catch (err) {
      candidate.close();
      lastError = err as Error;
    }
  }
  throw new Error([lastError?.message, found.hint].filter(Boolean).join(' '));
}

function passwordOf(account: StoredAccount): string {
  const fromSession = sessionPasswords.get(account.id);
  if (fromSession) return fromSession;
  if (account.secret && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(account.secret, 'base64'));
  }
  throw new Error(t('Für das Konto {email} ist kein Kennwort gespeichert. Bitte das Konto neu hinzufügen.', { email: account.email }));
}

/** Lässt sich der Server melden, wenn sich im Posteingang etwas ändert, erfährt es die Oberfläche sofort. */
function watch(accountId: string, mailClient: MailClient): void {
  mailClient.watch?.(() => win?.webContents.send('freelook:changed', accountId));
}

function client(accountId: string): MailClient {
  const existing = clients.get(accountId);
  if (existing) return existing;
  const account = loadAccounts().find((a) => a.id === accountId);
  if (!account) throw new Error(t('Dieses Konto gibt es nicht mehr.'));
  const created = createClient(account.settings, passwordOf(account), account.email, account.name);
  clients.set(accountId, created);
  watch(accountId, created);
  return created;
}

// Alles, was die Oberfläche aufrufen darf. Die Namen entsprechen der
// Schnittstelle Backend in src/backend/types.ts.
const api: Record<string, (...args: any[]) => Promise<unknown>> = {
  async setLanguage(lang: 'de' | 'en') {
    setLang(lang);
  },

  discover: async (email: string) => discover(email),

  async accounts() {
    return loadAccounts().map(publicInfo);
  },

  async addAccount(input: NewAccount) {
    let settings: ServerSettings;
    let probe: MailClient;
    if (input.settings) {
      settings = input.settings.protocol === 'jmap'
        ? { protocol: 'jmap', username: input.settings.username, jmapUrl: normalizeUrl(input.settings.jmapUrl || '') }
        : input.settings;
      probe = createClient(settings, input.password, input.email, input.name);
      await probe.connect();
    } else {
      ({ settings, client: probe } = await autoSetup(input));
    }
    // Der Empfang steht. Klappt der Versand nicht, soll das jetzt auffallen und nicht bei der ersten Antwort.
    if (probe instanceof ImapClient) {
      if (!settings.smtp) {
        probe.close();
        throw new Error(t('Der Empfang klappt, aber für den Versand ließ sich kein Server ermitteln. Bitte den Postausgangsserver von Hand eintragen.'));
      }
      try {
        await probe.verifySmtp();
      } catch (err) {
        probe.close();
        throw new Error(t('Der Empfang klappt, der Versand aber nicht: {detail}', { detail: (err as Error).message }));
      }
    }
    const id = randomUUID();
    const canEncrypt = safeStorage.isEncryptionAvailable();
    const account: StoredAccount = {
      id,
      name: input.name,
      email: input.email,
      protocol: settings.protocol,
      serverUrl: settings.protocol === 'jmap' ? settings.jmapUrl || '' : settings.imap!.host,
      username: settings.username,
      settings,
      secret: canEncrypt ? safeStorage.encryptString(input.password).toString('base64') : null,
    };
    if (!canEncrypt) sessionPasswords.set(id, input.password);
    writeJson('konten.json', [...loadAccounts(), account]);
    clients.set(id, probe);
    watch(id, probe);
    return publicInfo(account);
  },

  async removeAccount(accountId: string) {
    writeJson('konten.json', loadAccounts().filter((a) => a.id !== accountId));
    clients.get(accountId)?.close();
    clients.delete(accountId);
    sessionPasswords.delete(accountId);
  },

  folders: async (accountId: string) => client(accountId).folders(),
  messages: async (accountId: string, folderId: string, options: ListOptions) => client(accountId).messages(folderId, options),
  message: async (accountId: string, id: string) => client(accountId).message(id),
  setFlags: async (accountId: string, ids: string[], flags: { seen?: boolean; flagged?: boolean }) => client(accountId).setFlags(ids, flags),
  setCategories: async (accountId: string, ids: string[], add: string[], remove: string[]) => client(accountId).setCategories(ids, add, remove),
  move: async (accountId: string, ids: string[], folderId: string) => client(accountId).move(ids, folderId),
  remove: async (accountId: string, ids: string[], permanent: boolean) => client(accountId).remove(ids, permanent),
  markAllRead: async (accountId: string, folderId: string) => client(accountId).markAllRead(folderId),
  emptyFolder: async (accountId: string, folderId: string) => client(accountId).emptyFolder(folderId),
  send: async (accountId: string, draft: Draft) => client(accountId).send(draft),
  saveDraft: async (accountId: string, draft: Draft) => client(accountId).saveDraft(draft),
  createFolder: async (accountId: string, name: string, parentId: string | null) => client(accountId).createFolder(name, parentId),
  renameFolder: async (accountId: string, folderId: string, name: string) => client(accountId).renameFolder(folderId, name),
  deleteFolder: async (accountId: string, folderId: string) => client(accountId).deleteFolder(folderId),

  async blobDataUrl(accountId: string, blobId: string, type: string) {
    const data = await client(accountId).download(blobId, 'inhalt', type);
    return `data:${type || 'application/octet-stream'};base64,${data.toString('base64')}`;
  },

  async saveAttachment(accountId: string, attachment: Attachment) {
    if (!win) return;
    const safeName = path.basename(attachment.name || 'anhang').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const choice = await dialog.showSaveDialog(win, {
      title: t('Anlage speichern'),
      defaultPath: path.join(app.getPath('downloads'), safeName),
    });
    if (choice.canceled || !choice.filePath) return;
    const data = await client(accountId).download(attachment.blobId, safeName, attachment.type);
    fs.writeFileSync(choice.filePath, data);
  },

  /**
   * Zeigt eine PDF-Anlage in einem eigenen Fenster. Die Datei wird dafür in
   * den Ordner für Zwischenablagen geschrieben und beim Schließen gelöscht.
   * Angezeigt wird sie vom eingebauten PDF-Betrachter; ausgeführt wird nichts.
   */
  async previewPdf(accountId: string, attachment: Attachment) {
    const data = await client(accountId).download(attachment.blobId, attachment.name, attachment.type);
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(t('Diese Anlage ist keine PDF-Datei und lässt sich nicht anzeigen.'));
    const folder = path.join(app.getPath('temp'), 'FreeLook-Vorschau');
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, `${randomUUID()}.pdf`);
    fs.writeFileSync(target, data);
    const viewer = new BrowserWindow({
      width: 1000,
      height: 800,
      parent: win || undefined,
      title: path.basename(attachment.name || 'PDF').replace(/[\x00-\x1f]/g, ''),
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true },
    });
    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    viewer.webContents.on('will-navigate', (event) => event.preventDefault());
    viewer.on('closed', () => fs.rm(target, { force: true }, () => undefined));
    await viewer.loadFile(target);
  },

  /**
   * Zeigt die Seitenansicht eines fertigen HTML-Dokuments. Der Druckdialog von
   * Windows bietet für Programme wie dieses keine Vorschau; deshalb erzeugt
   * FreeLook die Seiten selbst als PDF und zeigt sie in einem eigenen Fenster.
   * Gedruckt wird von dort aus, und die Seiten lassen sich als PDF speichern.
   */
  async printHtml(title: string, html: string) {
    const folder = path.join(app.getPath('temp'), 'FreeLook-Druck');
    fs.mkdirSync(folder, { recursive: true });
    const base = path.join(folder, randomUUID());
    fs.writeFileSync(base + '.html', html, 'utf8');
    // Das Dokument wird ohne Skripte in einem unsichtbaren Fenster geladen; von ihm stammen die Seiten und der Ausdruck.
    const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const cleanUp = () => {
      if (!page.isDestroyed()) page.destroy();
      for (const ending of ['.html', '.pdf']) fs.rm(base + ending, { force: true }, () => undefined);
    };
    try {
      await page.loadFile(base + '.html');
      fs.writeFileSync(base + '.pdf', await page.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }));
    } catch (err) {
      cleanUp();
      throw err;
    }
    const name = String(title).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'FreeLook';
    const viewer = new BrowserWindow({
      width: 980,
      height: 860,
      parent: win || undefined,
      title: t('Seitenansicht – {title}', { title: name }),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true },
    });
    // Die Menüleiste des Fensters dient als Werkzeugleiste: drei Befehle, jeder ein Klick.
    viewer.setMenu(Menu.buildFromTemplate([
      { label: t('Drucken …'), accelerator: 'CmdOrCtrl+P', click: () => { if (!page.isDestroyed()) page.webContents.print({ printBackground: true }); } },
      {
        label: t('Als PDF speichern …'),
        accelerator: 'CmdOrCtrl+S',
        click: async () => {
          const choice = await dialog.showSaveDialog(viewer, {
            title: t('Als PDF speichern'),
            defaultPath: path.join(app.getPath('documents'), name + '.pdf'),
            filters: [{ name: 'PDF', extensions: ['pdf'] }],
          });
          if (!choice.canceled && choice.filePath) fs.copyFileSync(base + '.pdf', choice.filePath);
        },
      },
      { label: t('Schließen'), accelerator: 'Esc', click: () => viewer.close() },
    ]));
    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    viewer.webContents.on('will-navigate', (event) => event.preventDefault());
    viewer.on('closed', cleanUp);
    await viewer.loadFile(base + '.pdf');
  },

  async saveAllAttachments(accountId: string, attachments: Attachment[]) {
    if (!win || !attachments.length) return 0;
    const choice = await dialog.showOpenDialog(win, {
      title: t('Alle Anlagen speichern'),
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    const folder = choice.filePaths[0];
    if (choice.canceled || !folder) return 0;
    let saved = 0;
    for (const attachment of attachments) {
      const safeName = path.basename(attachment.name || 'anhang').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      const { name, ext } = path.parse(safeName);
      // Vorhandene Dateien werden nicht überschrieben; die neue bekommt eine Nummer.
      let target = path.join(folder, safeName);
      for (let n = 2; fs.existsSync(target); n++) target = path.join(folder, `${name} (${n})${ext}`);
      fs.writeFileSync(target, await client(accountId).download(attachment.blobId, safeName, attachment.type));
      saved++;
    }
    return saved;
  },

  uploadAttachment: async (accountId: string, name: string, type: string, data: ArrayBuffer) => client(accountId).upload(name, type, data),

  /**
   * Verbindet ein altes Postfach nur für einen Import. Gebraucht wird allein
   * der Empfang; ein Server für den Versand ist dafür nicht nötig.
   */
  async openImportSource(input: { email: string; password: string; settings?: ServerSettings }) {
    let source: MailClient;
    if (input.settings) {
      const settings: ServerSettings = input.settings.protocol === 'jmap'
        ? { protocol: 'jmap', username: input.settings.username, jmapUrl: normalizeUrl(input.settings.jmapUrl || '') }
        : input.settings;
      source = createClient(settings, input.password, input.email, '');
      await source.connect();
    } else {
      ({ client: source } = await autoSetup({ name: '', email: input.email, password: input.password }));
    }
    const token = randomUUID();
    importSources.set(token, source);
    return { token, folders: await source.folders() };
  },

  async closeImportSource(token: string) {
    importSources.get(token)?.close();
    importSources.delete(token);
  },

  /** Übernimmt Ordner eines Kontos in ein anderes. Den Fortschritt erfährt die Oberfläche laufend über eine Meldung. */
  async startImport(request: ImportRequest) {
    if (importRunning) throw new Error(t('Es läuft bereits ein Import.'));
    if (request.sourceAccountId === request.targetAccountId) throw new Error(t('Quelle und Ziel müssen verschiedene Konten sein.'));
    const source = request.sourceToken ? importSources.get(request.sourceToken) : request.sourceAccountId ? client(request.sourceAccountId) : undefined;
    if (!source) throw new Error(t('Das alte Postfach ist nicht mehr verbunden. Bitte noch einmal verbinden.'));
    importRunning = true;
    importCancelled = false;
    try {
      const summary = await runImport(
        source,
        client(request.targetAccountId),
        request,
        (progress) => win?.webContents.send('freelook:import', progress),
        () => importCancelled,
      );
      log(`Import: ${summary.copied} kopiert, ${summary.skipped} übersprungen, ${summary.failed} gescheitert${summary.cancelled ? ', abgebrochen' : ''}`);
      for (const line of summary.errors) log(`Import: ${line}`);
      return summary;
    } finally {
      importRunning = false;
    }
  },

  async cancelImport() {
    importCancelled = true;
  },

  version: async () => app.getVersion(),

  checkUpdate: async () => checkUpdate(app.getVersion()),

  async installUpdate(info: UpdateInfo) {
    await downloadAndRun(info, path.join(app.getPath('temp'), 'FreeLook-Update'));
    log(`Update auf ${info.version} gestartet`);
    // Der Installer ersetzt die Programmdateien; dafür muss FreeLook beendet sein.
    setTimeout(() => app.quit(), 500);
  },

  async openUpdatePage(info: UpdateInfo) {
    // Nur Seiten dieses Projekts, gleich was die Oberfläche übergibt.
    if (info.page.startsWith(`https://github.com/${REPOSITORY}/releases/`)) await shell.openExternal(info.page);
  },

  /** Zeigt die Protokolldatei im Dateimanager, damit sie sich für eine Fehlermeldung mitschicken lässt. */
  async openLog() {
    const target = file('freelook.log');
    if (!fs.existsSync(target)) log('Protokoll angelegt');
    shell.showItemInFolder(target);
  },

  async storeGet(key: string) {
    return readJson<Record<string, unknown>>('daten.json', {})[key] ?? null;
  },

  async storeSet(key: string, value: unknown) {
    writeJson('daten.json', { ...readJson<Record<string, unknown>>('daten.json', {}), [key]: value });
  },
};

function openExternal(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  else if (/^mailto:/i.test(url)) win?.webContents.send('freelook:mailto', url);
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'FreeLook',
    backgroundColor: '#f5f5f5',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f6cbd', symbolColor: '#ffffff', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Nachrichten können Verweise enthalten. Keiner davon darf das Fenster
  // selbst oder den Rahmen des Lesebereichs auf eine fremde Seite führen.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !event.url.startsWith('about:')) {
      event.preventDefault();
      openExternal(event.url);
    }
  });

  // Rechtsklick in einem Eingabefeld: Vorschläge der Rechtschreibprüfung und die üblichen Befehle.
  // Die eigenen Kontextmenüs der Oberfläche (Nachrichten, Ordner) sind davon nicht berührt.
  win.webContents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        items.push({ label: suggestion, click: () => win?.webContents.replaceMisspelling(suggestion) });
      }
      if (!params.dictionarySuggestions.length) items.push({ label: t('Keine Vorschläge'), enabled: false });
      items.push({ label: t('Zum Wörterbuch hinzufügen'), click: () => win?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: 'separator' });
    }
    if (params.isEditable) {
      items.push(
        { label: t('Ausschneiden'), role: 'cut', enabled: params.editFlags.canCut },
        { label: t('Kopieren'), role: 'copy', enabled: params.editFlags.canCopy },
        { label: t('Einfügen'), role: 'paste', enabled: params.editFlags.canPaste },
        { label: t('Alles markieren'), role: 'selectAll' },
      );
    } else if (params.selectionText.trim()) {
      items.push({ label: t('Kopieren'), role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win || undefined });
  });
  try {
    // Geprüft wird in beiden Sprachen der Oberfläche; fehlt eine auf dem System, bleibt die andere.
    win.webContents.session.setSpellCheckerLanguages(['de-DE', 'en-US']);
  } catch {
    /* Die Rechtschreibprüfung ist Beiwerk. */
  }

  // F12 öffnet die Entwicklerwerkzeuge, auch im installierten Programm: In der Testphase hilft das bei der Fehlersuche.
  win.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools();
  });

  const devUrl = process.env.FREELOOK_DEV_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.handle('freelook:call', async (event, method: string, args: unknown[]) => {
  if (event.sender !== win?.webContents) throw new Error(t('Unbekannter Absender.'));
  if (!Object.prototype.hasOwnProperty.call(api, method)) throw new Error(`Unbekannter Aufruf: ${method}`);
  try {
    return await api[method](...(Array.isArray(args) ? args : []));
  } catch (err) {
    log(`${method}: ${(err as Error)?.message || err}`);
    throw err;
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  // Ohne diese Kennung zeigt Windows keine Benachrichtigungen an.
  app.setAppUserModelId('org.freelook.app');
  void app.whenReady().then(() => {
    log(`FreeLook ${app.getVersion()} gestartet (${process.platform}, Electron ${process.versions.electron})`);
    Menu.setApplicationMenu(null);
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
