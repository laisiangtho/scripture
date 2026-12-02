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
| Site settings | `worker/lib/settings.js`: `signup.open`, `signin.apple` |

## How members are recognised

1. A provider account seen before: its member.
2. Signed in already: the provider account is linked to that member.
3. The provider says the email is verified, and a member has it: linked to
   that member, so one person keeps one account across providers.
4. Otherwise a new member, unless the setting `signup.open` is `off`.

Unverified emails, and Apple's relayed ones (Hide My Email), are neither
stored nor matched. A suspended member cannot sign in, and their sessions end
at once. Browser sessions last 30 days, a linked app's a year.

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
| `GET /api/members`, `POST /api/members/{id}` | admins and owners |
| `GET`/`POST /api/settings` | owners |

Writes come only from the site's own pages (its `Origin`) or from the app;
errors are JSON with a stable `code`.
