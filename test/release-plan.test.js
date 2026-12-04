/**
 * The release plan: which commit messages release what, and that a version
 * stamped in one file but not the others is refused.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { plan as planIn, stampedVersion, targetFromMessage, updaterKey } from '../scripts/release-plan.mjs';
import { root } from './helpers.js';

test('release target is read from the first line of the message', () => {
  assert.equal(targetFromMessage('release:web'), 'web');
  assert.equal(targetFromMessage('release:desktop fix the picker'), 'desktop');
  assert.equal(targetFromMessage('release:all: 26.09.29.9\n\nlonger body'), 'all');
  assert.equal(targetFromMessage('  release:web  \nrelease:desktop'), 'web');
});

test('anything else is refused with the reason', () => {
  assert.throws(() => targetFromMessage('fix: release:web later'), /not a release commit/);
  assert.throws(() => targetFromMessage('feat: body\nrelease:web'), /not a release commit/);
  assert.throws(() => targetFromMessage('release:webby'), /unknown release target/);
  assert.throws(() => targetFromMessage('release:android'), /unknown release target/);
  assert.throws(() => targetFromMessage('release:mobile first Android build'), /made by the App workflow/);
  assert.throws(() => targetFromMessage('release:'), /unknown release target/);
  assert.throws(() => targetFromMessage(undefined), /not a release commit/);
});

test('the plan names its targets and the tag the update check will read', () => {
  // With a real updater key in place, as a desktop release requires.
  const root = withTauri((c) => { c.plugins.updater.pubkey = KEY; });
  const plan = (options) => planIn({ ...options, root });
  const version = stampedVersion(root);
  const semver = version.replace(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, y, m, d, b) => `${+y}.${+m}.${+d}+${+b}`);
  const only = (target) => ({ web: false, desktop: false, [target]: true, version, tag: `v${version}`, semver });
  assert.deepEqual(plan({ target: 'web' }), only('web'));
  assert.deepEqual(plan({ target: 'desktop' }), only('desktop'));
  assert.throws(() => plan({ target: 'mobile' }), /made by the App workflow/);
  assert.deepEqual(plan({ target: 'all' }), { web: true, desktop: true, version, tag: `v${version}`, semver });
  assert.throws(() => plan({ target: 'ios' }), /unknown release target/);
});

const TAURI = 'targets/tauri/src-tauri/tauri.conf.json';

function copy() {
  const dir = mkdtempSync(join(tmpdir(), 'release-plan-'));
  for (const f of ['app/version.js', 'package.json', TAURI]) {
    cpSync(root(f), join(dir, f), { recursive: true });
  }
  return dir;
}

/** A copy of the stamped files with one value of tauri.conf.json changed. */
function withTauri(change) {
  const dir = copy();
  const path = join(dir, TAURI);
  const conf = JSON.parse(readFileSync(path, 'utf8'));
  change(conf);
  writeFileSync(path, JSON.stringify(conf));
  return dir;
}

test('a stamp the files disagree about is refused', () => {
  const pkgDir = copy();
  const pkgPath = join(pkgDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  writeFileSync(pkgPath, JSON.stringify({ ...pkg, version: '1.2.3' }));
  assert.throws(() => stampedVersion(pkgDir), /package\.json version "1\.2\.3" is not yy\.mm\.dd\+build/);
  // package.json is the source: a version moved on there and not written
  // to the files made from it is refused, naming the command.
  writeFileSync(pkgPath, JSON.stringify({ ...pkg, version: '27.01.01+9999' }));
  assert.throws(() => stampedVersion(pkgDir), /app\/version\.js is .* but package\.json is 27\.01\.01\+9999 .*version\.mjs --sync/);

  assert.throws(() => stampedVersion(withTauri((c) => { c.version = '9.9.9'; })), /tauri\.conf\.json version is "9\.9\.9"/);
  assert.throws(() => stampedVersion(withTauri((c) => { c.bundle.android.versionCode = 1; })), /versionCode is 1/);
  assert.throws(() => stampedVersion(withTauri((c) => { c.bundle.iOS.bundleVersion = '1'; })), /bundleVersion is "1"/);
});

/** The shape of a key `tauri signer generate` writes (not a real key). */
const KEY = Buffer.from('untrusted comment: minisign public key: 0000000000000000\nRWQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n').toString('base64');

test('a desktop release is refused until the updater has a real public key', () => {
  const placeholder = copy();
  assert.throws(() => planIn({ target: 'desktop', root: placeholder }), /not a public key from `tauri signer generate`/);
  assert.throws(() => planIn({ target: 'all', root: placeholder }), /TAURI_SIGNING_PRIVATE_KEY/);
  assert.equal(planIn({ target: 'web', root: placeholder }).web, true, 'a web release needs no key');
  assert.equal(updaterKey(withTauri((c) => { c.plugins.updater.pubkey = KEY; })), KEY);
});
