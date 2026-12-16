#!/usr/bin/env node
/**
 * Makes the site's key pair for Web Push (VAPID, RFC 8292), for the
 * notifications sent to browsers (worker/lib/webpush.js,
 * docs/notifications.md). Prints them; sets nothing.
 *
 *   node scripts/vapid.mjs
 *
 * Then, in Cloudflare → Workers → laisiangtho-beta and laisiangtho-live →
 * Settings → Variables and Secrets:
 *
 *   VAPID_PRIVATE_KEY   Secret   the private key printed
 *   VAPID_PUBLIC_KEY    Text     the public key printed
 *   VAPID_SUBJECT       Text     mailto: an address that answers about the pushes
 *
 * The same pair on both: beta and live share the database, so the same
 * browsers. A new pair stops every browser's subscription: each must turn
 * notifications on again. Keep the private key nowhere else.
 */
import { webcrypto } from 'node:crypto';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
const pub = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
process.stdout.write([
  'Web Push keys for this site (set them as docs/notifications.md says; keep the private key secret):',
  '',
  `VAPID_PUBLIC_KEY=${b64url(pub)}`,
  `VAPID_PRIVATE_KEY=${jwk.d}`,
  'VAPID_SUBJECT=mailto:you@example.com',
  '',
].join('\n'));
