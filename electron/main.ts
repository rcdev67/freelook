import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setLang, t } from './i18n';
import { JmapClient, normalizeUrl } from './jmap';
import type { AccountInfo, Attachment, Draft, ListOptions, NewAccount } from '../src/backend/types';

interface StoredAccount extends AccountInfo {
  /** Kennwort, mit dem Schlüsselspeicher des Betriebssystems verschlüsselt (Base64). */
  secret: string | null;
}

let win: BrowserWindow | null = null;
const clients = new Map<string, JmapClient>();
/** Kennwörter, die sich auf diesem System nicht verschlüsselt ablegen lassen, gelten nur bis zum Beenden. */
const sessionPasswords = new Map<string, string>();

const file = (name: string) => path.join(app.getPath('userData'), name);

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

const loadAccounts = () => readJson<StoredAccount[]>('konten.json', []);
const publicInfo = ({ secret: _secret, ...info }: StoredAccount): AccountInfo => info;

function passwordOf(account: StoredAccount): string {
  const fromSession = sessionPasswords.get(account.id);
  if (fromSession) return fromSession;
  if (account.secret && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(account.secret, 'base64'));
  }
  throw new Error(t('Für das Konto {email} ist kein Kennwort gespeichert. Bitte das Konto neu hinzufügen.', { email: account.email }));
}

function client(accountId: string): JmapClient {
  const existing = clients.get(accountId);
  if (existing) return existing;
  const account = loadAccounts().find((a) => a.id === accountId);
  if (!account) throw new Error(t('Dieses Konto gibt es nicht mehr.'));
  const created = new JmapClient(account.serverUrl, account.username, passwordOf(account), account.email, account.name);
  clients.set(accountId, created);
  return created;
}

// Alles, was die Oberfläche aufrufen darf. Die Namen entsprechen der
// Schnittstelle Backend in src/backend/types.ts.
const api: Record<string, (...args: any[]) => Promise<unknown>> = {
  async setLanguage(lang: 'de' | 'en') {
    setLang(lang);
  },

  async accounts() {
    return loadAccounts().map(publicInfo);
  },

  async addAccount(input: NewAccount) {
    const serverUrl = normalizeUrl(input.serverUrl);
    const probe = new JmapClient(serverUrl, input.username, input.password, input.email, input.name);
    await probe.connect();
    const id = randomUUID();
    const canEncrypt = safeStorage.isEncryptionAvailable();
    const account: StoredAccount = {
      id,
      name: input.name,
      email: input.email,
      serverUrl,
      username: input.username,
      secret: canEncrypt ? safeStorage.encryptString(input.password).toString('base64') : null,
    };
    if (!canEncrypt) sessionPasswords.set(id, input.password);
    writeJson('konten.json', [...loadAccounts(), account]);
    clients.set(id, probe);
    return publicInfo(account);
  },

  async removeAccount(accountId: string) {
    writeJson('konten.json', loadAccounts().filter((a) => a.id !== accountId));
    clients.delete(accountId);
    sessionPasswords.delete(accountId);
  },

  folders: async (accountId: string) => client(accountId).folders(),
  messages: async (accountId: string, folderId: string, options: ListOptions) => client(accountId).messages(folderId, options),
  message: async (accountId: string, id: string) => client(accountId).message(id),
  setFlags: async (accountId: string, ids: string[], flags: { seen?: boolean; flagged?: boolean }) => client(accountId).setFlags(ids, flags),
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

  uploadAttachment: async (accountId: string, name: string, type: string, data: ArrayBuffer) => client(accountId).upload(name, type, data),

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

  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools();
    });
  }

  const devUrl = process.env.FREELOOK_DEV_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.handle('freelook:call', async (event, method: string, args: unknown[]) => {
  if (event.sender !== win?.webContents) throw new Error(t('Unbekannter Absender.'));
  if (!Object.prototype.hasOwnProperty.call(api, method)) throw new Error(`Unbekannter Aufruf: ${method}`);
  return api[method](...(Array.isArray(args) ? args : []));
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
  void app.whenReady().then(() => {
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
