import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Die Inhaltsrichtlinie gilt nur fuer den gebauten Stand. Im Entwicklungsserver
// braucht Vite eingebettete Skripte und eine WebSocket-Verbindung.
// Bilder aus dem Netz sind hier erlaubt, weil der Lesebereich sie in seinem
// eigenen, strengeren Rahmen erst nach Freigabe durch den Nutzer zulaesst.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  "frame-src 'self' about: data: blob:",
  "connect-src 'self'",
].join('; ');

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [
    react(),
    {
      name: 'freelook-csp',
      transformIndexHtml(html: string) {
        return command === 'build'
          ? html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${csp}">`)
          : html;
      },
    },
  ],
  server: { port: 5183, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
}));
