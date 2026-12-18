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
import { fromPackageVersion, packageVersion, semverOf, storeBuild } from '../scripts/version.mjs';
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
    assert.match(lib, new RegExp(`(commands|update|legacy|links)::${command}\\b`), `${command} is handled in lib.rs`);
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
  for (const plugin of ['dialog', 'fs', 'opener', 'updater', 'deep-link']) {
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

test('the store build number is the version\'s build counter', () => {
  assert.equal(storeBuild('26.12.04.200'), 200);
  assert.equal(storeBuild('27.01.01.201'), 201);
  assert.throws(() => storeBuild('26.12.04.0'), /outside 1–2100000000/);
  assert.throws(() => storeBuild('26.12.04.2100000001'), /outside 1–2100000000/);
  assert.throws(() => storeBuild('26.10.18'), /not yy\.mm\.dd\.build/);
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

  // the same answer as a typed array, a view into a larger buffer, or a list of numbers
  const list = [...new Uint8Array(buffer)];
  for (const answer of [new Uint8Array(buffer), new Uint8Array([9, ...list]).subarray(1), list]) {
    const got = unpackBytes(answer);
    assert.equal(got.type, type);
    assert.deepEqual([...got.bytes], body);
  }
  assert.throws(() => unpackBytes([0, 0, 0, 1, 300]), /not a download \(a list\)/);
  assert.throws(() => unpackBytes('PK'), /not a download \(string\)/);
  assert.throws(() => unpackBytes(null), /not a download \(null\)/);
});

test('package.json holds the version and the build, and both forms turn into each other', () => {
  assert.equal(fromPackageVersion('26.12.04+200'), '26.12.04.200');
  assert.equal(packageVersion('26.12.04.200'), '26.12.04+200');
  for (const bad of ['26.12.4', '26.12.04', '26.12.04+0', '26.12.04.200', '1.2.3+4']) {
    assert.throws(() => fromPackageVersion(bad), /is not yy\.mm\.dd\+build/, bad);
  }
});

test('every capability file is one the app loads', () => {
  // tauri.conf.json names the capabilities it takes; a file left out grants
  // nothing, and the page learns of it on a phone ("not allowed by ACL").
  const listed = JSON.parse(read(`${SRC}/tauri.conf.json`)).app.security.capabilities;
  const files = readdirSync(root(`${SRC}/capabilities`)).map((file) => JSON.parse(read(`${SRC}/capabilities/${file}`)).identifier);
  assert.deepEqual([...listed].sort(), files.sort());
});
