# Counting use

Lai Siangtho counts its own use, with nothing that names a reader or a
device, and shows it in the Workspace's Overview. No third-party analytics
runs in the website or the apps: Google Analytics was removed, and
`app/features/forget-analytics` removes what it left on a device (the
cookies `_ga` and `_ga_<id>`, and its stored choice and client id) at each
start; that feature can go once a release or two has run it.

## What the app sends

`app/features/usage` gathers, and `worker/routes/usage.js` takes:

| Sent | When | Holds |
|---|---|---|
| `POST /api/ping` | once on each day the app is used | chapters, books, translations read and downloaded, minutes in front, days used of the last seven, first day, features used, downloads from other sources and how they ended, errors, interface language |
| `POST /api/pulse` | once a minute while the app is in front | what is in front, and the sitting: a random id made when the app starts, held in memory only |

Both go without the session. The platform and version come from the app's
header (`x-laisiangtho-app`), the country from Cloudflare (`cf-ipcountry`)
and the city from Cloudflare's estimate (`request.cf.city`). The address
itself is not kept; it only meets the rate limits (`RATE_PING`,
`RATE_PULSE`).

Features are counted where they happen, through `app/services/used.js`
(`used('feature', 'search')`, `used('fetch', 'ebible:cors')`). The reader can
turn all of it off in Settings › Privacy › Send usage counts; it is on until
turned off, and nothing is asked.

## Where it goes

```
app ──ping / pulse──▶ Worker ──writeDataPoint──▶ Analytics Engine (dataset per site, 3 months)
                                                   │
                         cron, hourly (7 * * * *)  ▼
                      lib/usage-rollup.js ──▶ D1 usage_daily (per site, kept)
                                                   │
                     GET /api/stats ◀──────────────┘   (the Overview's totals)
                     GET /api/live  ◀── Analytics Engine, last 30 minutes (the Now card)
```

- **Analytics Engine** takes every ping and pulse as it comes, so the
  database is not written per device. Datasets: `laisiangtho_beta`,
  `laisiangtho_live` (`laisiangtho_local` for `wrangler dev`). Another
  project on the same Cloudflare account uses datasets of its own name; they
  never mix.
- **The rollup** works out the day's totals once an hour (and yesterday's
  again in the first three hours after midnight UTC) and writes to
  `usage_daily` only the totals that grew: a few hundred rows a day, however
  many devices. A total is never lowered. An admin can run it at once from
  the Now card (Work out totals, `POST /api/stats/rollup`). Its last run,
  and any failure, is kept in `usage_rollups` and shown at the Overview's
  foot.
- **The Now card** asks `GET /api/live` every 30 seconds while the Overview
  is open: sittings per minute, reading now (a pulse in the last three
  minutes), the last 30 minutes, by country, platform, version and view.

## Setting it up

In wrangler.toml, per environment: the `USAGE` dataset binding,
`USAGE_DATASET`, the `RATE_PULSE` limit and the hourly trigger. On the
Worker, two secrets, for reading back with the SQL API:

```
npx wrangler secret put CF_ACCOUNT_ID --env beta
npx wrangler secret put CF_ANALYTICS_TOKEN --env beta
```

`CF_ANALYTICS_TOKEN` is an API token with one permission, Account ›
Account Analytics › Read, on the one account. Without the secrets the
rollup and the Now card say so; the counts are still written.

Migration `0004_usage_by_site.sql` adds `usage_daily` (copying the counts
in `daily_counts`, which came through the beta Worker) and `usage_rollups`;
`0005_usage_city.sql` lets `usage_daily` keep cities.
`daily_counts` stays until master runs this code, so a Worker still on the
older code keeps working.

## Limits

Analytics Engine, Workers Free: 100,000 data points written and 10,000 read
queries a day; data kept three months. At about 1,500 devices in front some
15 minutes a day, the pulses are some 22,500 points a day. The rollup reads
the day's pings one by one and refuses past 100,000 in a day, which would
need it done another way.
