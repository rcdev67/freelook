# FreeLook

**Deutsch** · [English](README.en.md)

Ein freier Mail-Client mit dem Aufbau und der Bedienung des klassischen
Outlook: Menüband, Ordnerbereich, Nachrichtenliste, Lesebereich, dazu Kalender,
Personen und Aufgaben. Gedacht als Alternative für alle, die einen eigenen
Mailserver betreiben – in erster Linie [Stalwart](https://stalw.art) – und
dafür einen Client suchen, der sich wie Outlook anfühlt.

FreeLook ist ein europäisches Projekt aus Deutschland. Es ist offen für
Beiträge, Anregungen und Hilfe von überall – entwickelt, entschieden und
verantwortet wird es in Europa.

FreeLook wird mit Hilfe von KI entwickelt. Sie schreibt einen großen Teil des
Quelltexts; Richtung, Entscheidungen und Verantwortung liegen bei Menschen.

FreeLook ist ein eigenständiges Projekt und steht in keiner Verbindung zu
Microsoft. Outlook ist eine Marke der Microsoft Corporation.

## Stand (Version 0.1.0)

**Vorhanden:**

- E-Mail über JMAP: Ordnerbaum, Nachrichtenliste mit Datumsgruppen, Lesebereich
  (rechts, unten oder aus), Verfassen, Antworten, Allen antworten,
  Weiterleiten, Entwürfe, Anlagen (anfügen und speichern), Löschen,
  Archivieren, Junk, Verschieben (auch per Ziehen auf einen Ordner),
  Gelesen/Ungelesen, Kennzeichnen, Suche, Ordner anlegen, umbenennen, löschen
  und leeren, mehrere Konten.
- Bedienung wie im klassischen Outlook: Menüband mit Reitern, Kontextmenüs,
  Mehrfachauswahl mit Strg und Umschalt, die gewohnten Tastenkombinationen
  (Hilfe → Tastenkombinationen).
- Kalender (Tag, Arbeitswoche, Woche, Monat), Personen und Aufgaben – bisher
  **nur lokal auf diesem Rechner** gespeichert.
- Bilder aus dem Internet werden in Nachrichten erst nach Freigabe geladen.
- Oberfläche auf Deutsch und Englisch, umschaltbar unter Datei → Optionen.
  Beim ersten Start gilt die Sprache des Systems.

**Noch nicht geprüft:** Die JMAP-Anbindung ist nach RFC 8620/8621 geschrieben,
lief aber noch gegen keinen echten Server. Geprüft sind die Oberfläche (mit
Beispieldaten), der Start der App und die Verbindung zwischen Oberfläche und
Hauptprozess. Der erste Test gegen Stalwart steht aus.

**Fehlt noch** (in dieser Reihenfolge geplant):

1. Test und Fehlerbehebung gegen Stalwart, Push statt Abfrage im Minutentakt
2. Kalender und Kontakte mit dem Server abgleichen (JMAP, sonst CalDAV/CardDAV)
3. IMAP/SMTP als zweite Anbindung für andere Server
4. Unterhaltungsansicht, Kategorien, Regeln, Signaturen, Abwesenheitsnotiz
5. Besprechungsanfragen, Offline-Speicher, eigenes Fenster je Nachricht
6. Installer für Windows, Pakete für Linux und macOS
7. Weitere Sprachen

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
Konto; „Mit Beispieldaten ansehen“ zeigt die Oberfläche ohne Server.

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
| `electron/jmap.ts` | JMAP-Anbindung |
| `electron/preload.ts` | Die einzige Brücke zwischen Oberfläche und Hauptprozess |
| `src/backend/types.ts` | Die Schnittstelle `Backend`, die die Oberfläche kennt |
| `src/backend/demo.ts` | Beispieldaten im Arbeitsspeicher |
| `src/components/` | Menüband, Ordnerbereich, Nachrichtenliste, Lesebereich, Verfassen, Kalender, Personen, Aufgaben |
| `src/App.tsx` | Zustand, Aktionen, Tastatur, Zusammenbau |
| `src/style.css` | Das gesamte Aussehen |
| `src/i18n/` | Sprachen: `en.ts` ist die englische Tabelle, `index.ts` wählt die Sprache |
| `tools/check-i18n.mjs` | Prüft, ob jeder Text eine englische Fassung hat |

Die Oberfläche spricht ausschließlich mit der Schnittstelle `Backend`. Eine
weitere Anbindung (IMAP/SMTP) wird im Hauptprozess neben `jmap.ts` gestellt und
erfüllt dieselben Aufrufe; die Oberfläche bleibt davon unberührt.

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
- **JMAP zuerst**, weil es das Hauptprotokoll von Stalwart ist. IMAP/SMTP
  folgt.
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
- **Ein europäisches Projekt aus Deutschland.** Deutsch ist die
  Ausgangssprache von Oberfläche, Kommentaren und Dokumentation; Englisch ist
  die Übersetzung. Bezeichner und Dateinamen sind englisch, damit jeder
  mitarbeiten kann.

## Lizenz

FreeLook steht unter der GNU General Public License, Version 3
(Entscheidung vom 30.11.2026). Der Wortlaut liegt in [`LICENSE`](LICENSE).
