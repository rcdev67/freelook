# Kalender und Kontakte mit Nextcloud

**Deutsch** · [English](nextcloud.en.md)

Diese Anleitung zeigt, wie FreeLook Termine und Kontakte mit einer Nextcloud
abgleicht. Danach sehen FreeLook, die Weboberfläche der Nextcloud und jedes
Telefon, das mit ihr verbunden ist, denselben Stand.

Die Namen der Menüpunkte stammen aus einer deutschen Nextcloud; je nach
Fassung heißen einzelne Punkte etwas anders.

> **Stand:** Die Anbindung ist gegen einen Testserver und gegen Radicale
> geprüft. Mit einer Nextcloud (bei einem Anbieter gemietet) hat das
> Verbinden nach dieser Anleitung geklappt; weitere Erfahrungen werden hier
> nachgetragen.

## Was Sie brauchen

- FreeLook ab Version 0.8.0 mit einem eingerichteten Mailkonto
- den Zugang zu Ihrer Nextcloud: Adresse, Benutzername, Kennwort

## 1. Nextcloud vorbereiten

**Apps einschalten.** Kalender und Kontakte sind in Nextcloud zwei Apps. Oben
in der Leiste stehen sie als „Kalender“ und „Kontakte“. Fehlen sie, schaltet
sie der Verwalter der Nextcloud unter *Apps* ein („Calendar“ und „Contacts“).

**Kalender anlegen.** FreeLook zeigt die Kalender, die es in der Nextcloud
gibt, legt aber selbst keine an. In der App *Kalender* steht links
„+ Neuer Kalender“. Einen Kalender namens „Persönlich“ bringt Nextcloud meist
schon mit; wer Beruf und Privates trennen will, legt hier weitere an. Die
Farbe, die Sie dort wählen, übernimmt FreeLook.

**Adressbuch prüfen.** In der App *Kontakte* gibt es von Haus aus das
Adressbuch „Kontakte“. Weitere lassen sich unten links unter
*Kontakte-Einstellungen* anlegen.

## 2. Die drei Angaben für FreeLook

**Serveradresse.** Die Adresse Ihrer Nextcloud, gefolgt von
`/remote.php/dav`, also zum Beispiel:

```
https://cloud.example.org/remote.php/dav
```

Nextcloud nennt sie selbst: App *Kalender* → unten links
*Kalender-Einstellungen* → „Primäre CalDAV-Adresse kopieren“. Dieselbe
Adresse gilt für die Kontakte.

**Benutzername.** Der Name, mit dem Sie sich an der Nextcloud anmelden – nicht
unbedingt Ihre Mail-Adresse. Wer unsicher ist: In den
*Kalender-Einstellungen* steht er in der „CalDAV-Adresse für iOS/macOS“ ganz
am Ende, hinter `/principals/users/`.

**Kennwort.** Am besten ein eigenes App-Passwort, dann bleibt Ihr
Nextcloud-Kennwort aus FreeLook heraus und lässt sich der Zugang einzeln
wieder entziehen. Mit eingeschalteter Anmeldung in zwei Schritten geht es nur
so:

1. Oben rechts auf das eigene Bild → *Persönliche Einstellungen* →
   *Sicherheit*.
2. Ganz nach unten scrollen: Oben stehen „Passwort“ und
   „Zwei-Faktor-Authentifizierung“, erst darunter „Geräte & Sitzungen“ mit
   der Liste der angemeldeten Geräte. Unter dieser Liste im Feld „App-Name“
   einen Namen eintragen, etwa „FreeLook“, und „Neues App-Passwort
   erstellen“ wählen.
3. Das angezeigte Passwort kopieren. Nextcloud zeigt es nur dieses eine Mal.

Die Seite lässt sich auch direkt aufrufen: die Adresse der Nextcloud,
gefolgt von `/settings/user/security`.

Wer die Nextcloud selbst verwaltet, sieht links zwei Punkte namens
*Sicherheit*: einen oben unter „Persönlich“ und einen unten unter
„Verwaltung“. Gemeint ist der obere. Der untere zeigt stattdessen
„OAuth 2.0-Clients“ mit „Client hinzufügen“; das ist etwas anderes und wird
für FreeLook nicht gebraucht.

Ohne Anmeldung in zwei Schritten geht auch das gewöhnliche Kennwort der
Nextcloud.

## 3. In FreeLook verbinden

1. *Datei* → *Informationen* → am Konto auf „Kalender und Kontakte verbinden“.
2. **Serveradresse:** die Adresse aus Schritt 2.
3. **Benutzername:** der Benutzername der Nextcloud. FreeLook schlägt den des
   Mailkontos vor; bitte überschreiben.
4. Den Haken bei „Dasselbe Kennwort wie für die Mail“ entfernen und das
   App-Passwort eintragen.
5. „Verbinden“.

FreeLook prüft die Anmeldung, sucht die Kalender und Adressbücher und lädt
sie. Die Schaltfläche am Konto heißt danach „Kalender und Kontakte:
verbunden“. Im Kalender und unter Personen stehen die Kalender und
Adressbücher der Nextcloud jetzt links neben den lokalen.

Ein Mailkonto hat genau eine solche Verbindung. Das Feld „Eigene Adresse für
Kontakte“ bleibt bei Nextcloud leer.

## 4. Ausprobieren

- In FreeLook einen Termin anlegen und im Feld „Kalender“ einen Kalender der
  Nextcloud wählen. Er muss gleich darauf in der Weboberfläche stehen.
- In der Weboberfläche einen Termin ändern, in FreeLook F9 drücken
  (Senden/Empfangen): Die Änderung erscheint. Von selbst gleicht FreeLook
  beim Start und alle fünf Minuten ab.
- Dasselbe mit einem Kontakt und dem Feld „Adressbuch“.

FreeLook merkt sich, wohin der letzte neue Termin und der letzte neue Kontakt
gespeichert wurden, und schlägt das beim nächsten Mal vor.

## 5. Vorhandene Termine und Kontakte übernehmen

Was bisher nur lokal in FreeLook oder in einem anderen Programm liegt, bringt
FreeLook noch nicht selbst auf den Server. Die Nextcloud liest aber die
üblichen Austauschdateien:

- **Kontakte:** App *Kontakte* → *Kontakte-Einstellungen* → „Kontakte
  importieren“, eine `.vcf`-Datei wählen.
- **Termine:** App *Kalender* → *Kalender-Einstellungen* → „Kalender
  importieren“, eine `.ics`-Datei wählen.

Aus dem klassischen Outlook kommt ein Kalender über *Datei* → *Kalender
speichern* als `.ics` heraus (unter „Weitere Optionen“ den ganzen Zeitraum
und alle Details wählen). Kontakte gibt Outlook gesammelt nur als CSV aus,
das die Nextcloud nicht liest; als `.vcf` gehen sie über *Kontakt
weiterleiten* → *Als Visitenkarte*. Thunderbird exportiert Adressbücher
direkt als vCard.

Nach dem Import erscheint alles beim nächsten Abgleich in FreeLook.

## Wenn das Postfach erst noch umzieht

Die Verbindung zur Nextcloud hängt in FreeLook an einem Mailkonto, die
Termine und Kontakte selbst liegen aber in der Nextcloud. Wer gerade von
einem anderen System zu einem IMAP-Postfach wechselt, kann das neue Konto
deshalb schon vor dem Umschalten in FreeLook anlegen und die Nextcloud daran
verbinden. Termine und Kontakte gehen sofort; Besprechungsanfragen kommen
erst an, wenn die Post im neuen Postfach landet.

## Besprechungen

Einladungen, Änderungen und Absagen verschickt FreeLook selbst als Mail über
das Mailkonto und bittet die Nextcloud, es nicht ebenfalls zu tun. Kommen
bei den Teilnehmern trotzdem zwei Einladungen an, stammt die zweite von der
Nextcloud; bitte als Fehler melden.

## Wenn es nicht klappt

| Meldung | Ursache und Abhilfe |
| --- | --- |
| „… hat die Anmeldung abgelehnt“ | Benutzername oder Kennwort stimmen nicht. Mit Anmeldung in zwei Schritten braucht es ein App-Passwort. |
| „Unter … wurden keine Kalender gefunden“ | Die Adresse stimmt nicht – endet sie auf `/remote.php/dav`? – oder die App *Kalender* ist nicht eingeschaltet. |
| „… ist nicht erreichbar“ | Die Nextcloud ist von diesem Rechner aus nicht zu erreichen; Adresse im Browser prüfen. |
| „Die Verbindung zu … wäre unverschlüsselt“ | Die Adresse beginnt mit `http://`. FreeLook überträgt Kennwörter nur über `https://`. |
| „Der Eintrag wurde inzwischen an anderer Stelle geändert“ | Ein anderes Gerät war schneller. F9 drücken und die Änderung wiederholen. |

Weitere Hinweise stehen im Protokoll: *Hilfe* → *Protokoll anzeigen*. Es
enthält weder Kennwörter noch Inhalte.

## Grenzen

- Serientermine werden angezeigt und lassen sich als Ganzes löschen, aber
  noch nicht in FreeLook anlegen oder ändern. Das geht so lange in der
  Weboberfläche.
- Kalender und Adressbücher, die andere mit Ihnen nur zum Lesen geteilt
  haben, zeigt FreeLook an, ohne dass sich darin etwas ändern lässt.
- Aufgaben der Nextcloud gleicht FreeLook noch nicht ab.
