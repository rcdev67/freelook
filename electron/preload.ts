import { contextBridge, ipcRenderer } from 'electron';

// Die einzige Verbindung zwischen Oberfläche und Hauptprozess.
contextBridge.exposeInMainWorld('freelook', {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke('freelook:call', method, args),
  onMailto: (handler: (url: string) => void) => {
    ipcRenderer.on('freelook:mailto', (_event, url: string) => handler(url));
  },
  onChanged: (handler: (accountId: string) => void) => {
    ipcRenderer.on('freelook:changed', (_event, accountId: string) => handler(accountId));
  },
  onImport: (handler: (progress: unknown) => void) => {
    ipcRenderer.on('freelook:import', (_event, progress) => handler(progress));
  },
  onOffline: (handler: (accountIds: string[]) => void) => {
    ipcRenderer.on('freelook:offline', (_event, accountIds: string[]) => handler(accountIds));
  },
  platform: process.platform,
});
