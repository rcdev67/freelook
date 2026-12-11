import { DEMO_ACCOUNT, demoBackend } from './demo';
import type { Backend, ImportProgress } from './types';

interface Bridge {
  call(method: string, ...args: unknown[]): Promise<unknown>;
  onMailto(handler: (url: string) => void): void;
  /** Der Server hat für dieses Konto eine Änderung gemeldet. */
  onChanged(handler: (accountId: string) => void): void;
  /** Fortschritt eines laufenden Imports. */
  onImport(handler: (progress: ImportProgress) => void): void;
  /** Die Konten, deren Mailserver gerade nicht erreichbar ist. */
  onOffline?(handler: (accountIds: string[]) => void): void;
  platform: string;
}

declare global {
  interface Window {
    freelook?: Bridge;
  }
}

/** Läuft die Oberfläche in der App (true) oder als Vorschau im Browser (false)? */
export const inApp = typeof window !== 'undefined' && !!window.freelook;

// Electron stellt der Fehlermeldung des Hauptprozesses einen eigenen Vorspann voran.
const cleanError = (err: unknown): Error =>
  new Error(String((err as Error)?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));

const ipc = new Proxy({} as Backend, {
  get: (_target, method: string) => (...args: unknown[]) =>
    window.freelook!.call(method, ...args).catch((err) => { throw cleanError(err); }),
});

let demoEnabled = !inApp;

/** Blendet das Beispielkonto in der App ein, solange kein echtes Konto besteht. */
export function enableDemo(on: boolean): void {
  demoEnabled = on;
}

const forAccount = (accountId: string): Backend => (accountId === DEMO_ACCOUNT.id || !inApp ? demoBackend : ipc);

// Verteilt jeden Aufruf anhand des Kontos auf die App oder die Beispieldaten.
export const backend: Backend = new Proxy({} as Backend, {
  get(_target, method: keyof Backend) {
    if (method === 'accounts') {
      return async () => {
        const real = inApp ? await ipc.accounts() : [];
        return demoEnabled ? [...real, DEMO_ACCOUNT] : real;
      };
    }
    if (method === 'addAccount' || method === 'discover' || method === 'openLog' || method === 'startImport' || method === 'openImportFiles' || method === 'closeImportSource' || method === 'cancelImport' || method === 'printHtml' || method === 'version' || method === 'checkUpdate' || method === 'installUpdate' || method === 'openUpdatePage' || method === 'setLanguage' || method === 'davAccounts' || method === 'subscribeCalendar' || method === 'unsubscribeCalendar' || method === 'syncSubscriptions' || method === 'exportAccounts' || method === 'openAccountsFile' || method === 'importAccounts' || method === 'storeGet' || method === 'storeSet') {
      return (...args: unknown[]) => ((inApp ? ipc : demoBackend)[method] as (...a: unknown[]) => unknown)(...args);
    }
    return (accountId: string, ...rest: unknown[]) =>
      (forAccount(accountId)[method] as (...a: unknown[]) => unknown)(accountId, ...rest);
  },
});
