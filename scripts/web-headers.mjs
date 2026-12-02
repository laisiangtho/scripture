#!/usr/bin/env node
/**
 * The response headers of the website's files, written into the build as
 * dist/web/_headers, which Cloudflare's static assets apply (the Worker does
 * not run for files: wrangler.toml, run_worker_first).
 *
 *   node scripts/web-headers.mjs --env beta     # prints what it would write
 *   node scripts/web-headers.mjs --env beta --apply
 *
 * Every file: no type sniffing, no framing by other sites, the referrer kept
 * to the origin across sites. The content policy itself is in the page
 * (targets/csp.js). Beta adds noindex, so search engines leave it out.
 * The page and the service worker are checked on every visit; the hashed
 * files under /assets/ never change and are kept for a year.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ENVS = ['beta', 'live'];

/** The _headers text for one environment. */
export function headersFor(env) {
  if (!ENVS.includes(env)) throw new Error(`web-headers: unknown --env ${env}; one of ${ENVS.join(', ')}`);
  const every = [
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy: camera=(), microphone=(), geolocation=()',
    ...(env === 'beta' ? ['X-Robots-Tag: noindex'] : []),
  ];
  const block = (path, lines) => [path, ...lines.map((l) => `  ${l}`)].join('\n');
  return [
    block('/*', every),
    block('/', ['Cache-Control: no-cache']),
    block('/index.html', ['Cache-Control: no-cache']),
    block('/sw.js', ['Cache-Control: no-cache']),
    block('/assets/*', ['Cache-Control: public, max-age=31536000, immutable']),
  ].join('\n\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--env');
  const env = at >= 0 ? args[at + 1] : undefined;
  if (!env) throw new Error('web-headers: --env beta|live is required');
  const text = headersFor(env);
  const out = resolve(import.meta.dirname, '../dist/web/_headers');
  if (!args.includes('--apply')) {
    process.stdout.write(`Would write ${out}:\n\n${text}\n(dry run; --apply writes it)\n`);
  } else {
    if (!existsSync(resolve(out, '..', 'index.html'))) throw new Error('web-headers: dist/web has no index.html; run npm run build first');
    writeFileSync(out, text);
    process.stdout.write(`Wrote ${out}\n`);
  }
}
