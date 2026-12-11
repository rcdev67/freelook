# FreeLook

**Deutsch** · [English](README.en.md)

Ein freier Mail-Client mit dem Aufbau und der Bedienung des klassischen
Outlook: Menüband, Ordnerbereich, Nachrichtenliste, Lesebereich, dazu Kalender,
Personen und Aufgaben. Gedacht als Alternative für alle, die einen Client
suchen, der sich wie Outlook anfühlt: offen für alle Mailserver, die IMAP und
SMTP oder JMAP sprechen, und einfach einzurichten – in der Regel genügen
Adresse und Kennwort.

FreeLook ist ein Open-Source-Projekt unter der GNU General Public License,
Version 3. Beiträge, Anregungen und Hilfe sind willkommen.

> **Mit KI entwickelt.** Der Quelltext von FreeLook stammt zum großen Teil von
> einer KI. Menschen geben die Richtung vor, entscheiden und verantworten das
> Projekt; eine unabhängige Sicherheitsprüfung gab es aber bisher nicht. Was
> geprüft ist und was nicht, steht unten unter „Stand“. Bitte bewerten Sie
> FreeLook auch unter diesem Gesichtspunkt, bevor Sie es einsetzen – gerade
> weil ein Mail-Programm Zugang zu Ihrer gesamten Post hat.

FreeLook ist ein eigenständiges Projekt und steht in keiner Verbindung zu
Microsoft. Outlook ist eine Marke der Microsoft Corporation.

## Stand (Version 0.8.0)

**Vorhanden:**

- **Anmelden mit Adresse und Kennwort.** FreeLook ermittelt die Server selbst:
  beim Anbieter (JMAP, Autoconfig), im öffentlichen Verzeichnis von
  Thunderbird, über das DNS und zuletzt über die üblichen Namen. Übertragen
  wird dabei nur der Teil hinter dem @. Zu Anbietern mit Besonderheiten
  (App-Passwort, IMAP erst einschalten) zeigt der Dialog einen Hinweis; was
  sich nicht finden lässt, trägt man von Hand ein.
- **E-Mail über JMAP oder über IMAP/SMTP:** Ordnerbaum, Nachrichtenliste mit
  Datumsgruppen, Lesebereich (rechts, unten oder aus), Verfassen, Antworten,
  Allen antworten, Weiterleiten, Entwürfe, Löschen, Archivieren, Junk,
  Verschieben (auch per Ziehen auf einen Ordner), Gelesen/Ungelesen,
  Kennzeichnen, Suche, Ordner anlegen, umbenennen, löschen und leeren, mehrere
  Konten.
- **Ordnen und finden:** Sortieren nach Datum, Absender, Betreff oder Größe;
  Unterhaltungsansicht (Ansicht → Als Unterhaltungen); Farbkategorien, die auf
  dem Server liegen und mit denen von Thunderbird übereinstimmen; Suche im
  Ordner oder in allen Ordnern, mit Filtern wie `von:`, `an:`, `betreff:`,
  `ist:ungelesen`.
- **Neue Post sofort:** Über IMAP meldet der Server Änderungen von sich aus
  (IDLE); die Abfrage im Minutentakt bleibt als Rückfall.
- **Lesen:** Doppelklick öffnet eine Nachricht groß, Strg+P zeigt die
  Seitenansicht (von dort drucken oder als PDF speichern), PDF-Anlagen zeigt
  ein eigenes Fenster.
- **Schreiben:** mehrere Entwürfe gleichzeitig (ablegen und wieder holen),
  Schriftart, Größe, Farbe, Verweise, Bilder und Tabellen im Text,
  Lesebestätigung anfordern, Rechtschreibvorschläge per Rechtsklick.
- **Später senden:** Eine Nachricht für einen Zeitpunkt vormerken; sie liegt
  bis dahin in den Entwürfen und geht hinaus, sobald FreeLook dann läuft.
- **Regeln:** Neue Post im Posteingang nach Absender, Empfänger oder Betreff
  verschieben, kategorisieren, kennzeichnen, als gelesen markieren oder
  löschen. Die Regeln laufen im Programm, nicht auf dem Server.
- **Alte Mails importieren:** Was im Postfach auf dem Mailserver liegt, zeigt
  FreeLook von selbst an. Post, die nur noch im bisherigen Mail-Programm
  gespeichert ist, lässt sich aus dessen Exportdatei in das Konto laden:
  Outlook-Datendatei (.pst), mbox (Thunderbird, Apple Mail, Google Takeout)
  oder einzelne .eml-Dateien. Wählbar beim Anlegen eines Kontos und später
  unter Datei oder Ordner → „Alte Mails importieren“. Ordner, Datum und
  Gelesen-Status bleiben erhalten; ein wiederholter Lauf überspringt, was
  schon importiert ist.
- **Konten mitnehmen:** Datei → Informationen → „Konten exportieren“ schreibt
  alle Konten mit Kennwörtern, Signaturen, Regeln, Einstellungen und den
  lokalen Daten (Kontakte, Termine, Aufgaben) in eine Datei. Sie ist mit einem
  Kennwort verschlüsselt, das beim Export vergeben wird (AES-256-GCM, Schlüssel
  über scrypt). Auf einem anderen Rechner legt „Konten importieren“ daraus
  alles wieder an – auch gleich im Begrüßungsdialog. Gibt es dort schon
  Konten, kommen nur die fehlenden dazu.
- **Ohne Verbindung lesen:** Ordner, Listen und die Inhalte der Nachrichten,
  die FreeLook einmal geladen hat, bleiben in einem Zwischenspeicher auf dem
  Rechner und sind ohne Verbindung weiter lesbar; die Inhalte der gelisteten
  Nachrichten (bis 3 MB) holt FreeLook dafür im Hintergrund. Die Statusleiste
  zeigt „Offline“. Ein Ordner, der noch nie geöffnet war, bleibt ohne
  Verbindung leer; schreiben, verschieben und löschen geht erst wieder mit
  Verbindung.
- **Anhänge:** anfügen (auch per Ziehen oder aus der Zwischenablage), einzeln
  oder alle auf einmal speichern, Vorschau für Bilder, Textdateien und PDF,
  Erinnerung vor dem Senden, wenn der Text einen Anhang erwähnt und keiner
  dabei ist, Obergrenze für die Größe.
- **Optionen** (im Menüband unter Start und unter Datei): Sprache, helles oder dunkles Design, Zeilenabstand,
  Vorschauzeile, Bilder aus dem Internet, Signatur je Konto, Anhänge.
- Bedienung wie im klassischen Outlook: Menüband mit Reitern, Kontextmenüs,
  Mehrfachauswahl mit Strg und Umschalt, die gewohnten Tastenkombinationen
  (Hilfe → Tastenkombinationen).
- **Updates:** FreeLook sieht beim Start und danach täglich nach, ob es auf
  GitHub eine neuere Fassung gibt, und bietet sie an. Unter Windows lädt es
  den Installer auf Wunsch selbst und richtet ihn ein; installiert wird nie
  ohne Bestätigung. Abschalten lässt sich die Suche unter Datei → Allgemein.
- **Für den Alltag:** Installer für Windows, Benachrichtigung bei neuer Post,
  und ein Protokoll der Fehlermeldungen (Hilfe → Protokoll anzeigen), das
  weder Kennwörter noch Nachrichten enthält.
- **Kalender und Kontakte mit dem Server abgleichen** (CalDAV, CardDAV):
  Datei → Informationen → „Kalender und Kontakte verbinden“ verbindet ein
  Konto mit dem Server, der seine Termine und Adressen führt – viele
  Mailanbieter bieten das an, ebenso Nextcloud und eigene Mailserver. Meist
  genügt der Name des Servers; den genauen Ort findet FreeLook selbst. Danach
  stehen die Kalender und Adressbücher des Servers neben den lokalen. Neue
  Termine und Kontakte lassen sich dort anlegen, ändern und löschen; was ein
  anderes Gerät ändert, kommt beim Start, alle fünf Minuten und mit
  Senden/Empfangen (F9) herein. Was FreeLook an einem Eintrag nicht kennt
  (Erinnerungen, weitere Adressen, Foto), bleibt beim Ändern erhalten, und
  eine Änderung von anderswo wird nie unbemerkt überschrieben. Serientermine
  werden angezeigt und lassen sich als Ganzes löschen, aber noch nicht
  anlegen oder ändern. Das Kennwort geht nur über https.
  Schritt für Schritt für Nextcloud: [docs/nextcloud.md](docs/nextcloud.md).
- **Besprechungen:** Stehen in einem Termin Teilnehmer, verschickt FreeLook
  beim Speichern die Einladung, bei einer Änderung die neue Fassung und beim
  Löschen die Absage – als Mail mit Kalenderteil, wie Outlook, Thunderbird
  und andere sie verstehen. Kommt eine Besprechungsanfrage an, zeigt der
  Lesebereich sie mit „Zusagen“, „Mit Vorbehalt“ und „Ablehnen“; die Antwort
  geht an den Einladenden, der Termin in den Kalender. Antworten der
  Teilnehmer lassen sich mit einem Klick im eigenen Termin vermerken. Das
  geht auch ohne Kalender auf einem Server.
- **Kalender abonnieren:** Im Kalender nimmt „Kalender abonnieren“ die
  Adresse eines Kalenders im iCal-Format entgegen – so lässt sich ein
  Google-Kalender über seine „Privatadresse im iCal-Format“ anzeigen, ebenso
  Ferien-, Vereins- oder Schulkalender. Die Termine erscheinen in einer
  eigenen Farbe neben den anderen und lassen sich nur lesen. Geholt wird beim
  Start, mit Senden/Empfangen (F9) und sonst höchstens alle 15 Minuten; ist
  der Herausgeber nicht erreichbar, bleibt der letzte Stand stehen. Die
  Adresse wird nur über https abgerufen.
- Kalender (Tag, Arbeitswoche, Woche, Monat) und Personen gibt es auch ohne
  Server, dann **nur lokal auf diesem Rechner**; Aufgaben sind bisher immer
  lokal.
- Oberfläche auf Deutsch und Englisch, umschaltbar unter Datei → Allgemein.
  Beim ersten Start gilt die Sprache des Systems.

**Was geprüft ist und was nicht:**

- Die **IMAP/SMTP-Anbindung** läuft mit `npm run test:imap` gegen einen
  IMAP- und einen SMTP-Server im eigenen Prozess (Hoodiecrow, smtp-server) und
  besteht dort alle Schritte, auch im gepackten Programm. Gegen das Postfach
  eines echten Anbieters lief sie noch nicht.
- Die **automatische Erkennung** ist an Gmail, GMX, Posteo, mailbox.org,
  T-Online, Outlook.com und Stalwart ausprobiert und findet dort die richtigen
  Server.
- Die **JMAP-Anbindung** ist nach RFC 8620/8621 geschrieben, lief aber noch
  gegen keinen echten Server.
- Bei **Outlook.com und Microsoft 365** ist die Anmeldung mit Kennwort
  abgeschaltet; diese Konten gehen erst mit OAuth.
- **Kalender, Kontakte und Besprechungen** laufen mit `npm run test:dav`
  gegen einen Server im eigenen Prozess und sind zusätzlich von Hand gegen
  Radicale 3.9 ausprobiert, samt Einladung, Antwort und Absage im laufenden
  Programm. Gegen den Server eines echten Anbieters liefen sie noch nicht;
  die vorgeschlagenen Adressen für mailbox.org, Posteo, GMX, WEB.DE, iCloud
  und Fastmail sind deren Anleitungen entnommen und nicht ausprobiert.
  Google-Kalender lassen sich nur abonnieren, also lesen; zum Ändern verlangt
  Google OAuth. Das Abonnieren ist gegen einen Testserver geprüft, gegen
  Google selbst noch nicht.

**Fehlt noch** (in dieser Reihenfolge geplant):

1. Test gegen echte Postfächer (IMAP-Anbieter, JMAP-Server)
2. Serientermine anlegen und ändern, Erinnerungen an Termine, Aufgaben mit
   dem Server abgleichen
3. Umzugshilfe für Termine und Kontakte (aus Outlook-Datendatei, ICS, vCard),
   auch um lokale Einträge auf den Server zu bringen
4. Verschlüsselung und Signatur (OpenPGP, S/MIME)
5. Vollständiger Offline-Speicher: alle Ordner ohne Verbindung, dazu
   schreiben, verschieben und löschen, das beim nächsten Verbinden nachgeholt
   wird (lesen geht schon, siehe oben)
6. Regeln und Abwesenheitsnotiz auf dem Server (Sieve), Vorschau für
   Office-Dateien, Nachrichten in eigenen Fenstern
7. Anmeldung über OAuth für IMAP, als Brücke während eines Umzugs (kein Muss)
8. Eine Plugin-Schnittstelle, über die sich Funktionen anderer Programme und
   zusätzliche Funktionen einfach einbinden lassen
9. Paket für macOS, echte Linux-Pakete (AppImage, .deb), signierter Installer
10. Weitere Sprachen

**Nicht vorgesehen:** eine Anbindung an Microsoft Exchange. Warum, steht unter
„Entscheidungen“.

## Installieren

Unter Windows: `FreeLook_Setup_<Version>.exe` ausführen. Der Installer richtet
FreeLook für den angemeldeten Benutzer ein und braucht keine
Administratorrechte. Er ist nicht signiert; Windows zeigt deshalb beim Start
eine Warnung („Der Computer wurde durch Windows geschützt“), die sich über
„Weitere Informationen“ → „Trotzdem ausführen“ bestätigen lässt.

Konten und Einstellungen liegen unter `%APPDATA%\FreeLook` und bleiben bei
einem Update erhalten. Dort liegt auch das Protokoll `freelook.log`.

Unter Linux (x86-64): das Archiv `FreeLook-<Version>-linux-x64.tar.gz`
entpacken und `./freelook` starten. Einrichten, Rechte für die Sandbox und der
Schlüsselbund stehen in der beiliegenden `LIESMICH.txt`. **Das Linux-Paket ist
noch auf keinem Linux-Rechner ausprobiert worden.**

Die Pakete baut man selbst mit:

```
npm install
npm run package            (für das System, auf dem gebaut wird)
npm run package -- linux   (Archiv für Linux, geht auch unter Windows)
```

Das Ergebnis liegt unter `release/`: der Programmordner und daraus der
Installer für Windows (wenn Inno Setup 6 installiert ist) bzw. das Archiv für
Linux. Für macOS gibt es noch kein Paket; es muss auf einem Mac gebaut und von
Apple beglaubigt werden.

## Eine neue Fassung veröffentlichen

Die Update-Suche liest das neueste Release des Projekts auf GitHub. Eine
Fassung gilt also erst als veröffentlicht, wenn es dieses Release gibt:

1. Version in `package.json` erhöhen, committen, pushen.
2. `npm run package` und `npm run package -- linux`.
3. Release anlegen, die Marke heißt `v<Version>`:

```
gh release create v0.4.0 release/FreeLook_Setup_0.4.0.exe release/FreeLook-0.4.0-linux-x64.tar.gz --title "FreeLook 0.4.0" --notes "Was neu ist"
```

Die Dateien müssen genau so heißen, wie `npm run package` sie erzeugt; daran
erkennt das Programm den Installer. Vorabfassungen (`--prerelease`) und
Entwürfe bietet es nicht an. Der Text des Releases erscheint unter
„Was ist neu?“.

## Bauen und starten

Voraussetzung ist Node.js 24.

Unter Windows genügt ein Doppelklick auf `FreeLook.cmd`. Die Datei installiert
beim ersten Mal die Abhängigkeiten, baut die App und öffnet sie.

Von Hand:

```
npm install
npm start
```

In der PowerShell heißt der Befehl `npm.cmd start`. Ein blankes `npm` ist dort
das Skript `npm.ps1`, und das sperrt Windows mit der Meldung „Die Ausführung
von Skripts ist auf diesem System deaktiviert“.

`npm start` baut die App und öffnet sie. Beim ersten Start fragt sie nach einem
Konto. Beispieldaten gibt es im Programm nicht.

Für die Arbeit an der Oberfläche genügt der Browser:

```
npm run dev
```

Unter `http://localhost:5183` läuft dann die Oberfläche mit Beispieldaten.
Ein echtes Konto lässt sich nur in der App einrichten.

Fehlt nach `npm install` die Datei `node_modules/electron/dist/electron.exe`,
hat npm das Installationsskript von Electron nicht ausgeführt. Dann einmal
`node node_modules/electron/install.js` aufrufen.

## Aufbau

| Ort | Inhalt |
|---|---|
| `electron/main.ts` | Hauptprozess: Fenster, Konten, Kennwortablage, alle Aufrufe der Oberfläche |
| `electron/client.ts` | Was jede Anbindung können muss (`MailClient`) |
| `electron/jmap.ts` | JMAP-Anbindung |
| `electron/imap.ts` | Anbindung über IMAP und SMTP |
| `electron/files.ts` | Liest Exportdateien anderer Mail-Programme: Outlook (.pst), mbox, .eml |
| `electron/import.ts` | Lädt die Ordner einer Exportdatei in ein Konto |
| `electron/cache.ts` | Zwischenspeicher auf der Platte, damit Geladenes ohne Verbindung lesbar bleibt |
| `electron/dav.ts` | Kalender und Kontakte auf dem Server: Anmeldung, Suche nach dem Ort, lesen, schreiben (CalDAV, CardDAV) |
| `electron/ical.ts` | Termine, Besprechungsanfragen und Visitenkarten lesen und schreiben (iCalendar, vCard) |
| `electron/subscribe.ts` | Abonnierte Kalender: die Kalenderdatei hinter einer Adresse holen und auswerten |
| `electron/transfer.ts` | Export und Import der Konten: Verschlüsselung der Datei, Zusammenführen beim Import |
| `electron/discover.ts` | Ermittelt die Server aus der E-Mail-Adresse |
| `electron/preload.ts` | Die einzige Brücke zwischen Oberfläche und Hauptprozess |
| `src/backend/types.ts` | Die Schnittstelle `Backend`, die die Oberfläche kennt |
| `src/backend/demo.ts` | Beispieldaten im Arbeitsspeicher |
| `src/components/` | Menüband, Ordnerbereich, Nachrichtenliste, Lesebereich, Verfassen, Kalender, Personen, Aufgaben |
| `src/App.tsx` | Zustand, Aktionen, Tastatur, Zusammenbau |
| `src/search.ts` | Zerlegt die Suche in Text und Filter; Vergleich für sortierte Listen |
| `src/categories.ts` | Die Farbkategorien und ihre Schlüsselwörter auf dem Server |
| `src/rules.ts` | Regeln für eingehende Post: wann eine zutrifft und was dann geschieht |
| `src/threads.ts` | Fasst Nachrichten zu Unterhaltungen zusammen |
| `src/settings.ts` | Einstellungen des Nutzers und ihre Vorgaben |
| `src/style.css` | Das gesamte Aussehen, hell und dunkel |
| `src/i18n/` | Sprachen: `en.ts` ist die englische Tabelle, `index.ts` wählt die Sprache |
| `tools/check-i18n.mjs` | Prüft, ob jeder Text eine englische Fassung hat |
| `tools/package.mjs` | Baut Programmordner, Installer und Linux-Archiv (`npm run package`) |
| `installer/freelook.iss` | Vorlage des Installers (Inno Setup 6) |
| `installer/linux/` | Starter-Eintrag und Hinweise für das Linux-Archiv |
| `tools/make-icon.py` | Erzeugt das Programmsymbol in `build/` |
| `electron/update.ts` | Sucht nach einer neueren Fassung und richtet sie ein |
| `tools/test-update.ts` | Prüft die Auswertung der Update-Suche (`npm run test:update`) |
| `tools/test-dav.ts` | Prüft Kalender, Kontakte und Besprechungen gegen einen Testserver (`npm run test:dav`) |
| `tools/test-transfer.ts` | Prüft Export/Import der Konten und den Zwischenspeicher (`npm run test:transfer`) |
| `tools/test-imap.ts` | Prüft die IMAP/SMTP-Anbindung gegen Testserver (`npm run test:imap`) |

Die Oberfläche spricht ausschließlich mit der Schnittstelle `Backend`. Im
Hauptprozess erfüllen JMAP und IMAP/SMTP dieselbe Schnittstelle `MailClient`;
die Oberfläche weiß nicht, welche Anbindung hinter einem Konto steht.

## Sprachen

Deutsch ist die Ausgangssprache, Englisch die Übersetzung. Im Quelltext steht
jeder Text der Oberfläche deutsch in `t('…')`; der deutsche Text ist zugleich
der Schlüssel, unter dem `src/i18n/en.ts` die englische Fassung führt.
Platzhalter stehen in geschweiften Klammern: `t('Elemente: {count}', { count })`.

`npm run check:i18n` sucht alle diese Aufrufe und bricht ab, wenn einem die
englische Fassung fehlt oder die Platzhalter nicht übereinstimmen. Die Prüfung
läuft bei jedem `npm run build` mit.

Die englischen Begriffe folgen dem englischen Outlook (Inbox, Sent Items,
Reply All), damit Umsteiger sie wiedererkennen. Datum, Uhrzeit, Monats- und
Tagesnamen kommen vom System und brauchen keine Tabelle.

Eine weitere Sprache braucht eine eigene Tabelle neben `en.ts`, einen Eintrag
in `LANGUAGES` (`src/i18n/translate.ts`) und die Auswahl in `translate()`.

## Mitarbeit

Beiträge sind willkommen, gleich woher. Damit das Projekt einheitlich bleibt:

- Kommentare, Dokumentation und Commit-Nachrichten sind deutsch, in ganzen
  Sätzen und **mit Umlauten** (ä, ö, ü, ß – nie ae, oe, ue, ss). Eine
  Commit-Nachricht sagt, warum etwas geändert wurde.
- Bezeichner und Dateinamen sind englisch und ohne Umlaute.
- Jeder Text, den ein Nutzer sieht, steht in `t('…')` und hat eine englische
  Fassung in `src/i18n/en.ts`.
- Beiträge, die mit KI entstanden sind, sind willkommen. Wer sie einreicht,
  hat sie gelesen, geprüft und steht für sie ein.
- Diese README gibt es deutsch und englisch (`README.en.md`). Wer die eine
  ändert, zieht die andere nach.
- Quelltext ist UTF-8 ohne BOM mit Unix-Zeilenenden; nur `*.cmd` hat
  Windows-Zeilenenden und bleibt ohne Umlaute, weil `cmd.exe` sie anders
  kodiert.

## Entscheidungen

Getroffen am 30.11.2026.

- **Electron mit TypeScript und React.** Läuft auf Windows, Linux und macOS.
  HTML-Nachrichten stellt die Browser-Technik von sich aus dar, und JMAP ist
  HTTP mit JSON. Der Preis ist ein höherer Speicherbedarf als bei einer
  nativen App.
- **Vorbild ist das klassische Outlook** (Desktop, volles Menüband), nicht das
  neue Outlook.
- **Kein Exchange, auch künftig nicht** (Entscheidung vom 01.12.2026).
  FreeLook spricht die eigenen Protokolle von Microsoft Exchange nicht und
  wird sie nicht sprechen. Wer zu FreeLook greift, will von Microsoft weg und
  hat danach einen gewöhnlichen Mailserver; eine Exchange-Anbindung käme nur
  denen zugute, die bleiben. Sie wäre zudem ein drittes großes Protokoll, das
  Microsoft nach eigenem Zeitplan ändert und an eine Registrierung bei sich
  bindet. Stattdessen: Kalender und Kontakte über CalDAV und CardDAV, eine
  Umzugshilfe für Post, Termine und Kontakte, und höchstens die Anmeldung
  über OAuth für IMAP als Brücke während eines Umzugs.
- **Import nur aus Exportdateien** (Entscheidung vom 01.12.2026). Alte Post
  kommt aus einer Datei des bisherigen Mail-Programms in das Konto, nicht aus
  einem anderen Postfach: Was auf dem Server liegt, ist ohnehin da, und
  niemand lädt die Post eines Kontos in ein anderes. Für Outlook-Datendateien
  wird pst-extractor benutzt. Outlook speichert keine fertigen Nachrichten,
  sondern ihre Bestandteile; FreeLook setzt daraus Absender, Empfänger,
  Betreff, Datum, Text, HTML und Anlagen wieder zusammen. Kalender, Kontakte
  und Aufgaben in derselben Datei werden dabei ausgelassen.
- **Offen für alle Mailserver** (Entscheidung vom 01.12.2026). FreeLook ist
  auf keinen Server und keinen Anbieter zugeschnitten. IMAP und SMTP sind der
  gemeinsame Nenner fast aller Postfächer; JMAP kommt dazu, wo ein Server es
  anbietet, und hat dann Vorrang, weil es mehr kann. Für IMAP und SMTP werden
  imapflow, nodemailer und mailparser benutzt statt eigenen Codes.
- **Kalender und Kontakte über CalDAV und CardDAV** (Entscheidung vom
  11.12.2026). Das sind die offenen Wege, die fast jeder Anbieter und jeder
  eigene Server spricht. Gelesen und geschrieben wird mit ical.js und
  fast-xml-parser. Einladungen verschickt FreeLook selbst per Mail und bittet
  den Server, es nicht auch zu tun; sonst bekäme jeder Teilnehmer zwei. Die
  Anmeldung geht nur über https und folgt keiner Umleitung zu einem fremden
  Server. Einträge werden nur mit ihrer Fassungsnummer geschrieben, damit eine
  Änderung von einem anderen Gerät nicht verloren geht.
- **Einfach einzurichten.** Adresse und Kennwort sollen genügen; alles
  Weitere ermittelt das Programm oder erklärt es im Dialog.
- **Anhänge werden nie von FreeLook geöffnet**, nur gezeigt (Bilder, Text)
  oder gespeichert. Eine Datei aus einer Mail auszuführen ist der häufigste
  Weg, sich etwas einzufangen.
- **Nachgebildet werden Aufbau und Bedienung, nicht Microsofts Eigentum.**
  Name, Logo und Symbole sind eigene. Die Symbole in `src/icons.tsx` sind
  selbst gezeichnet; dort keine Symbole aus Outlook oder aus Microsofts
  Symbolsätzen einfügen.
- **Netzwerk und Kennwort bleiben im Hauptprozess.** Die Oberfläche läuft
  abgeschottet (`contextIsolation`, `sandbox`) und sieht das Kennwort nie. Es
  wird mit dem Schlüsselspeicher des Betriebssystems verschlüsselt
  (`safeStorage`); wo es den nicht gibt, gilt es nur bis zum Beenden.
- **Fremdes HTML läuft nie im Dokument der App.** Der Lesebereich ist ein
  Rahmen ohne Skripte mit eigener Inhaltsrichtlinie. Wo ein Zitat doch in die
  App gelangt (Antworten), wird es vorher mit DOMPurify bereinigt.
- **Erweiterbar über Plugins** (Ziel, entschieden am 01.12.2026, noch nicht
  gebaut). FreeLook soll eine Schnittstelle bekommen, über die sich Funktionen
  externer Programme und zusätzliche Funktionen einbinden lassen, ohne den
  Kern zu ändern. Wer am Kern arbeitet, hält ihn dafür offen: Aktionen,
  Menüband, Datenzugriff und Einstellungen bleiben an je einer Stelle
  gebündelt, an der später ein Plugin ansetzen kann.
- **Ein Open-Source-Projekt.** Deutsch ist die Ausgangssprache von
  Oberfläche, Kommentaren und Dokumentation; Englisch ist die Übersetzung.
  Bezeichner und Dateinamen sind englisch, damit jeder mitarbeiten kann.

## Lizenz

FreeLook steht unter der GNU General Public License, Version 3
(Entscheidung vom 30.11.2026). Der Wortlaut liegt in [`LICENSE`](LICENSE).
