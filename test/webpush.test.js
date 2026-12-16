/**
 * Web Push encryption and signing (worker/lib/webpush.js), checked from the
 * other side: a "browser" made here decrypts what the Worker sends, as RFC
 * 8291 says a browser does, and the VAPID signature verifies with the site's
 * public key.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { encrypt, fromB64url, pushConfigured, sendPush, toB64url, vapidHeader } from '../worker/lib/webpush.js';

const enc = new TextEncoder();

async function browser() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const p256dh = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { pair, auth, keys: { p256dh: toB64url(p256dh), auth: toB64url(auth) }, p256dh };
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** What a browser does with a push it receives (RFC 8291 §3, read the other way). */
async function decrypt(body, who) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  assert.equal(rs, 4096);
  const theirs = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, who.pair.privateKey, 256));
  const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...who.p256dh, ...asPublic]);
  const ikm = await hkdf(who.auth, shared, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, sealed));
  assert.equal(plain.at(-1), 2, 'the last record');
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function siteKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { env: { VAPID_PUBLIC_KEY: toB64url(pub), VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:owner@example.com' }, pair };
}

test('a message encrypted for a browser is read by that browser, and by no other', async () => {
  const who = await browser();
  const body = await encrypt('{"title":"Cing replied"}', who.keys);
  assert.equal(await decrypt(body, who), '{"title":"Cing replied"}');
  const other = await browser();
  await assert.rejects(decrypt(body, { ...other, p256dh: who.p256dh }), 'another browser cannot');
  await assert.rejects(encrypt('x', { p256dh: 'AAAA', auth: who.keys.auth }), /P-256/);
});

test('VAPID: a JWT for the push service, signed with the site key', async () => {
  const { env, pair } = await siteKeys();
  assert.equal(pushConfigured(env), true);
  assert.equal(pushConfigured({ ...env, VAPID_PRIVATE_KEY: undefined }), false);
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', env, 1_800_000_000);
  const [, t, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, env.VAPID_PUBLIC_KEY);
  const [head, claims, sig] = t.split('.');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(fromB64url(claims))), { aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 43200, sub: 'mailto:owner@example.com' });
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromB64url(sig), enc.encode(`${head}.${claims}`));
  assert.equal(ok, true);
});

test('sendPush: the request a push service is sent', async () => {
  const { env } = await siteKeys();
  const who = await browser();
  let seen = null;
  const status = await sendPush({ endpoint: 'https://push.example.net/x/1', ...who.keys }, { title: 'Today: Psalm 3' }, env,
    { ttl: 600, urgency: 'low', topic: 'reading', fetch: async (url, init) => { seen = { url, init }; return new Response(null, { status: 201 }); } });
  assert.equal(status, 201);
  assert.equal(seen.url, 'https://push.example.net/x/1');
  assert.equal(seen.init.headers['content-encoding'], 'aes128gcm');
  assert.deepEqual([seen.init.headers.ttl, seen.init.headers.urgency, seen.init.headers.topic], ['600', 'low', 'reading']);
  assert.match(seen.init.headers.authorization, /^vapid t=/);
  assert.equal(JSON.parse(await decrypt(seen.init.body, who)).title, 'Today: Psalm 3');
  await assert.rejects(sendPush({ endpoint: 'http://push.example.net/x', ...who.keys }, {}, env), /https/);
});
