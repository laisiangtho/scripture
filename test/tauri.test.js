/**
 * The Tauri app's configuration, held to what the rest of the repository
 * says: the page's content policy is the web build's, every command the page
 * is granted exists and every command exists in all three places it is
 * named, the store build numbers grow with the version, and the shell's
 * download answer is taken apart correctly.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { basePolicy } from '../targets/csp.js';
import { unpackBytes } from '../targets/tauri/platform.js';
import { semverOf, storeBuild } from '../scripts/version.mjs';
import { root } from './helpers.js';

const SRC = 'targets/tauri/src-tauri';
const conf = JSON.parse(readFileSync(root(`${SRC}/tauri.conf.json`), 'utf8'));
const read = (path) => readFileSync(root(path), 'utf8');

test('the app\'s content policy is the web build\'s', () => {
  const policy = Object.fromEntries(Object.entries(basePolicy).map(([key, values]) => [key, values.join(' ')]));
  assert.deepEqual(conf.app.security.csp, policy);
});

test('every command is named in build.rs, handled in lib.rs, and granted only as a known permission', () => {
  const build = read(`${SRC}/build.rs`);
  const lib = read(`${SRC}/src/lib.rs`);
  const listed = [...build.slice(build.indexOf('.commands(&[')).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(listed.length > 0, 'build.rs lists the commands');
  for (const command of listed) {
    assert.match(lib, new RegExp(`(commands|update)::${command}\\b`), `${command} is handled in lib.rs`);
  }

  const known = new Set(listed.map((c) => `allow-${c.replaceAll('_', '-')}`));
  const granted = readdirSync(root(`${SRC}/capabilities`)).flatMap((file) => {
    const capability = JSON.parse(read(`${SRC}/capabilities/${file}`));
    assert.deepEqual(capability.windows, ['main'], `${file} is for the app's own window only`);
    assert.equal(capability.remote, undefined, `${file} grants nothing to a remote page`);
    return capability.permissions;
  });
  for (const permission of granted) {
    if (permission.includes(':')) continue; // core: and plugin permissions, checked by the Tauri build itself
    assert.ok(known.has(permission), `${permission} names a command in build.rs`);
  }
  // The plugins the shell uses from Rust are not the page's to call.
  for (const plugin of ['dialog', 'fs', 'opener', 'updater']) {
    assert.ok(!granted.some((p) => p.startsWith(`${plugin}:`)), `the page is granted nothing of the ${plugin} plugin`);
  }
});

test('the Linux packages\' description names the app and the launcher entry they install', () => {
  const metainfo = read('assets/linux/org.laisiangtho.app.metainfo.xml');
  assert.equal(conf.identifier, 'org.laisiangtho.app');
  assert.match(metainfo, /<id>org\.laisiangtho\.app<\/id>/);
  // Tauri's bundler names the launcher entry "<productName>.desktop".
  assert.match(metainfo, new RegExp(`<launchable type="desktop-id">${conf.productName}\\.desktop</launchable>`));
});

test('the store builds update the existing listings; the desktop keeps its own identifier', () => {
  const store = (platform) => JSON.parse(read(`${SRC}/tauri.${platform}.conf.json`));
  assert.deepEqual(store('android'), { identifier: 'com.laisiangtho.bible' }, 'the Play listing');
  assert.equal(store('ios').identifier, 'zotune.willsol.zo.laisiangtho', 'the App Store listing');
  // The team Xcode signs for through the App Store Connect API key; no secret.
  assert.equal(store('ios').bundle.iOS.developmentTeam, 'AY23P8UZ8P');
  assert.equal(conf.identifier, 'org.laisiangtho.app');
});

test('the store build number grows with the date and with the build of the day', () => {
  assert.equal(storeBuild('26.10.18.1'), 26101801);
  assert.equal(storeBuild('26.10.18.12'), 26101812);
  assert.ok(storeBuild('26.10.18.2') > storeBuild('26.10.18.1'));
  assert.ok(storeBuild('26.10.19.1') > storeBuild('26.10.18.99'));
  assert.ok(storeBuild('27.01.01.1') > storeBuild('26.12.31.99'));
  assert.throws(() => storeBuild('26.10.18.100'), /outside 1–99/);
  assert.throws(() => storeBuild('26.10.18'), /not yy\.mm\.dd\.build/);
  assert.equal(semverOf('26.09.23.5'), '26.9.23');
});

test('the shell\'s download answer is taken apart into the body and its type', () => {
  const type = 'application/zip';
  const body = [80, 75, 3, 4, 9];
  const buffer = new ArrayBuffer(4 + type.length + body.length);
  new DataView(buffer).setUint32(0, type.length);
  new Uint8Array(buffer, 4).set(new TextEncoder().encode(type));
  new Uint8Array(buffer, 4 + type.length).set(body);
  const out = unpackBytes(buffer);
  assert.equal(out.type, type);
  assert.deepEqual([...out.bytes], body);

  const empty = new ArrayBuffer(4);
  assert.deepEqual({ type: unpackBytes(empty).type, length: unpackBytes(empty).bytes.length }, { type: '', length: 0 });
  assert.throws(() => unpackBytes(new ArrayBuffer(2)), /not a download/);
  const short = new ArrayBuffer(6);
  new DataView(short).setUint32(0, 50);
  assert.throws(() => unpackBytes(short), /cut short/);
});
