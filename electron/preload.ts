import { contextBridge, ipcRenderer } from 'electron';

// Die einzige Verbindung zwischen Oberflaeche und Hauptprozess.
contextBridge.exposeInMainWorld('freelook', {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke('freelook:call', method, args),
  onMailto: (handler: (url: string) => void) => {
    ipcRenderer.on('freelook:mailto', (_event, url: string) => handler(url));
  },
  platform: process.platform,
});
