# FreeLook

[Deutsch](README.md) · **English**

A free mail client with the layout and handling of classic Outlook: ribbon,
folder pane, message list, reading pane, plus calendar, people and tasks. It
is meant as an alternative for everyone who runs their own mail server – first
of all [Stalwart](https://stalw.art) – and wants a client that feels like
Outlook.

FreeLook is a European project from Germany. It is open to contributions,
ideas and help from everywhere – it is developed, decided and answered for in
Europe.

FreeLook is developed with the help of AI. It writes a large part of the
source code; direction, decisions and responsibility lie with people.

FreeLook is an independent project and is not affiliated with Microsoft.
Outlook is a trademark of Microsoft Corporation.

## Status (version 0.1.0)

**Available:**

- Mail over JMAP: folder tree, message list with date groups, reading pane
  (right, bottom or off), compose, reply, reply all, forward, drafts,
  attachments (attach and save), delete, archive, junk, move (also by dragging
  onto a folder), read/unread, flag, search, create, rename, delete and empty
  folders, several accounts.
- Handling as in classic Outlook: ribbon with tabs, context menus, multiple
  selection with Ctrl and Shift, the familiar keyboard shortcuts
  (Help → Keyboard Shortcuts).
- Calendar (day, work week, week, month), people and tasks – so far stored
  **only locally on this computer**.
- Pictures from the internet are loaded in a message only after you allow it.
- Interface in German and English, switchable under File → Options. On first
  start the language of the system applies.

**Not yet verified:** the JMAP connection is written to RFC 8620/8621 but has
not yet run against a real server. What has been checked is the interface
(with sample data), the start of the app and the link between interface and
main process. The first test against Stalwart is still to come.

**Still missing** (planned in this order):

1. Testing and fixing against Stalwart, push instead of polling every minute
2. Syncing calendar and contacts with the server (JMAP, otherwise
   CalDAV/CardDAV)
3. IMAP/SMTP as a second connection for other servers
4. Conversation view, categories, rules, signatures, out-of-office reply
5. Meeting requests, offline storage, a separate window per message
6. Installer for Windows, packages for Linux and macOS
7. Further languages

## Build and run

Node.js 24 is required.

On Windows a double-click on `FreeLook.cmd` is enough. On first use the file
installs the dependencies, builds the app and opens it.

By hand:

```
npm install
npm start
```

In PowerShell the command is `npm.cmd start`. A bare `npm` is the script
`npm.ps1` there, and Windows blocks it with the message “running scripts is
disabled on this system”.

`npm start` builds the app and opens it. On first start it asks for an
account; “Explore with sample data” shows the interface without a server.

For work on the interface the browser is enough:

```
npm run dev
```

The interface then runs with sample data at `http://localhost:5183`. A real
account can only be set up in the app.

If `node_modules/electron/dist/electron.exe` is missing after `npm install`,
npm did not run Electron’s install script. In that case run
`node node_modules/electron/install.js` once.

## Structure

| Place | Content |
|---|---|
| `electron/main.ts` | Main process: window, accounts, password storage, every call from the interface |
| `electron/jmap.ts` | JMAP connection |
| `electron/preload.ts` | The only bridge between interface and main process |
| `src/backend/types.ts` | The `Backend` interface the user interface knows |
| `src/backend/demo.ts` | Sample data in memory |
| `src/components/` | Ribbon, folder pane, message list, reading pane, compose, calendar, people, tasks |
| `src/App.tsx` | State, actions, keyboard, assembly |
| `src/style.css` | The entire look |
| `src/i18n/` | Languages: `en.ts` is the English table, `index.ts` picks the language |
| `tools/check-i18n.mjs` | Checks that every text has an English version |

The interface talks only to the `Backend` interface. A further connection
(IMAP/SMTP) is placed in the main process next to `jmap.ts` and answers the
same calls; the interface stays untouched.

## Languages

German is the source language, English the translation. In the source every
text of the interface is written in German inside `t('…')`; the German text is
also the key under which `src/i18n/en.ts` holds the English version.
Placeholders are written in braces: `t('Elemente: {count}', { count })`.

`npm run check:i18n` finds all these calls and fails if one has no English
version or if the placeholders do not match. The check runs with every
`npm run build`.

The English terms follow English Outlook (Inbox, Sent Items, Reply All) so
that people switching over recognise them. Date, time, month and weekday names
come from the system and need no table.

A further language needs its own table next to `en.ts`, an entry in
`LANGUAGES` (`src/i18n/translate.ts`) and the selection in `translate()`.

## Contributing

Contributions are welcome, wherever they come from. To keep the project
consistent:

- Comments, documentation and commit messages are in German, in full
  sentences and **with umlauts** (ä, ö, ü, ß – never ae, oe, ue, ss). A commit
  message says why something was changed.
- Identifiers and file names are in English and without umlauts.
- Every text a user sees is wrapped in `t('…')` and has an English version in
  `src/i18n/en.ts`.
- Contributions made with AI are welcome. Whoever submits them has read and
  checked them and stands behind them.
- This README exists in German (`README.md`) and English. Whoever changes one
  updates the other.
- Source files are UTF-8 without BOM with Unix line endings; only `*.cmd` has
  Windows line endings and stays free of umlauts, because `cmd.exe` encodes
  them differently.

If you do not write German, open an issue or a pull request in English
anyway – help is welcome, and the wording can be sorted out together.

## Decisions

Made on 30 November 2026.

- **Electron with TypeScript and React.** Runs on Windows, Linux and macOS.
  Browser technology displays HTML messages by itself, and JMAP is HTTP with
  JSON. The price is higher memory use than a native app.
- **The model is classic Outlook** (desktop, full ribbon), not the new
  Outlook.
- **JMAP first**, because it is Stalwart’s main protocol. IMAP/SMTP follows.
- **What is recreated is layout and handling, not Microsoft’s property.**
  Name, logo and icons are our own. The icons in `src/icons.tsx` are drawn by
  hand; do not add icons from Outlook or from Microsoft’s icon sets there.
- **Network and password stay in the main process.** The interface runs
  isolated (`contextIsolation`, `sandbox`) and never sees the password. It is
  encrypted with the key store of the operating system (`safeStorage`); where
  there is none, it is kept only until the app closes.
- **Foreign HTML never runs in the app’s own document.** The reading pane is a
  frame without scripts and with its own content security policy. Where a
  quotation does enter the app (replying), it is cleaned with DOMPurify first.
- **A European project from Germany.** German is the source language of
  interface, comments and documentation; English is the translation.
  Identifiers and file names are in English so that everyone can contribute.

## License

FreeLook is licensed under the GNU General Public License, version 3
(decision of 30 November 2026). The text is in [`LICENSE`](LICENSE).
