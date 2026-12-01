/**
 * The release's helpers for the Tauri builds: gathering bundles under their
 * published names, the updater's manifest, and signing the Android build —
 * each refusing, by name, what would make a release silently incomplete.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { addSigning } from '../scripts/android-signing.mjs';
import { BUNDLES, collect } from '../scripts/collect-bundles.mjs';
import { manifest, PLATFORMS, releaseSemver } from '../scripts/updater-manifest.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'release-scripts-'));

/** A bundle/ folder as `tauri build` leaves it on Linux. */
function linuxBuild({ withSig = true } = {}) {
  const dir = temp();
  const put = (path, text = 'x') => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  put('appimage/Lai Siangtho_26.10.18_amd64.AppImage');
  if (withSig) put('appimage/Lai Siangtho_26.10.18_amd64.AppImage.sig', 'SIG');
  put('deb/Lai Siangtho_26.10.18_amd64.deb');
  put('rpm/Lai Siangtho-26.10.18-1.x86_64.rpm');
  return dir;
}

test('bundles are gathered under the names a release has always used, signatures with them', () => {
  const from = linuxBuild();
  const to = temp();
  const dry = collect({ os: 'linux', from, to });
  assert.ok(!existsSync(join(to, 'LaiSiangtho.linux.x64.AppImage')), 'a dry run copies nothing');
  assert.deepEqual(dry.map((c) => c.to.slice(to.length + 1)).sort(),
    ['LaiSiangtho.linux.x64.AppImage', 'LaiSiangtho.linux.x64.AppImage.sig', 'LaiSiangtho.linux.x64.deb', 'LaiSiangtho.linux.x64.rpm']);
  collect({ os: 'linux', from, to, apply: true });
  assert.equal(readFileSync(join(to, 'LaiSiangtho.linux.x64.AppImage.sig'), 'utf8'), 'SIG');
  for (const name of Object.values(BUNDLES).flat().map((b) => b.name)) assert.doesNotMatch(name, /\s/, 'no spaces in a published name');
});

test('a missing bundle or signature is refused by name', () => {
  assert.throws(() => collect({ os: 'linux', from: linuxBuild({ withSig: false }), to: temp() }), /AppImage\.sig: none \(is TAURI_SIGNING_PRIVATE_KEY set\?\)/);
  assert.throws(() => collect({ os: 'win', from: linuxBuild(), to: temp() }), /nsis\/\*-setup\.exe: none/);
  assert.throws(() => collect({ os: 'amiga', from: temp(), to: temp() }), /unknown --os amiga/);
});

test('the manifest carries the build of the day in semver\'s build metadata', () => {
  assert.equal(releaseSemver('26.10.18.2'), '26.10.18+2');
  assert.equal(releaseSemver('26.01.05.11'), '26.1.5+11');
  assert.throws(() => releaseSemver('26.10.18'), /not yy\.mm\.dd\.build/);
});

test('the manifest names every system, with its signature and download', () => {
  const dir = temp();
  for (const file of new Set(Object.values(PLATFORMS))) writeFileSync(join(dir, `${file}.sig`), `sig of ${file}\n`);
  const out = manifest({ dir, version: '26.10.18.2', tag: 'v26.10.18.2', repo: 'laisiangtho/lab', date: new Date('2026-10-18T06:00:00Z') });
  assert.equal(out.version, '26.10.18+2');
  assert.equal(out.pub_date, '2026-10-18T06:00:00.000Z');
  assert.deepEqual(Object.keys(out.platforms).sort(), ['darwin-aarch64', 'darwin-x86_64', 'linux-x86_64', 'windows-x86_64']);
  assert.equal(out.platforms['linux-x86_64'].url, 'https://github.com/laisiangtho/lab/releases/download/v26.10.18.2/LaiSiangtho.linux.x64.AppImage');
  assert.equal(out.platforms['linux-x86_64'].signature, 'sig of LaiSiangtho.linux.x64.AppImage');
  assert.equal(out.platforms['darwin-x86_64'].url, out.platforms['darwin-aarch64'].url, 'one universal app for both kinds of Mac');
});

test('a manifest with a system left out is refused', () => {
  const dir = temp();
  writeFileSync(join(dir, 'LaiSiangtho.linux.x64.AppImage.sig'), 'x');
  assert.throws(() => manifest({ dir, version: '26.10.18.2', tag: 'v26.10.18.2', repo: 'laisiangtho/lab' }), /no signature for:[\s\S]*win\.x64\.exe\.sig/);
  assert.throws(() => manifest({ dir, version: '26.10.18.2', tag: 't', repo: 'not a repo' }), /not owner\/name/);
});

/** The part of Tauri's Android template (tauri-cli 2.12.6) the signing edit touches. */
const TEMPLATE = `android {
    compileSdk = 37
    buildTypes {
        getByName("debug") {
            isMinifyEnabled = false
        }
        getByName("release") {
            optimization {
               enable = true
            }
        }
    }
}
`;

test('the Android release build is signed from the environment, and only once', () => {
  const signed = addSigning(TEMPLATE);
  assert.match(signed, /signingConfigs \{\n {8}create\("release"\)/);
  assert.match(signed, /getByName\("release"\) \{\n {12}signingConfig = signingConfigs\.getByName\("release"\)/);
  assert.ok(signed.indexOf('signingConfigs {') < signed.indexOf('buildTypes {'), 'declared before it is used');
  for (const name of ['ANDROID_KEYSTORE_PATH', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD']) assert.match(signed, new RegExp(`need\\("${name}"\\)`));
  assert.equal(addSigning(signed), signed, 'running it twice changes nothing');
});

test('a template that has changed shape is refused, not signed halfway', () => {
  assert.throws(() => addSigning(TEMPLATE.replace('    buildTypes {', '    buildTypes{')), /expected "    buildTypes \{" once, found it 0 times/);
  assert.throws(() => addSigning(TEMPLATE.replace('getByName("debug")', 'getByName("release")')), /getByName\("release"\) \{" once, found it 2 times/);
});
