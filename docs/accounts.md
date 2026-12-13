# Accounts

Members sign in on the website with Google, GitHub or Apple; the apps link
to an account through the website with a code. The Worker keeps everything
in one D1 database, `laisiangtho-app`, which beta and live share.

| Part | Where |
|---|---|
| Tables | `assets/db/migrations/` (members, sign-in identities, sessions, app links, role history, settings) |
| Sign-in | `worker/routes/auth.js`, `worker/lib/apple.js` |
| Sessions | `worker/lib/session.js`: a `__Host-` cookie on the site, a bearer token in the app; stored only as SHA-256 hashes |
| Linking the app | `worker/routes/link.js` |
| Members and levels | `worker/routes/members.js`, `worker/lib/roles.js` |
| Site settings | `worker/lib/settings.js`: `signup.open`, `signin.apple`, `contact.open` |
| Contact and Inbox | `worker/routes/messages.js`; the pages `app/features/contact`, `app/features/workspace` |

## How members are recognised

1. A provider account seen before: its member.
2. Signed in already: the provider account is linked to that member.
3. The provider says the email is verified, and a member has it: linked to
   that member, so one person keeps one account across providers.
4. Otherwise a new member, unless the setting `signup.open` is `off`.

Unverified emails, and Apple's relayed ones (Hide My Email), are neither
stored nor matched. A suspended member cannot sign in, and their sessions end
at once. Browser sessions last 30 days, a linked app's a year.

## Deleting an account

A member deletes their own account on the Account page, in the app as on
the site (both stores require it inside the app), by typing the account's
email. Its sign-ins, sessions, linked apps, waiting codes and level history
go at once; a level the member gave someone else, or a site setting they
changed, stays without their name. The last active owner cannot delete
themselves until another member is made owner (`worker/routes/account.js`).

## Contact and the Inbox

The contact page (in the apps, and on the website at `/contact`, the store
listings' support address) sends feedback, questions, problems and
translations wished for; ideas and bugs go to GitHub's issues instead. A
message is kept with its kind, the interface language, the app that sent it
and, signed in, the member. An address left for a reply is used only for
that.

Admins and owners read them in the Workspace's Inbox: a message opened is
marked read; a member is answered in the app (Account → Messages), a
visitor by email to the address left. Notes are the admins' own. A
member's messages go with their account.

Spam: a hidden field scripts fill (the message is answered as sent and not
kept), writes only from the site or the app, and five messages a minute
from one address (the `RATE_MESSAGES` binding, declared per environment in
`wrangler.toml`; a missing binding is an error, not an open door). The
setting `contact.open` closes the form.

## The Workspace

Admins and owners have one page for running the site
(`app/features/workspace`), in one tab. On a desktop it fills the tab as
Projects and Cards do: one slim bar (Workspace / the section, which opens the
menu of sections; the section's own tools; on the right what concerns the
whole section: when it was updated, and for owners the one setting that
matters there), the section to the edges below it, divided by thin lines, and
a line at the foot with its totals. On a phone the section's name is the
title and the menu is the bar's button opposite Back.

The Overview is the home: the app's use from its own daily counts, whose
numbers open the sections. Then the Inbox (search and states at the head of
a list whose width is dragged, beside the message open in it, or the list
then the message on a narrow page; Mark all as read, and for owners Taking
messages, the `contact.open` switch), Members (a table filtered by level,
with Sign-ups open, `signup.open`, for owners), the site's settings (owners)
and Tools. It is a command like any other, so it can be a button of the
ribbon; on a phone it is under the member at the head of More.

The Inbox and Members come a page at a time: as many rows as fit the window,
twice over (10 to 100), each page asked for below the last row shown (by id,
never by skipping rows, so a late page costs what the first does). The end of
the list says how many are shown of how many there are, and the next page
comes when it scrolls into view, again while it is still in view, so a tall
window is filled; its Load more button is for the keyboard, and for a page
that could not come.

## Google Analytics

`app/services/analytics.js`, started by `app/features/analytics`: the
lai-siangtho property's web stream (`G-P493VRQXQJ`, the one the Flutter
app reported to), on the website's own hosts and in the apps. `GET /api/site`
says `consent: true` where the law asks first (`worker/lib/consent.js`: the
EEA, the UK and Switzerland, by `cf-ipcountry`; an unknown country is asked).
There it is asked once the reader is settled (a chapter in front for a few
seconds, no tour, sheet or dialog over it), in a dialog with two answers of
equal weight; nothing loads before the answer, and put away unanswered it is
asked again at the next start. Elsewhere it is on.
The switch is in Settings, under Privacy; the choice is kept on the device.
Pages are sent by view (`body[data-view]`), as neither the site nor the apps
change address with them; the client id is the app's own, kept on the
device. Advertising features and Google signals are off. The content policy
(`targets/csp.js`, `tauri.conf.json`) allows Google's tag script and images.

## Counting use

Each device sends, once on each day it is used, plain numbers
(`app/features/usage`, `POST /api/ping`): chapters opened, the translations
read and downloaded, the interface language; the platform and version come
from the app's header, or are the web at the site's version. It goes without
the session. The Worker adds them to `daily_counts` (migration 0003): one row
a day per metric and key, the totals only. `GET /api/stats?days=` gives
admins the Overview's numbers, with the period before. A browser driven by a
script sends nothing. The `RATE_PING` binding allows ten a minute from one
address.

## Levels

`member`, `admin`, `owner`. An owner gives and takes every level and may
suspend anyone but themselves; an admin suspends and reinstates members.
Nobody changes their own level or suspends themselves. Every change of level
is kept with who made it.

Members' own notes, bookmarks and highlights, once they are kept here, are
private in content: admins see how many there are and when they were written,
never what they say.

## One-time setup

### The database

1. Cloudflare dashboard → **Storage & databases → D1 SQL database → Create
   database**, named `laisiangtho-app`, location automatic.
2. Its **Database ID** goes into `wrangler.toml`, under the top level, `beta`
   and `live` (binding `APP`). The ID is an identifier, not a credential.
3. **Actions → Database → Run workflow**: task `migrations`, first as a dry
   run (it lists what would be applied), then with **apply** ticked.

Until the database is bound, the site works and the API answers every
account route with `unavailable`, naming the missing binding.

### The providers

Each provider's public ID is in `wrangler.toml`; its secret is set on the
Worker in Cloudflare (**Workers & Pages → laisiangtho-beta → Settings →
Variables and Secrets → Add → Secret**, and the same on `laisiangtho-live`),
never in the repository. A provider without both is not offered.

| Provider | Register | Addresses | Public (wrangler.toml) | Secret (Cloudflare) |
|---|---|---|---|---|
| Google | Google Cloud project `lai-siangtho` → **Google Auth Platform**: Branding (name, support email, home page `https://laisiangtho.com`, privacy `https://laisiangtho.com/privacy`, authorised domain `laisiangtho.com`); Audience *External*, kept in *Testing* with test users until live; Clients → *Web application* | Redirect URIs `https://beta.laisiangtho.com/api/auth/google/callback`, `https://laisiangtho.com/api/auth/google/callback`; a second web client for `http://localhost:8787/api/auth/google/callback` | `GOOGLE_CLIENT_ID` | `GOOGLE_CLIENT_SECRET` |
| GitHub | Organization `laisiangtho` → **Settings → Developer settings → OAuth Apps → New OAuth App**: name *Lai Siangtho*, home page `https://laisiangtho.com` | Callback URLs: the beta, live and `http://localhost:8787` forms of `/api/auth/github/callback` | `GITHUB_CLIENT_ID` | `GITHUB_CLIENT_SECRET` |
| Apple | developer.apple.com → **Certificates, Identifiers & Profiles**: the App ID `zotune.willsol.zo.laisiangtho` with *Sign in with Apple* (primary); a Services ID `com.laisiangtho.web` with *Sign in with Apple*; a key with *Sign in with Apple* | Domains `laisiangtho.com`, `beta.laisiangtho.com`; return URLs `https://<domain>/api/auth/apple/callback` (Apple takes no localhost) | `APPLE_SIGNIN_SERVICE_ID`, `APPLE_SIGNIN_KEY_ID`, `APPLE_TEAM_ID` | `APPLE_SIGNIN_KEY` (the `.p8` file's text) |

Google deletes OAuth clients unused for six months; Google's consent screen
lets only its test users sign in until it is published.

### The first owner

After signing in once on beta: **Actions → Database → Run workflow**, task
`grant`, the email signed in with, level `owner`; a dry run shows the
statements, **apply** runs them. From then on owners give levels in the app.
The same from a terminal with a Cloudflare login:
`node scripts/grant.mjs --email … --role owner --apply`.

## The apps

The desktop and phone apps are not pages of the site, so the site's cookie
never reaches them. An app signs in by being linked to an account
(`worker/routes/link.js`, `app/features/account`):

1. The sign-in card (on the Account page, and at the head of More on a
   phone) has one link per provider the site offers, "Continue with Google",
   the device's own provider first (`app/shell/signin.js`). Tapping one opens
   a dialog over the app, asks the site for a code (`POST /api/link/start`)
   and shows it, `ABCD-EFGH`.
2. The app opens that provider's sign-in on the site, set to come back to
   `/link?code=ABCD-EFGH`: in Apple's sign-in sheet over the app on iOS, at
   once (`targets/tauri/plugins/web-sheet`, ASWebAuthenticationSession, which
   shares Safari's sign-ins); in the browser on Android and the desktops, on
   the reader's tap (Continue in browser).
3. Signed in, the member sees the code, which kind of device asks, and
   links it (Link this device) or cancels (Not me: cancel).
4. The app, asking every few seconds (`POST /api/link/poll`), is handed a
   session token once, and is signed in. In the sheet, the page ends on
   `laisiangtho://linked`, which closes the sheet; the app closes it too on
   seeing the approval.

The token is a session like a browser's, kept a year, stored by the site only
as a SHA-256. The app keeps it in its webview's own storage
(`laisiangtho:app-token`) and it is never part of an export. It ends when the
member removes the device under Linked apps (on any device), signs out in the
app, or is suspended; the app forgets a token the site no longer knows.

Requests to the site are made by the shell, not the page
(`site_request`, `targets/tauri/src-tauri/src/commands.rs`): only to the
site's `/api/` over https (`laisiangtho.com`, `beta.laisiangtho.com`), without
following redirects, naming the app in `x-laisiangtho-app`
(`android/26.12.04+200`). Nothing is set up for this anywhere: no key, no
secret, no store setting.

Which site an app talks to is decided when it is built: `VITE_SITE_URL`, the
live site when not given. The App workflow gives the beta site to builds made
from any branch but `master`.

## The API

| Route | Who |
|---|---|
| `GET /api/site` | anyone: the providers offered |
| `GET /api/me` | anyone: the member signed in, or `null` |
| `GET /api/auth/{google,github,apple}/start?return=/…` | a page navigation |
| `POST /api/auth/signout` | the site or the app |
| `POST /api/link/start`, `POST /api/link/poll` | the app (header `x-laisiangtho-app: android/26.10.18+1`) |
| `GET`/`POST /api/link/code/{code}` | a member signed in on the site |
| `GET /api/devices`, `POST /api/devices/{id}/remove` | a member |
| `POST /api/account/delete` `{ confirm }` | a member: their own account, confirmed with its email (`DELETE` without one) |
| `GET /api/members`, `POST /api/members/{id}` | admins and owners |
| `GET`/`POST /api/settings` | owners |
| `POST /api/messages` `{ kind, body, reply_to?, lang }` | anyone: the contact form |
| `GET /api/messages`, `POST /api/messages/seen` | a member: their own messages and the answers |
| `GET /api/inbox`, `POST /api/inbox/read`, `POST /api/inbox/{id}`, `POST /api/inbox/{id}/delete` | admins and owners |
| `POST /api/ping` | anyone, the site or the app: the day's count of use |
| `GET /api/stats?days=1\|7\|30\|365` | admins and owners |

Writes come only from the site's own pages (its `Origin`) or from the app;
errors are JSON with a stable `code`.
