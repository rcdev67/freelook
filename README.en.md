# FreeLook

[Deutsch](README.md) · **English**

A free mail client with the layout and handling of classic Outlook: ribbon,
folder pane, message list, reading pane, plus calendar, people and tasks. It
is meant as an alternative for everyone who wants a client that feels like
Outlook: open to every mail server that speaks IMAP and SMTP or JMAP, and easy
to set up – an address and a password are usually enough.

FreeLook is an open source project under the GNU General Public License,
version 3. Contributions, ideas and help are welcome.

> **Developed with AI.** Most of FreeLook’s source code was written by an AI.
> People set the direction, make the decisions and answer for the project, but
> there has been no independent security review so far. What has been verified
> and what has not is listed below under “Status”. Please take this into
> account when you assess FreeLook before using it – all the more because a
> mail program has access to all of your mail.

FreeLook is an independent project and is not affiliated with Microsoft.
Outlook is a trademark of Microsoft Corporation.

## Status (version 0.8.1)

**Available:**

- **Sign in with address and password.** FreeLook works out the servers by
  itself: from the provider (JMAP, autoconfig), from Thunderbird’s public
  directory, from DNS and finally from the usual names. Only the part after
  the @ is transmitted. For providers with special requirements (app password,
  IMAP has to be switched on) the dialog shows a hint; whatever cannot be
  found is entered by hand.
- **Mail over JMAP or over IMAP/SMTP:** folder tree, message list with date
  groups, reading pane (right, bottom or off), compose, reply, reply all,
  forward, drafts, delete, archive, junk, move (also by dragging onto a
  folder), read/unread, flag, search, create, rename, delete and empty
  folders, several accounts.
- **Arrange and find:** sort by date, sender, subject or size; conversation
  view (View → Show as Conversations); colour categories that are stored on
  the server and match Thunderbird’s; search in the folder or in all folders,
  with filters such as `from:`, `to:`, `subject:`, `is:unread`.
- **New mail at once:** over IMAP the server reports changes by itself (IDLE);
  polling every minute remains as a fallback.
- **Reading:** a double-click opens a message large, Ctrl+P shows the print
  preview (print from there or save as PDF), PDF attachments are shown in a
  window of their own.
- **Writing:** several drafts at once (put aside and bring back), font, size,
  colour, links, pictures and tables in the text, request a read receipt,
  spelling suggestions with a right-click.
- **Send later:** schedule a message for a point in time; until then it stays
  in the drafts folder and goes out as soon as FreeLook is running then.
- **Rules:** move, categorize, flag, mark as read or delete new mail in the
  inbox by sender, recipient or subject. The rules run in the program, not on
  the server.
- **Import old mail:** FreeLook shows what is in the mailbox on the mail
  server by itself. Mail that only exists in your previous mail program can be
  loaded into the account from that program’s export file: Outlook data file
  (.pst), mbox (Thunderbird, Apple Mail, Google Takeout) or single .eml files.
  Available when you set up an account and later under File or Folder →
  “Import Old Mail”. Folders, date and read status are kept; a repeated run
  skips what has already been imported.
- **Taking accounts along:** File → Info → “Export accounts” writes all
  accounts with passwords, signatures, rules, settings and the local data
  (contacts, appointments, tasks) to a file. It is encrypted with a password
  set at export (AES-256-GCM, key derived with scrypt). On another computer
  “Import accounts” sets everything up again from it – also right from the
  welcome dialog. If accounts already exist there, only the missing ones are
  added.
- **Reading without a connection:** folders, lists and the content of
  messages FreeLook has loaded once stay in a cache on the computer and remain
  readable without a connection; FreeLook fetches the content of the listed
  messages (up to 3 MB) in the background for this. The status bar shows
  “Offline”. A folder that has never been opened stays empty without a
  connection; writing, moving and deleting need a connection again.
- **Attachments:** attach (also by dragging or from the clipboard), save one
  by one or all at once, preview for pictures, text files and PDF, a reminder
  before sending when the text mentions an attachment and none is attached, a
  size limit.
- **Options** (in the ribbon under Home and under File): language, light or dark theme, spacing, preview line,
  pictures from the internet, signature per account, attachments.
- Handling as in classic Outlook: ribbon with tabs, context menus, multiple
  selection with Ctrl and Shift, the familiar keyboard shortcuts
  (Help → Keyboard Shortcuts).
- **Updates:** on start and once a day after that, FreeLook checks whether
  there is a newer version on GitHub and offers it. On Windows it downloads
  and runs the installer itself if you ask it to; nothing is ever installed
  without confirmation. The check can be switched off under File → General.
- **For everyday use:** installer for Windows, a notification for new mail,
  and a log of error messages (Help → Show Log) that contains neither
  passwords nor messages.
- **Syncing calendar and contacts with the server** (CalDAV, CardDAV):
  File → Info → “Connect calendar and contacts” connects an account to the
  server that keeps its appointments and addresses – many mail providers
  offer this, as do Nextcloud and self-hosted mail servers. Usually the name
  of the server is enough; FreeLook finds the exact place itself. After that
  the calendars and address books of the server appear next to the local
  ones. New appointments and contacts can be created, changed and deleted
  there; what another device changes arrives on start, every five minutes
  and with Send/Receive (F9). What FreeLook does not know about an entry
  (reminders, further addresses, photo) is kept when changing it, and a
  change made elsewhere is never overwritten unnoticed. Recurring
  appointments are shown and can be deleted as a whole, but cannot be created
  or changed yet. The password only travels over https.
  Step by step for Nextcloud: [docs/nextcloud.en.md](docs/nextcloud.en.md).
- **Meetings:** if an appointment has attendees, FreeLook sends the
  invitation when saving, the new version on a change and the cancellation
  on deleting – as a mail with a calendar part, as Outlook, Thunderbird and
  others understand it. When a meeting request arrives, the reading pane
  shows it with “Accept”, “Tentative” and “Decline”; the answer goes to the
  organizer, the appointment into the calendar. Replies of attendees can be
  recorded in your own appointment with one click. This also works without a
  calendar on a server.
- **Subscribing to calendars:** in the calendar, “Subscribe to Calendar” takes
  the address of a calendar in iCal format – this is how a Google calendar can
  be shown through its “secret address in iCal format”, as can holiday, club
  or school calendars. The appointments appear in a colour of their own next
  to the others and are read-only. They are fetched on start, with
  Send/Receive (F9) and otherwise every 15 minutes at most; if the publisher
  cannot be reached, the last state stays. The address is only fetched over
  https.
- Calendar (day, work week, week, month) and people also exist without a
  server, then **only locally on this computer**; tasks are always local so
  far.
- Interface in German and English, switchable under File → General. On first
  start the language of the system applies.

**What has been verified and what has not:**

- The **IMAP/SMTP connection** runs with `npm run test:imap` against an IMAP
  and an SMTP server in the same process (Hoodiecrow, smtp-server) and passes
  every step there, in the packaged program too. It has not yet run against the
  mailbox of a real provider.
- **Automatic discovery** has been tried with Gmail, GMX, Posteo, mailbox.org,
  T-Online, Outlook.com and Stalwart and finds the right servers there.
- The **JMAP connection** is written to RFC 8620/8621 but has not yet run
  against a real server.
- **Outlook.com and Microsoft 365** have switched off sign-in with a password;
  these accounts will only work with OAuth.
- **Calendar, contacts and meetings** run with `npm run test:dav` against a
  server in the same process and have additionally been tried by hand against
  Radicale 3.9, including invitation, reply and cancellation in the running
  program. They have not yet run against the server of a real provider; the
  suggested addresses for mailbox.org, Posteo, GMX, WEB.DE, iCloud and
  Fastmail are taken from their instructions and not tried. Google calendars
  can only be subscribed to, that is read; for changing them Google requires
  OAuth. Subscribing has been tested against a test server, not yet against
  Google itself.

**Still missing** (planned in this order):

1. Testing against real mailboxes (IMAP providers, JMAP servers)
2. Creating and changing recurring appointments, reminders for appointments,
   syncing tasks with the server
3. Migration help for appointments and contacts (from Outlook data file, ICS,
   vCard), also to bring local entries onto the server
4. Encryption and signing (OpenPGP, S/MIME)
5. Full offline storage: all folders without a connection, plus writing,
   moving and deleting that is caught up on the next connection (reading
   already works, see above)
6. Rules and out-of-office reply on the server (Sieve), preview for Office
   files, messages in windows of their own
7. Sign-in over OAuth for IMAP, as a bridge during a migration (not a must)
8. A plugin interface that makes it easy to integrate functions of other
   programs and additional functions
9. A package for macOS, real Linux packages (AppImage, .deb), a signed
   installer
10. Further languages

**Not planned:** a connection to Microsoft Exchange. The reasons are under
“Decisions”.

## Install

On Windows: run `FreeLook_Setup_<version>.exe`. The installer sets FreeLook up
for the signed-in user and needs no administrator rights. It is not signed, so
Windows shows a warning on start (“Windows protected your PC”), which can be
confirmed with “More info” → “Run anyway”.

Accounts and settings are stored under `%APPDATA%\FreeLook` and are kept when
you update. The log `freelook.log` is there too.

On Linux (x86-64): unpack the archive `FreeLook-<version>-linux-x64.tar.gz`
and start `./freelook`. Setting it up, the permissions for the sandbox and the
keyring are described in the enclosed `LIESMICH.txt` (German and English).
**The Linux package has not yet been tried on any Linux machine.**

To build the packages yourself:

```
npm install
npm run package            (for the system you build on)
npm run package -- linux   (archive for Linux, also works on Windows)
```

The result is under `release/`: the program folder and from it the installer
for Windows (if Inno Setup 6 is installed) or the archive for Linux. There is
no package for macOS yet; it has to be built on a Mac and notarised by Apple.

## Publishing a new version

The update check reads the project’s latest release on GitHub. A version only
counts as published once that release exists:

1. Raise the version in `package.json`, commit, push.
2. `npm run package` and `npm run package -- linux`.
3. Create the release; the tag is `v<version>`:

```
gh release create v0.4.0 release/FreeLook_Setup_0.4.0.exe release/FreeLook-0.4.0-linux-x64.tar.gz --title "FreeLook 0.4.0" --notes "What is new"
```

The files must be named exactly as `npm run package` produces them; that is
how the program recognises the installer. It does not offer pre-releases
(`--prerelease`) or drafts. The text of the release appears under
“What’s New?”.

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
account. The program contains no sample data.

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
| `electron/client.ts` | What every connection must be able to do (`MailClient`) |
| `electron/jmap.ts` | JMAP connection |
| `electron/imap.ts` | Connection over IMAP and SMTP |
| `electron/files.ts` | Reads export files of other mail programs: Outlook (.pst), mbox, .eml |
| `electron/import.ts` | Loads the folders of an export file into an account |
| `electron/cache.ts` | Cache on disk so that what was loaded stays readable without a connection |
| `electron/dav.ts` | Calendar and contacts on the server: sign-in, finding the place, reading, writing (CalDAV, CardDAV) |
| `electron/ical.ts` | Reading and writing appointments, meeting requests and contact cards (iCalendar, vCard) |
| `electron/subscribe.ts` | Subscribed calendars: fetching and evaluating the calendar file behind an address |
| `electron/transfer.ts` | Export and import of accounts: encryption of the file, merging on import |
| `electron/discover.ts` | Works out the servers from the email address |
| `electron/preload.ts` | The only bridge between interface and main process |
| `src/backend/types.ts` | The `Backend` interface the user interface knows |
| `src/backend/demo.ts` | Sample data in memory |
| `src/components/` | Ribbon, folder pane, message list, reading pane, compose, calendar, people, tasks |
| `src/App.tsx` | State, actions, keyboard, assembly |
| `src/search.ts` | Splits a search into text and filters; comparison for sorted lists |
| `src/categories.ts` | The colour categories and their keywords on the server |
| `src/rules.ts` | Rules for incoming mail: when one matches and what happens then |
| `src/threads.ts` | Groups messages into conversations |
| `src/settings.ts` | The user’s settings and their defaults |
| `src/style.css` | The entire look, light and dark |
| `src/i18n/` | Languages: `en.ts` is the English table, `index.ts` picks the language |
| `tools/check-i18n.mjs` | Checks that every text has an English version |
| `tools/package.mjs` | Builds the program folder, the installer and the Linux archive (`npm run package`) |
| `installer/freelook.iss` | Template of the installer (Inno Setup 6) |
| `installer/linux/` | Launcher entry and notes for the Linux archive |
| `tools/make-icon.py` | Generates the program icon in `build/` |
| `electron/update.ts` | Checks for a newer version and installs it |
| `tools/test-update.ts` | Tests how the update check is evaluated (`npm run test:update`) |
| `tools/test-dav.ts` | Tests calendar, contacts and meetings against a test server (`npm run test:dav`) |
| `tools/test-transfer.ts` | Tests export/import of accounts and the cache (`npm run test:transfer`) |
| `tools/test-imap.ts` | Tests the IMAP/SMTP connection against test servers (`npm run test:imap`) |

The interface talks only to the `Backend` interface. In the main process JMAP
and IMAP/SMTP fulfil the same `MailClient` interface; the user interface does
not know which connection is behind an account.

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
- **No Exchange, not in the future either** (decision of 1 December 2026).
  FreeLook does not speak Microsoft Exchange’s own protocols and will not.
  Whoever turns to FreeLook wants to move away from Microsoft and then has an
  ordinary mail server; an Exchange connection would only benefit those who
  stay. It would also be a third large protocol that Microsoft changes on its
  own schedule and ties to a registration with them. Instead: calendar and
  contacts over CalDAV and CardDAV, migration help for mail, appointments and
  contacts, and at most sign-in over OAuth for IMAP as a bridge during a
  migration.
- **Import only from export files** (decision of 1 December 2026). Old mail
  comes into the account from a file of the previous mail program, not from
  another mailbox: what is on the server is there anyway, and nobody loads
  the mail of one account into another. For Outlook data files pst-extractor
  is used. Outlook does not store finished messages but their components;
  FreeLook reassembles sender, recipients, subject, date, text, HTML and
  attachments from them. Calendar, contacts and tasks in the same file are
  left out.
- **Open to every mail server** (decision of 1 December 2026). FreeLook is
  not tailored to any server or provider. IMAP and SMTP are the common ground
  of almost all mailboxes; JMAP is added where a server offers it and then
  takes precedence because it can do more. For IMAP and SMTP it uses imapflow,
  nodemailer and mailparser instead of code of our own.
- **Calendar and contacts over CalDAV and CardDAV** (decision of
  11 December 2026). These are the open ways that almost every provider and
  every self-hosted server speaks. Reading and writing is done with ical.js
  and fast-xml-parser. FreeLook sends invitations itself by mail and asks the
  server not to do so as well; otherwise every attendee would get two. Sign-in
  only travels over https and follows no redirect to a foreign server. Entries
  are only written together with their version number, so that a change from
  another device is not lost.
- **Easy to set up.** An address and a password should be enough; everything
  else the program works out or explains in the dialog.
- **FreeLook never opens attachments**, it only shows them (pictures, text)
  or saves them. Running a file from an email is the most common way to catch
  something.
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
- **Extensible through plugins** (goal, decided on 1 December 2026, not yet
  built). FreeLook is to get an interface through which functions of external
  programs and additional functions can be integrated without changing the
  core. Whoever works on the core keeps it open for that: actions, ribbon,
  data access and settings each stay bundled in one place where a plugin can
  later hook in.
- **An open source project.** German is the source language of interface,
  comments and documentation; English is the translation. Identifiers and file
  names are in English so that everyone can contribute.

## License

FreeLook is licensed under the GNU General Public License, version 3
(decision of 30 November 2026). The text is in [`LICENSE`](LICENSE).
