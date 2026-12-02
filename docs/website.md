# The website on Cloudflare

The web app is served by a Cloudflare Worker (`wrangler.toml`, `worker/`),
in the same Cloudflare account as MyOrdbok, with its own Worker, token and
(later) database.

| Site | Worker | Deployed from | When |
|---|---|---|---|
| `beta.laisiangtho.com` | `laisiangtho-beta` | `dev` | Every push (`.github/workflows/deploy.yml`) |
| `laisiangtho.com` | `laisiangtho-live` | `master` | Only when the repository variable `LIVE_ENABLED` is `true` |

Until live is switched on, `laisiangtho.com` stays on GitHub Pages
(`laisiangtho.github.io`, published by `release:web`).

The Worker answers `/health` (the build's version and the environment) and
`/api/*` (nothing yet: 404). Every other path is a file of the build, served
with the headers `scripts/web-headers.mjs` writes into `dist/web/_headers`:
no type sniffing, no framing, beta kept out of search results, the page and
service worker checked on each visit, hashed files kept for a year. The
content policy is in the page itself (`targets/csp.js`).

## One-time setup

### 1. The Cloudflare API token

One token per project, so either can be revoked alone.

1. Cloudflare dashboard → the profile icon (top right) → **My Profile → API
   Tokens → Create Token**.
2. Next to **Edit Cloudflare Workers**, choose **Use template**.
3. **Token name:** `laisiangtho-deploy`.
4. **Permissions:** keep the template's, and add:
   - **Account → D1 → Edit** (for the accounts database, later).
5. **Account Resources:** *Include* → the account that holds
   `laisiangtho.com`.
6. **Zone Resources:** *Include* → *Specific zone* → `laisiangtho.com`.
7. **Client IP Address Filtering** and **TTL:** leave empty.
8. **Continue to summary → Create Token**. The token is shown once: copy it
   straight into GitHub (step 3).

If the first deploy stops with a permission error while adding the custom
domain, edit the token and add **Zone → DNS → Edit** for `laisiangtho.com`.

### 2. The account ID

Cloudflare dashboard → **Account home** → the account's **⋯** menu → **Copy
account ID**, or **Workers & Pages** → **Account details** on the right. It
is an identifier, not a credential, but it is kept with the token so both
come from one place.

### 3. GitHub

In `laisiangtho/scripture` → **Settings → Environments**:

1. **New environment** → `beta`:
   - **Deployment branches and tags** → *Selected branches and tags* → add
     `dev`.
   - **Environment secrets** → `CLOUDFLARE_API_TOKEN` (the token) and
     `CLOUDFLARE_ACCOUNT_ID` (the account ID).
2. **New environment** → `live`:
   - **Deployment branches and tags** → *Selected branches and tags* → add
     `master`.
   - **Required reviewers** → the maintainer: each live deploy waits for
     approval.
   - The same two secrets.

The next push to `dev` deploys beta. Wrangler adds the `beta` DNS record
itself; no record is made by hand. The run ends by asking
`https://beta.laisiangtho.com/health` and checks that it answers as beta.

## Switching live

`laisiangtho.com` is GitHub Pages' until this is done, in this order:

1. In Cloudflare → `laisiangtho.com` → **DNS → Records**: note the records
   that point the bare domain at GitHub Pages (`A` records to `185.199.108–111.153`,
   or a `CNAME` to `laisiangtho.github.io`), then delete them. A Worker
   custom domain is refused while another record holds the name.
2. In `laisiangtho/laisiangtho.github.io` → **Settings → Pages**: remove the
   custom domain, so GitHub stops expecting it.
3. In `laisiangtho/scripture` → **Settings → Secrets and variables → Actions
   → Variables** → `LIVE_ENABLED` = `true`.
4. Push to `master` (or re-run **Deploy** on `master`) and approve the live
   deploy.

To go back: set `LIVE_ENABLED` to anything else, remove the custom domain
from the `laisiangtho-live` Worker (**Workers & Pages → laisiangtho-live →
Settings → Domains & Routes**), and restore the records from step 1.

## Local

```bash
npm run build
node scripts/web-headers.mjs --env beta --apply   # optional: the headers
npx wrangler dev                                  # http://localhost:8787
```

Local development needs no Cloudflare login.
