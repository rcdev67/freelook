// Prüft die IMAP/SMTP-Anbindung gegen echte Server im eigenen Prozess:
// Hoodiecrow (ein IMAP-Server zum Testen von Clients) und smtp-server.
// Beide stammen nicht aus diesem Projekt; die Prüfung teilt also nicht die
// Annahmen der Anbindung, die sie prüft.
//
// Aufruf: npm run test:imap

import assert from 'node:assert/strict';
import { SMTPServer } from 'smtp-server';
import { ImapClient } from '../electron/imap';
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

    step('Senden: Umschlag, Bcc, Kopie in „Gesendet“, Kennzeichen „beantwortet“');
    const upload = await client.upload('notiz.txt', 'text/plain', new TextEncoder().encode('Notiz').buffer as ArrayBuffer);
    const draft: Draft = {
      to: [{ name: 'Sabine Roth', email: 'sabine.roth@roth-steuer.example' }],
      cc: [],
      bcc: [{ email: 'geheim@example.org' }],
      subject: 'AW: Unterlagen – Rückfrage',
      html: '<p>Danke, <b>angekommen</b>.</p>',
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
    const sent = await client.messages('Gesendet', { position: 0, limit: 50 });
    assert.equal(sent.total, 1);
    assert.equal(sent.items[0].subject, 'AW: Unterlagen – Rückfrage');
    assert.equal(sent.items[0].seen, true);
    const sentCopy = await client.message(sent.items[0].id);
    assert.equal(sentCopy.bcc[0]?.email, 'geheim@example.org');
    assert.equal(sentCopy.attachments.length, 2);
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
