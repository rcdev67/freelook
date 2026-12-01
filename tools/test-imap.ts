// Prüft die IMAP/SMTP-Anbindung gegen echte Server im eigenen Prozess:
// Hoodiecrow (ein IMAP-Server zum Testen von Clients) und smtp-server.
// Beide stammen nicht aus diesem Projekt; die Prüfung teilt also nicht die
// Annahmen der Anbindung, die sie prüft.
//
// Aufruf: npm run test:imap

import assert from 'node:assert/strict';
import { ImapFlow } from 'imapflow';
import { SMTPServer } from 'smtp-server';
import { ImapClient } from '../electron/imap';
import { runImport } from '../electron/import';
import type { Draft, Folder } from '../src/backend/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const hoodiecrow = require('hoodiecrow-imap');

const IMAP_PORT = 11430;
const SMTP_PORT = 11025;

const plain = [
  'From: Miriam Voss <m.voss@werkhaus.example>',
  'To: Test <test@example.org>',
  'Subject: =?UTF-8?Q?Gr=C3=BC=C3=9Fe_aus_der_Werkstatt?=',
  'Message-ID: <eins@werkhaus.example>',
  'Importance: High',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=ISO-8859-1',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Sch=F6ne Gr=FC=DFe, die Bohlen sind f=E4llig.',
  '',
].join('\r\n');

const htmlOnly = [
  'From: Lena Brandt <lena@brandt-design.example>',
  'To: Test <test@example.org>',
  'Subject: Entwurf',
  'Message-ID: <zwei@brandt-design.example>',
  'MIME-Version: 1.0',
  'Content-Type: text/html; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('<html><head><style>p{color:red}</style></head><body><p>Drei <b>Entwürfe</b> für das Türschild.</p></body></html>', 'utf8').toString('base64'),
  '',
].join('\r\n');

const withFile = [
  'From: Sabine Roth <sabine.roth@roth-steuer.example>',
  'To: Test <test@example.org>',
  'Cc: Kopie <kopie@example.org>',
  'Subject: Unterlagen',
  'Message-ID: <drei@roth-steuer.example>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="grenze"',
  '',
  '--grenze',
  'Content-Type: text/plain; charset=UTF-8',
  '',
  'Die Übersicht hängt an.',
  '--grenze',
  'Content-Type: text/csv; name="uebersicht.csv"',
  'Content-Disposition: attachment; filename="uebersicht.csv"',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('a;b\r\n1;2\r\n', 'utf8').toString('base64'),
  '--grenze--',
  '',
].join('\r\n');

// Der Testserver erwartet die Nachricht als Bytefolge; ein 8-Bit-Text muss deshalb so übergeben werden.
const bytes = (message: string) => Buffer.from(message, 'utf8').toString('binary');

const storage = {
  INBOX: {
    messages: [
      { raw: bytes(plain), internaldate: '14-Sep-2026 10:00:00 +0200' },
      { raw: bytes(htmlOnly), internaldate: '15-Sep-2026 10:00:00 +0200', flags: ['\\Seen'] },
      { raw: bytes(withFile), internaldate: '16-Sep-2026 10:00:00 +0200' },
    ],
  },
  '': {
    separator: '/',
    folders: {
      // Bewusst ohne Kennzeichnung: Diese Ordner muss die Anbindung am Namen erkennen.
      Gesendet: {},
      Papierkorb: {},
      Drafts: { 'special-use': '\\Drafts' },
    },
  },
};

const received: { from: string; to: string[]; raw: string }[] = [];

async function main(): Promise<void> {
  const imapServer = hoodiecrow({ plugins: ['UIDPLUS', 'MOVE', 'SPECIAL-USE', 'IDLE', 'LITERALPLUS'], storage });
  await new Promise<void>((resolve) => imapServer.listen(IMAP_PORT, resolve));

  const smtpServer = new SMTPServer({
    secure: false,
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth(auth, _session, done) {
      if (auth.username === 'testuser' && auth.password === 'testpass') done(null, { user: auth.username });
      else done(new Error('Invalid login'));
    },
    onData(stream, session, done) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw: Buffer.concat(chunks).toString('utf8'),
        });
        done();
      });
    },
  });
  await new Promise<void>((resolve) => smtpServer.listen(SMTP_PORT, resolve));

  const imap = { host: '127.0.0.1', port: IMAP_PORT, security: 'none' as const };
  const smtp = { host: '127.0.0.1', port: SMTP_PORT, security: 'none' as const };
  const client = new ImapClient(imap, smtp, 'testuser', 'testpass', 'test@example.org', 'Test Nutzer');
  const step = (name: string) => console.log('  ' + name);
  const byRole = (list: Folder[], role: string) => list.find((f) => f.role === role);

  try {
    step('Anmeldung, auch für den Versand');
    await client.connect();
    await client.verifySmtp();

    step('Falsches Kennwort wird verständlich gemeldet');
    const wrong = new ImapClient(imap, smtp, 'testuser', 'falsch', 'test@example.org', '');
    await assert.rejects(wrong.connect(), /Anmeldung abgelehnt/);
    wrong.close();

    step('Ordner und ihre Rollen');
    let folders = await client.folders();
    const inbox = byRole(folders, 'inbox')!;
    assert.equal(inbox.id, 'INBOX');
    assert.equal(inbox.total, 3);
    assert.equal(inbox.unread, 2);
    assert.equal(byRole(folders, 'sent')?.id, 'Gesendet');
    assert.equal(byRole(folders, 'trash')?.id, 'Papierkorb');
    assert.equal(byRole(folders, 'drafts')?.id, 'Drafts');

    step('Nachrichtenliste mit Vorschau');
    let list = await client.messages('INBOX', { position: 0, limit: 50 });
    assert.equal(list.total, 3);
    assert.deepEqual(list.items.map((m) => m.subject), ['Unterlagen', 'Entwurf', 'Grüße aus der Werkstatt']);
    const [file, html, text] = list.items;
    assert.equal(text.preview, 'Schöne Grüße, die Bohlen sind fällig.');
    assert.equal(html.preview, 'Drei Entwürfe für das Türschild.');
    assert.equal(file.preview, 'Die Übersicht hängt an.');
    assert.equal(text.importance, 'high');
    assert.equal(text.from[0].name, 'Miriam Voss');
    assert.equal(html.seen, true);
    assert.equal(text.seen, false);
    assert.equal(file.hasAttachment, true);
    assert.equal(text.hasAttachment, false);

    step('Blättern, Filter und Suche');
    assert.equal((await client.messages('INBOX', { position: 1, limit: 1 })).items[0].subject, 'Entwurf');
    assert.equal((await client.messages('INBOX', { position: 0, limit: 50, unreadOnly: true })).total, 2);
    const hits = await client.messages('INBOX', { position: 0, limit: 50, search: 'Entwurf' });
    assert.deepEqual(hits.items.map((m) => m.subject), ['Entwurf']);

    step('Sortieren nach Betreff, Absender, Größe und Datum');
    const order = async (by: 'date' | 'from' | 'subject' | 'size', ascending: boolean) =>
      (await client.messages('INBOX', { position: 0, limit: 50, sort: { by, ascending } })).items.map((m) => m.subject);
    assert.deepEqual(await order('subject', true), ['Entwurf', 'Grüße aus der Werkstatt', 'Unterlagen']);
    assert.deepEqual(await order('subject', false), ['Unterlagen', 'Grüße aus der Werkstatt', 'Entwurf']);
    assert.deepEqual(await order('from', true), ['Entwurf', 'Grüße aus der Werkstatt', 'Unterlagen']);
    assert.equal((await order('size', false))[0], 'Unterlagen');
    assert.deepEqual(await order('date', true), ['Grüße aus der Werkstatt', 'Entwurf', 'Unterlagen']);
    assert.deepEqual(await order('date', false), ['Unterlagen', 'Entwurf', 'Grüße aus der Werkstatt']);

    step('Suchfilter: von, betreff, ist:ungelesen');
    const find = async (search: string) => (await client.messages('INBOX', { position: 0, limit: 50, search })).items.map((m) => m.subject);
    assert.deepEqual(await find('von:lena'), ['Entwurf']);
    assert.deepEqual(await find('betreff:Unterlagen'), ['Unterlagen']);
    assert.deepEqual(await find('from:roth subject:Unterlagen'), ['Unterlagen']);
    assert.equal((await find('ist:ungelesen')).length, 2);
    assert.deepEqual(await find('von:lena betreff:Unterlagen'), []);

    step('Kategorien setzen und entfernen');
    await client.setCategories([file.id], ['$label1', '$label4'], []);
    assert.deepEqual((await client.messages('INBOX', { position: 0, limit: 50 })).items.find((m) => m.id === file.id)!.categories, ['$label1', '$label4']);
    await client.setCategories([file.id], [], ['$label1']);
    assert.deepEqual((await client.messages('INBOX', { position: 0, limit: 50 })).items.find((m) => m.id === file.id)!.categories, ['$label4']);
    assert.deepEqual(text.categories, []);

    step('Nachricht lesen, Anlage holen');
    const full = await client.message(file.id);
    assert.equal(full.text?.trim(), 'Die Übersicht hängt an.');
    assert.equal(full.cc[0].email, 'kopie@example.org');
    assert.deepEqual(full.messageId, ['drei@roth-steuer.example']);
    assert.equal(full.attachments.length, 1);
    assert.equal(full.attachments[0].name, 'uebersicht.csv');
    assert.equal((await client.download(full.attachments[0].blobId)).toString('utf8'), 'a;b\r\n1;2\r\n');
    assert.match((await client.message(html.id)).html || '', /<b>Entwürfe<\/b>/);

    step('Gelesen und gekennzeichnet');
    await client.setFlags([text.id], { seen: true, flagged: true });
    list = await client.messages('INBOX', { position: 0, limit: 50 });
    const changed = list.items.find((m) => m.id === text.id)!;
    assert.equal(changed.seen, true);
    assert.equal(changed.flagged, true);
    await client.setFlags([text.id], { flagged: false });
    assert.equal((await client.folders()).find((f) => f.id === 'INBOX')!.unread, 1);

    step('Ordner anlegen, umbenennen, Nachricht verschieben');
    await client.createFolder('Projekte', null);
    await client.createFolder('Umbau', 'Projekte');
    await client.renameFolder('Projekte/Umbau', 'Halle');
    folders = await client.folders();
    assert.equal(folders.find((f) => f.id === 'Projekte/Halle')?.parentId, 'Projekte');
    await client.move([html.id], 'Projekte/Halle');
    assert.equal((await client.messages('Projekte/Halle', { position: 0, limit: 50 })).items[0].subject, 'Entwurf');
    assert.equal((await client.messages('INBOX', { position: 0, limit: 50 })).total, 2);

    step('Suche über alle Ordner');
    const everywhere = await client.messages('INBOX', { position: 0, limit: 50, search: 'Entwurf', allFolders: true });
    assert.deepEqual(everywhere.items.map((m) => [m.subject, m.folderIds[0]]), [['Entwurf', 'Projekte/Halle']]);
    assert.equal((await client.messages('INBOX', { position: 0, limit: 50, search: 'Entwurf' })).total, 0, 'im Posteingang liegt sie nicht mehr');

    step('Senden: Umschlag, Bcc, Kopie in „Gesendet“, Kennzeichen „beantwortet“');
    const upload = await client.upload('notiz.txt', 'text/plain', new TextEncoder().encode('Notiz').buffer as ArrayBuffer);
    const draft: Draft = {
      to: [{ name: 'Sabine Roth', email: 'sabine.roth@roth-steuer.example' }],
      cc: [],
      bcc: [{ email: 'geheim@example.org' }],
      subject: 'AW: Unterlagen – Rückfrage',
      html: '<p>Danke, <b>angekommen</b>.</p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==">',
      requestReceipt: true,
      text: 'Danke, angekommen.',
      importance: 'high',
      inReplyTo: full.messageId,
      references: full.messageId,
      attachments: [upload, full.attachments[0]],
      answeredId: file.id,
    };
    await client.send(draft);
    assert.equal(received.length, 1);
    assert.equal(received[0].from, 'test@example.org');
    assert.deepEqual(received[0].to.sort(), ['geheim@example.org', 'sabine.roth@roth-steuer.example']);
    assert.doesNotMatch(received[0].raw, /^Bcc:/im);
    assert.match(received[0].raw, /^In-Reply-To: <drei@roth-steuer\.example>/im);
    assert.match(received[0].raw, /^From: Test Nutzer <test@example\.org>/im);
    assert.match(received[0].raw, /uebersicht\.csv/);
    assert.match(received[0].raw, /notiz\.txt/);
    assert.match(received[0].raw, /^Disposition-Notification-To: test@example\.org/im, 'die Bitte um Lesebestätigung steht in der Nachricht');
    assert.doesNotMatch(received[0].raw, /data:image/, 'das eingefügte Bild ist zur Anlage geworden');
    assert.match(received[0].raw, /^Content-ID:/im);
    const sent = await client.messages('Gesendet', { position: 0, limit: 50 });
    assert.equal(sent.total, 1);
    assert.equal(sent.items[0].subject, 'AW: Unterlagen – Rückfrage');
    assert.equal(sent.items[0].seen, true);
    const sentCopy = await client.message(sent.items[0].id);
    assert.equal(sentCopy.bcc[0]?.email, 'geheim@example.org');
    assert.equal(sentCopy.attachments.filter((a) => !a.inline).length, 2);
    assert.equal(sentCopy.attachments.filter((a) => a.inline).length, 1);

    step('Antwort und Ursprung gehören zu einer Unterhaltung');
    assert.equal(file.threadId, 'drei@roth-steuer.example');
    assert.equal(sent.items[0].threadId, file.threadId);
    assert.notEqual(text.threadId, file.threadId);
    assert.equal((await client.messages('INBOX', { position: 0, limit: 50 })).items.find((m) => m.id === file.id)!.answered, true);

    step('Entwurf speichern und ersetzen');
    const first = await client.saveDraft({ ...draft, subject: 'Entwurf eins', attachments: [], answeredId: undefined });
    assert.ok(first);
    const second = await client.saveDraft({ ...draft, subject: 'Entwurf zwei', attachments: [], answeredId: undefined, draftId: first });
    const drafts = await client.messages('Drafts', { position: 0, limit: 50 });
    assert.equal(drafts.total, 1);
    assert.equal(drafts.items[0].id, second);
    assert.equal(drafts.items[0].draft, true);
    assert.equal(drafts.items[0].subject, 'Entwurf zwei');

    step('Löschen: erst in den Papierkorb, dort endgültig');
    await client.remove([text.id], false);
    const trash = await client.messages('Papierkorb', { position: 0, limit: 50 });
    assert.equal(trash.total, 1);
    await client.remove([trash.items[0].id], true);
    assert.equal((await client.messages('Papierkorb', { position: 0, limit: 50 })).total, 0);

    step('Alle als gelesen, Ordner leeren, Ordner löschen');
    await client.markAllRead('INBOX');
    assert.equal((await client.folders()).find((f) => f.id === 'INBOX')!.unread, 0);
    await client.emptyFolder('Projekte/Halle');
    assert.equal((await client.messages('Projekte/Halle', { position: 0, limit: 50 })).total, 0);
    await client.deleteFolder('Projekte/Halle');
    folders = await client.folders();
    assert.ok(!folders.some((f) => f.id === 'Projekte/Halle'));
    await assert.rejects(client.deleteFolder('INBOX'), /Standardordner/);

    step('Neue Post wird ohne Nachfrage gemeldet (IDLE)');
    let announce: () => void = () => undefined;
    const announced = new Promise<void>((resolve) => { announce = resolve; });
    client.watch(() => announce());
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const other = new ImapFlow({ host: '127.0.0.1', port: IMAP_PORT, secure: false, doSTARTTLS: false, auth: { user: 'testuser', pass: 'testpass' }, logger: false });
    await other.connect();
    await other.append('INBOX', Buffer.from(plain.replace('<eins@', '<neu@'), 'utf8'));
    await other.logout();
    const timeout = new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('Der Server hat die neue Nachricht nicht gemeldet.')), 8000));
    await Promise.race([announced, timeout]);

    step('Import: ein altes Postfach in ein neues übernehmen');
    const letter = (id: string, subject: string) =>
      bytes(['From: Alt <alt@example.org>', 'To: Test <test@example.org>', `Subject: ${subject}`, `Message-ID: <${id}@alt.example>`, '', `Text von ${subject}`, ''].join('\r\n'));
    const oldServer = hoodiecrow({
      plugins: ['UIDPLUS', 'MOVE', 'SPECIAL-USE', 'LITERALPLUS'],
      storage: {
        INBOX: { messages: [
          { raw: letter('a1', 'Alte Post eins'), internaldate: '03-Mar-2024 09:30:00 +0100', flags: ['\\Seen', '\\Flagged'] },
          { raw: letter('a2', 'Alte Post zwei'), internaldate: '04-Apr-2025 10:00:00 +0200' },
        ] },
        '': { separator: '/', folders: {
          'Sent Items': { 'special-use': '\\Sent', messages: [{ raw: letter('a3', 'Alte Antwort'), internaldate: '05-May-2025 11:00:00 +0200', flags: ['\\Seen', '\\Answered'] }] },
          Trash: { 'special-use': '\\Trash', messages: [{ raw: letter('a4', 'Alter Müll'), internaldate: '06-Jun-2025 12:00:00 +0200' }] },
          Kunden: { folders: { Roth: { messages: [{ raw: letter('a5', 'Akte Roth'), internaldate: '07-Jul-2025 13:00:00 +0200', flags: ['\\Seen', '$label3'] }] } } },
        } },
      },
    });
    const newServer = hoodiecrow({
      plugins: ['UIDPLUS', 'MOVE', 'SPECIAL-USE', 'LITERALPLUS'],
      storage: { INBOX: { messages: [{ raw: letter('n1', 'Schon im neuen Postfach'), internaldate: '01-Dec-2026 08:00:00 +0100' }] }, '': { separator: '/', folders: { Gesendet: {}, Papierkorb: {} } } },
    });
    await new Promise<void>((resolve) => oldServer.listen(IMAP_PORT + 1, resolve));
    await new Promise<void>((resolve) => newServer.listen(IMAP_PORT + 2, resolve));
    const from = new ImapClient({ ...imap, port: IMAP_PORT + 1 }, undefined, 'testuser', 'testpass', 'alt@example.org', '');
    const to = new ImapClient({ ...imap, port: IMAP_PORT + 2 }, undefined, 'testuser', 'testpass', 'test@example.org', '');
    try {
      const fromFolders = await from.folders();
      // Übernommen wird alles außer dem Papierkorb.
      const wanted = fromFolders.filter((f) => f.role !== 'trash').map((f) => f.id);
      const steps: number[] = [];
      const first = await runImport(from, to, { sourceAccountId: 'alt', targetAccountId: 'neu', folderIds: wanted, skipExisting: true }, (p) => steps.push(p.done), () => false);
      assert.deepEqual([first.copied, first.skipped, first.failed, first.cancelled], [4, 0, 0, false], first.errors.join('; '));
      assert.equal(steps[steps.length - 1], 4);

      const inboxNow = await to.messages('INBOX', { position: 0, limit: 50, sort: { by: 'date', ascending: true } });
      // Geordnet wird nach dem Datum des Eingangs: Die übernommene alte Post steht unten, obwohl sie zuletzt abgelegt wurde.
      assert.deepEqual(inboxNow.items.map((m) => m.subject), ['Alte Post eins', 'Alte Post zwei', 'Schon im neuen Postfach']);
      const newestFirst = await to.messages('INBOX', { position: 0, limit: 50 });
      assert.deepEqual(newestFirst.items.map((m) => m.subject), ['Schon im neuen Postfach', 'Alte Post zwei', 'Alte Post eins']);
      const one = inboxNow.items.find((m) => m.subject === 'Alte Post eins')!;
      assert.equal(one.seen, true, 'gelesen bleibt gelesen');
      assert.equal(one.flagged, true, 'die Kennzeichnung bleibt');
      assert.equal(one.receivedAt.slice(0, 10), '2024-03-03', 'das Datum des Eingangs bleibt');
      assert.equal(inboxNow.items.find((m) => m.subject === 'Alte Post zwei')!.seen, false, 'ungelesen bleibt ungelesen');
      // „Sent Items“ der Quelle landet im Ordner für Gesendetes des Ziels, auch wenn der anders heißt.
      const sentNow = await to.messages('Gesendet', { position: 0, limit: 50 });
      assert.deepEqual(sentNow.items.map((m) => [m.subject, m.answered]), [['Alte Antwort', true]]);
      // Eigene Ordner werden mit ihrem Platz im Baum angelegt.
      const toFolders = await to.folders();
      assert.equal(toFolders.find((f) => f.id === 'Kunden/Roth')?.parentId, 'Kunden');
      const file = (await to.messages('Kunden/Roth', { position: 0, limit: 50 })).items[0];
      assert.equal(file.subject, 'Akte Roth');
      assert.deepEqual(file.categories, ['$label3'], 'die Kategorie bleibt');
      assert.equal((await to.message(file.id)).text?.trim(), 'Text von Akte Roth');
      assert.equal((await to.messages('Papierkorb', { position: 0, limit: 50 })).total, 0, 'der Papierkorb war nicht gewählt');
      assert.equal((await from.messages('INBOX', { position: 0, limit: 50 })).total, 2, 'das alte Postfach bleibt unverändert');

      // Ein zweiter Lauf kopiert nichts doppelt.
      const second = await runImport(from, to, { sourceAccountId: 'alt', targetAccountId: 'neu', folderIds: wanted, skipExisting: true }, () => undefined, () => false);
      assert.deepEqual([second.copied, second.skipped, second.failed], [0, 4, 0]);
      assert.equal((await to.messages('INBOX', { position: 0, limit: 50 })).total, 3);

      // Ein Abbruch hält an und meldet es.
      let calls = 0;
      const third = await runImport(from, to, { sourceAccountId: 'alt', targetAccountId: 'neu', folderIds: wanted, skipExisting: false }, () => undefined, () => ++calls > 2);
      assert.equal(third.cancelled, true);
      assert.ok(third.copied < 4);
    } finally {
      from.close();
      to.close();
      oldServer.close();
      newServer.close();
    }

    console.log('IMAP/SMTP: alle Prüfungen bestanden.');
  } finally {
    client.close();
    await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
    imapServer.close();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
