/**
 * Web Push from the Worker, with nothing but WebCrypto: a message encrypted
 * for one browser's subscription (RFC 8291, aes128gcm, RFC 8188), sent with a
 * VAPID signature (RFC 8292) that says it comes from this site.
 *
 * The site's keys are Worker secrets, set by the owner (docs/notifications.md):
 *
 *   VAPID_PUBLIC_KEY   the public key, base64url, 65 bytes (uncompressed P-256 point)
 *   VAPID_PRIVATE_KEY  the private key, base64url, 32 bytes
 *   VAPID_SUBJECT      who to write to about the pushes: mailto:… or https://…
 *
 * scripts/vapid.mjs makes a pair. Without them push is not offered, and the
 * notifications are kept in the app's own list only.
 */

const enc = new TextEncoder();

/** @param {string} text */
export function fromB64url(text) {
  const b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** @param {ArrayBuffer|Uint8Array} bytes */
export function toB64url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const b of view) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Whether the site has its keys. @param {Record<string, unknown>} env */
export function pushConfigured(env) {
  return typeof env.VAPID_PUBLIC_KEY === 'string' && typeof env.VAPID_PRIVATE_KEY === 'string' && typeof env.VAPID_SUBJECT === 'string'
    && fromB64url(env.VAPID_PUBLIC_KEY).length === 65 && fromB64url(env.VAPID_PRIVATE_KEY).length === 32;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/**
 * The message, encrypted for one subscription: the body of the push request.
 * @param {string|Uint8Array} payload @param {{ p256dh: string, auth: string }} keys
 * @param {{ salt?: Uint8Array, local?: CryptoKeyPair }} [fixed]  for tests only
 */
export async function encrypt(payload, keys, fixed = {}) {
  const uaPublic = fromB64url(keys.p256dh);
  const authSecret = fromB64url(keys.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('webpush: the subscription’s keys are not P-256 and 16 bytes');
  const local = fixed.local ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const theirs = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, local.privateKey, 256));
  // RFC 8291 §3.4: the input key material, from the shared secret and the auth secret.
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const text = typeof payload === 'string' ? enc.encode(payload) : payload;
  // One record: the text, then the delimiter of the last record.
  const plain = concat(text, new Uint8Array([2]));
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  // RFC 8188 header: salt, record size, the key id's length and the key id (our public key).
  const rs = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/**
 * The Authorization header: a JWT for the push service's origin, signed with
 * the site's private key, and the public key beside it.
 * @param {string} endpoint @param {Record<string, string>} env @param {number} [now] seconds
 */
export async function vapidHeader(endpoint, env, now = Math.floor(Date.now() / 1000)) {
  const pub = fromB64url(env.VAPID_PUBLIC_KEY);
  const jwk = {
    kty: 'EC', crv: 'P-256', ext: true,
    x: toB64url(pub.slice(1, 33)), y: toB64url(pub.slice(33, 65)), d: env.VAPID_PRIVATE_KEY,
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => toB64url(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${toB64url(signature)}, k=${env.VAPID_PUBLIC_KEY}`;
}

/**
 * Sends one message to one subscription. Resolves with the push service's
 * status: 201 sent; 404 or 410 the subscription is gone (forget it).
 * @param {{ endpoint: string, p256dh: string, auth: string }} sub
 * @param {object} message  what the app's service worker shows
 * @param {Record<string, string>} env
 * @param {{ ttl?: number, urgency?: 'low'|'normal'|'high', topic?: string, fetch?: typeof fetch }} [options]
 */
export async function sendPush(sub, message, env, options = {}) {
  const url = new URL(sub.endpoint);
  if (url.protocol !== 'https:') throw new Error('webpush: an endpoint is https');
  const body = await encrypt(JSON.stringify(message), { p256dh: sub.p256dh, auth: sub.auth });
  const headers = {
    authorization: await vapidHeader(sub.endpoint, env),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(options.ttl ?? 24 * 3600),
    urgency: options.urgency ?? 'normal',
    ...(options.topic ? { topic: options.topic } : {}),
  };
  const answer = await (options.fetch ?? fetch)(sub.endpoint, { method: 'POST', headers, body });
  return answer.status;
}
