# Accounts

Members sign in on the website with Google, GitHub or Apple; the apps link
to an account through the website with a code. The Worker keeps everything
in one D1 database, `laisiangtho-app`, which beta and live share.

| Part | Where |
|---|---|
| Tables | `assets/db/migrations/` (members, sign-in identities, sessions, app links, role history, settings; `0013_test_accounts.sql`: test accounts, invites) |
| Sign-in | `worker/routes/auth.js`, `worker/lib/apple.js` |
| What a member makes, on every device | `worker/routes/sync.js`, `0015_sync.sql`, `0016_sync_all.sql` (`docs/sync.md`) |
| Sessions | `worker/lib/session.js`: a `__Host-` cookie on the site, a bearer token in the app; stored only as SHA-256 hashes |
| Linking the app | `worker/routes/link.js` |
| Members and levels | `worker/routes/members.js`, `worker/lib/roles.js` |
| Site settings | `worker/lib/settings.js`: `signup.open`, `signin.apple`, `contact.open`, `groups.enabled`, `usage.*` |
| Contact and Inbox | `worker/routes/messages.js`; the pages `app/features/contact`, `app/features/workspace` |
| Reading groups | `worker/routes/groups.js`, `app/core/groupplan.js`; the page `app/features/groups` (docs/groups.md) |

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
changed, stays without their name. In reading groups their posts (with the
replies to them), marks, reports and places go; a group they led passes to
its longest-standing helper, else its longest-standing member, else closes. The last active owner cannot delete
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

## Counting use

The app counts its own use with nothing that names a reader or a device,
without asking, with a switch in Settings › Privacy: docs/analytics.md.
Google Analytics is no longer used; `app/features/forget-analytics` removes
what it left on a device (its cookies and its stored id) at each start.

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

What a member makes and keeps here (`docs/sync.md`: notes, bookmarks,
highlights, plans, projects and the rest) is private: no page of the
Workspace lists it or counts it yet, and none will show what it says.

## Test accounts

Seeing the site as a member or an admin sees it needs accounts of those
levels, without asking real people. Owners and admins mark any account but an
owner's as a **test** account (Workspace › Members, a member's menu), and
mark it real again; an owner is never a test account and a test account never
an owner.

On beta (`ENV_NAME` `beta` or `local`), **Add › Add a test person** makes one
that signs in only through the one who made it: a member (an admin, made by an
owner), with no email and no provider. **Sign in as** (a test account's menu)
starts a session as it for twelve hours at most; the session it came from is
kept in a second cookie, `__Host-ls_back`. Signed in as one, a striped line
runs across the top of the window, the account button is ringed in orange and
its menu starts with **Back to …**, and the Account page says so with the same
button (`POST /api/auth/back`); nothing covers the reading. No sign-in
provider is added to a test account while signed in as it. An app (desktop, phone)
gets the test account's token instead, and keeps its own beside it
(`laisiangtho:app-token:back`) to go back to, also by itself once the twelve
hours run out. From one test account to another, the way back stays the
first. Live does neither: beta and live share
one database, and live is where real people are.

Signed in as a test account, the one who started it is still the one who
decides in Members (the server checks them, not the test account), and every
switch is kept (`test_signins`).

Test accounts are kept out of counting use (the app does not send), a group a
test account leads is never in Find a group, and the Members list counts them
apart (the **Test** filter). **Add › Remove all test accounts** erases them
and all they made, as deleting an account does, from one's own account only.

## Invites

**Add › Invite someone** takes an email address and a level (member; admin,
from an owner), and whether the account is a test one. It makes the member
ahead, named after the address, and an invite link,
`https://<site>/?invite=<code>`, that works once, for seven days. Where the
site sends email (below) the link is emailed; elsewhere it is copied, to send
by hand. Invites not yet taken stand above the list: copy the link, email it
again, or take it back (the member it made goes too, if never signed in).

The link opens the invite's page: who invites, at which level, and the
address it went to, partly hidden. Signed out, every sign-in on it carries the
invite, so the provider account becomes that member whatever its own email
address, even with sign-ups closed. Signed in already, **Accept** gives the
invite's level to the account signed in (only ever higher), and the member it
made goes.

## One-time setup

### Email

Invites go out through Cloudflare Email Service: the `EMAIL` binding
(`[[env.beta.send_email]]`, `[[env.live.send_email]]` in `wrangler.toml`) from
`EMAIL_FROM` (`noreply@laisiangtho.com`, a var there). The domain is
onboarded once: Cloudflare dashboard → **Compute → Email Service → Email
Sending → Onboard Domain**, `laisiangtho.com`; Cloudflare adds the DNS
records it needs. Email Sending is in beta, on Workers Paid.
Until the domain is onboarded, an invite says why the email did not go and
copies the link instead.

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
| `POST /api/members/test` `{ name, role? }`, `POST /api/members/{id}/act` | admins and owners, on beta: a test person; signing in as one |
| `POST /api/members/test/remove` | admins and owners, from their own account: every test account |
| `GET`/`POST /api/members/invites`, `POST /api/members/invites/{id}/send`, `POST /api/members/invites/{id}/revoke` | admins and owners (an admin invites members only) |
| `GET /api/invites/{code}`, `POST /api/invites/{code}/accept` | anyone: an invite; a member signed in: taking it |
| `GET /api/auth/{provider}/start?invite={code}` | a sign-in that takes an invite |
| `POST /api/auth/back` | a test account signed in as: back to the one who did |
| `GET`/`POST /api/settings` | owners |
| `POST /api/messages` `{ kind, body, reply_to?, lang }` | anyone: the contact form |
| `GET /api/messages`, `POST /api/messages/seen` | a member: their own messages and the answers |
| `GET /api/inbox`, `POST /api/inbox/read`, `POST /api/inbox/{id}`, `POST /api/inbox/{id}/delete` | admins and owners |
| `POST /api/ping` | anyone, the site or the app: the day's count of use |
| `GET /api/stats?days=1\|7\|30\|365` | admins and owners |

Writes come only from the site's own pages (its `Origin`) or from the app;
errors are JSON with a stable `code`.
