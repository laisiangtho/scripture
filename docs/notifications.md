# Notifications

What happened that concerns a member, in a list in the app, and — on the
website, where the member allows it — shown by the browser even when the app
is closed (Web Push).

| Part | Where |
|---|---|
| The site | `worker/routes/notifications.js` |
| Web Push (encryption, signing) | `worker/lib/webpush.js` (RFC 8291, 8188, 8292; WebCrypto only) |
| What a push says | `worker/lib/notifytext.js` (en, nb, ctd, my) |
| Tables | `assets/db/migrations/0012_notifications.sql` |
| The page and the bell | `app/features/notifications/index.js` |
| Shown when the app is closed | `targets/web/sw.js` (`push`, `notificationclick`) |
| The site's keys | `scripts/vapid.mjs` |

## What is told

| Kind | To | When |
|---|---|---|
| reply | the writer of a message | someone answers it |
| prayed | the one who asked for prayer | someone presses I'll pray (one notification a request while unread; the count grows) |
| asked | the leader and helpers | someone asks to join |
| let_in | the one who asked | they are let in |
| correction | its writer | an owner or admin accepts it or not (with the note) |
| listed | the leader | the site lists the group in Find a group |
| paused | the leader | the site pauses the group (with the reason) |

Never to the one who caused it, nor from someone the member hid. Each kind
can be turned off (the page's settings). A name kept back (a prayer request
without a name) stays kept back.

The bell on the ribbon has a dot while some are unread (`/api/me` →
`notifications`, asked again every 90 seconds while the window is in front);
on a phone, More has the row with the count. Opening the page reads them. A
notification opens where it happened: the group at that message, or Account
for a correction.

## On devices

The site sends pushes only once it has its keys (`GET /api/push`):

1. `node scripts/vapid.mjs` prints a key pair.
2. In Cloudflare, on **both** `laisiangtho-beta` and `laisiangtho-live`
   (they share the database, so the same subscriptions): Settings →
   Variables and Secrets → `VAPID_PRIVATE_KEY` (Secret), `VAPID_PUBLIC_KEY`
   (Text), `VAPID_SUBJECT` (Text, `mailto:` an address that answers).

A new pair stops every browser's subscription; each turns notifications on
again. Without the keys, the page says notifications are kept in the app.

A member turns them on for a browser in the page's settings (the browser
asks permission). A subscription the push service says is gone (404, 410) is
forgotten; one that fails five times running too.

**The desktop and phone apps** (Tauri) keep notifications in the list only:
pushes to them need Firebase Cloud Messaging and Apple Push Notification
service set up for the store apps, which is not done.

## The reading reminder

On a browser with notifications on, a member may ask to be reminded of the
day's reading at an hour of theirs (their time zone, taken from the device).
The Worker's hourly run (`scheduled`; live at :07, beta at :37) sends it once
a day, naming the groups whose reading of the day they have not marked read;
none due, none sent. For a list of readings the site knows the days exactly;
for a ready plan, its length; for books with how much a day, every day but
the rest days. Beta's run sends reminders only: the totals of use are live's
to work out, the database being one.
