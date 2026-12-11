# Calendar and contacts with Nextcloud

[Deutsch](nextcloud.md) · **English**

This guide shows how FreeLook syncs appointments and contacts with a
Nextcloud. After that FreeLook, the web interface of the Nextcloud and every
phone connected to it show the same state.

The names of the menu items come from an English Nextcloud; depending on the
version some items are called slightly differently.

> **Status:** the connection has been tested against a test server and
> against Radicale. With a Nextcloud (rented from a provider) connecting by
> this guide has worked; further experience will be added here.

## What you need

- FreeLook 0.8.0 or newer with a mail account set up
- access to your Nextcloud: address, user name, password

## 1. Prepare Nextcloud

**Switch on the apps.** Calendar and contacts are two apps in Nextcloud. They
appear in the top bar as “Calendar” and “Contacts”. If they are missing, the
administrator of the Nextcloud switches them on under *Apps*.

**Create calendars.** FreeLook shows the calendars that exist in the
Nextcloud but does not create any itself. In the *Calendar* app there is
“+ New calendar” on the left. Nextcloud usually comes with a calendar called
“Personal”; if you want to separate work and private life, create more here.
FreeLook takes over the colour you choose there.

**Check the address book.** The *Contacts* app comes with the address book
“Contacts”. More can be created at the bottom left under *Contacts settings*.

## 2. The three details for FreeLook

**Server address.** The address of your Nextcloud followed by
`/remote.php/dav`, for example:

```
https://cloud.example.org/remote.php/dav
```

Nextcloud tells you itself: *Calendar* app → bottom left *Calendar settings*
→ “Copy primary CalDAV address”. The same address applies to contacts.

**User name.** The name you sign in to the Nextcloud with – not necessarily
your email address. If unsure: in the *Calendar settings* it is at the very
end of the “iOS/macOS CalDAV address”, after `/principals/users/`.

**Password.** Preferably an app password of its own; then your Nextcloud
password stays out of FreeLook and the access can be withdrawn on its own.
With two-step sign-in switched on this is the only way:

1. Click your picture at the top right → *Personal settings* → *Security*.
2. Scroll all the way down: “Password” and “Two-factor authentication” come
   first, “Devices & sessions” with the list of signed-in devices only below
   them. Under that list enter a name such as “FreeLook” in the “App name”
   field and choose “Create new app password”.
3. Copy the password shown. Nextcloud shows it only this once.

The page can also be opened directly: the address of the Nextcloud followed
by `/settings/user/security`.

If you administer the Nextcloud yourself, you see two items called *Security*
on the left: one at the top under “Personal” and one further down under
“Administration”. The upper one is meant. The lower one shows “OAuth 2.0
clients” with “Add client” instead; that is something else and not needed
for FreeLook.

Without two-step sign-in the ordinary password of the Nextcloud works as
well.

## 3. Connect in FreeLook

1. *File* → *Info* → “Connect calendar and contacts” at the account.
2. **Server address:** the address from step 2.
3. **User name:** the user name of the Nextcloud. FreeLook suggests that of
   the mail account; please overwrite it.
4. Untick “Same password as for mail” and enter the app password.
5. “Connect”.

FreeLook checks the sign-in, looks for the calendars and address books and
loads them. The button at the account then reads “Calendar and contacts:
connected”. In the calendar and under People the calendars and address books
of the Nextcloud now appear on the left next to the local ones.

A mail account has exactly one such connection. The field “Separate address
for contacts” stays empty with Nextcloud.

## 4. Try it out

- Create an appointment in FreeLook and choose a calendar of the Nextcloud in
  the “Calendar” field. It must appear in the web interface right away.
- Change an appointment in the web interface, press F9 in FreeLook
  (Send/Receive): the change appears. On its own FreeLook syncs on start and
  every five minutes.
- The same with a contact and the “Address book” field.

FreeLook remembers where the last new appointment and the last new contact
were saved and suggests that next time.

## 5. Bring existing appointments and contacts along

FreeLook cannot yet move what so far exists only locally in FreeLook or in
another program onto the server. But the Nextcloud reads the usual exchange
files:

- **Contacts:** *Contacts* app → *Contacts settings* → “Import contacts”,
  choose a `.vcf` file.
- **Appointments:** *Calendar* app → *Calendar settings* → “Import
  calendar”, choose an `.ics` file.

Classic Outlook saves a calendar as `.ics` via *File* → *Save Calendar*
(under “More Options” choose the whole period and full details). Outlook
exports contacts in bulk only as CSV, which the Nextcloud does not read; as
`.vcf` they leave via *Forward Contact* → *As a Business Card*. Thunderbird
exports address books directly as vCard.

After the import everything appears in FreeLook on the next sync.

## If the mailbox is still about to move

In FreeLook the connection to the Nextcloud belongs to a mail account, but
the appointments and contacts themselves live in the Nextcloud. If you are
moving from another system to an IMAP mailbox, you can therefore set up the
new account in FreeLook before switching over and connect the Nextcloud to
it. Appointments and contacts work right away; meeting requests only arrive
once mail lands in the new mailbox.

## Meetings

FreeLook sends invitations, changes and cancellations itself as mail through
the mail account and asks the Nextcloud not to do so as well. If attendees
nevertheless receive two invitations, the second one comes from the
Nextcloud; please report this as a bug.

## If it does not work

| Message | Cause and remedy |
| --- | --- |
| “… rejected the sign-in” | User name or password are wrong. With two-step sign-in an app password is needed. |
| “No calendars were found at …” | The address is wrong – does it end in `/remote.php/dav`? – or the *Calendar* app is not switched on. |
| “… cannot be reached” | The Nextcloud cannot be reached from this computer; check the address in the browser. |
| “The connection to … would be unencrypted” | The address starts with `http://`. FreeLook only sends passwords over `https://`. |
| “The entry has been changed elsewhere in the meantime” | Another device was faster. Press F9 and repeat the change. |

Further hints are in the log: *Help* → *Show Log*. It contains neither
passwords nor contents.

## Limits

- Recurring appointments are shown and can be deleted as a whole, but cannot
  yet be created or changed in FreeLook. Until then use the web interface.
- Calendars and address books that others have shared with you read-only are
  shown by FreeLook without anything in them being changeable.
- FreeLook does not yet sync the tasks of the Nextcloud.
