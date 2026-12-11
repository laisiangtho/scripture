#!/usr/bin/env node
/**
 * Version stamping: the app's version is a date plus the build number —
 * 26.12.04.200 is build 200, made on 4 December 2026. The build number is one
 * counter for every target (web, desktop, Android, iOS): it goes up by one
 * with every stamp and never starts again, whatever the date.
 *
 * package.json is the source. Its "version" holds both, as MyOrdbok's does:
 *
 *   package.json              "version": "26.12.04+200"  (date + build)
 *
 * and the stamp writes what the builds read from it, never the other way:
 *
 *   app/version.js            VERSION = '26.12.04.200', what the app shows
 *                             and what the desktop updater compares (the
 *                             shell reads it at build time, src-tauri/build.rs)
 *   tauri.conf.json           version 26.12.4 (installers want semver);
 *                             bundle.android.versionCode and
 *                             bundle.iOS.bundleVersion 200, the build
 *                             number, which the stores require to grow with
 *                             every upload
 *
 * `--sync` writes those two again from package.json as it stands, for a
 * version put there by hand.
 *
 *   node scripts/version.mjs            # report the current and next version
 *   node scripts/version.mjs --apply    # stamp today's date, the next build number
 *   node scripts/version.mjs --apply --build 200   # or a higher number of choice
 *   node scripts/version.mjs --apply --date 26.12.05   # that date, not today's
 *   node scripts/version.mjs --sync                # the derived files, from package.json
 *
 * Node standard library only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = {
  version: resolve(ROOT, 'app/version.js'),
  pkg: resolve(ROOT, 'package.json'),
  tauri: resolve(ROOT, 'targets/tauri/src-tauri/tauri.conf.json'),
};

/** Android's versionCode may not pass this; iOS takes any such integer too. */
const HIGHEST_BUILD = 2_100_000_000;

/**
 * The store build number of yy.mm.dd.build: its last part, the build counter
 * (Android's versionCode, iOS's build).
 *
 * @param {string} version yy.mm.dd.build
 */
export function storeBuild(version) {
  const parts = String(version).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`storeBuild: ${version} is not yy.mm.dd.build`);
  }
  const build = parts[3];
  if (build < 1 || build > HIGHEST_BUILD) throw new Error(`storeBuild: build ${build} of ${version} is outside 1–${HIGHEST_BUILD}`);
  return build;
}

/**
 * yy.mm.dd.build as semver with the build number in its build metadata:
 * 26.12.04.200 → 26.12.4+200. What the updater's manifest names, and the version
 * of the Linux packages, where dpkg and rpm order 26.12.4+201 after 26.12.4+200
 * (and after 26.12.4), so a second build of a day installs as an upgrade.
 */
export function releaseSemver(version) {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})\.(\d+)$/.exec(String(version));
  if (!m) throw new Error(`version ${version} is not yy.mm.dd.build`);
  return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}+${Number(m[4])}`;
}

/** semver of yy.mm.dd.build: 26.09.23.5 → 26.9.23. */
export function semverOf(version) {
  return String(version).split('.').slice(0, 3).map(Number).join('.');
}

/** package.json's form of yy.mm.dd.build: 26.12.04.200 → 26.12.04+200. */
export function packageVersion(version) {
  const m = /^(\d{2}\.\d{2}\.\d{2})\.(\d+)$/.exec(String(version));
  if (!m) throw new Error(`version ${version} is not yy.mm.dd.build`);
  return `${m[1]}+${Number(m[2])}`;
}

/** yy.mm.dd.build from package.json's form: 26.12.04+200 → 26.12.04.200. */
export function fromPackageVersion(text) {
  const m = /^(\d{2}\.\d{2}\.\d{2})\+([1-9]\d*)$/.exec(String(text));
  if (!m) throw new Error(`package.json version "${text}" is not yy.mm.dd+build (as 26.12.04+200)`);
  return `${m[1]}.${m[2]}`;
}

/** The version the repository is at: package.json's, as yy.mm.dd.build. */
export function currentVersion(root = ROOT) {
  return fromPackageVersion(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version);
}

function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false }, sync: { type: 'boolean', default: false }, build: { type: 'string' }, date: { type: 'string' } } });
  if (values.sync && (values.apply || values.build !== undefined || values.date !== undefined)) throw new Error('--sync writes the derived files from package.json as it stands; it takes no --apply, --build or --date');

  const pkg = JSON.parse(readFileSync(files.pkg, 'utf8'));
  const current = fromPackageVersion(pkg.version);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  let today = `${pad(now.getFullYear() % 100)}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
  // A date of choice: a store takes a build number once per version, so a
  // version already used there with a higher number needs another date.
  if (values.date !== undefined) {
    const [, mm, dd] = /^\d{2}\.(\d{2})\.(\d{2})$/.exec(values.date) ?? [];
    if (!mm || +mm < 1 || +mm > 12 || +dd < 1 || +dd > 31) throw new Error(`--date ${values.date} is not yy.mm.dd (as 26.12.05)`);
    if (values.date < current.slice(0, 8)) throw new Error(`--date ${values.date} is before the current version's date, ${current.slice(0, 8)}`);
    today = values.date;
  }

  // One counter, never reset: a store accepts a build number once, and only
  // a higher one after it.
  const last = Number(current.split('.')[3]);
  let build = last + 1;
  if (values.build !== undefined) {
    build = Number(values.build);
    if (!Number.isInteger(build) || build <= last) throw new Error(`--build ${values.build} is not a whole number above the current build, ${last}`);
  }
  const next = values.sync ? current : `${today}.${build}`;
  const semver = semverOf(next);
  const store = storeBuild(next); // refuses a build number the stores cannot take

  if (!values.apply && !values.sync) {
    console.log(`current ${packageVersion(current)}\nnext    ${packageVersion(next)}  (the app shows ${next}; installers ${semver}; store build ${store})\n\nDry run. Re-run with --apply to stamp.`);
    return;
  }

  // Read and checked before anything is written, so a failure leaves every
  // file as it was.
  const tauri = JSON.parse(readFileSync(files.tauri, 'utf8'));
  if (!tauri.bundle?.android || !tauri.bundle?.iOS) {
    throw new Error('tauri.conf.json has no bundle.android or bundle.iOS; nothing was stamped');
  }

  tauri.version = semver;
  tauri.bundle.android.versionCode = store;
  tauri.bundle.iOS.bundleVersion = String(store);
  pkg.version = packageVersion(next);

  if (!values.sync) writeFileSync(files.pkg, `${JSON.stringify(pkg, null, 2)}\n`);
  // --sync keeps the time of the stamp: the files then change only when the
  // version did.
  const was = readFileSync(files.version, 'utf8');
  const builtAt = values.sync && was.includes(`VERSION = '${next}'`) ? /BUILT_AT = '([^']+)'/.exec(was)?.[1] ?? now.toISOString() : now.toISOString();
  writeFileSync(files.version, `/**
 * Version, written by scripts/version.mjs from package.json, the source.
 * Do not edit by hand.
 *
 * VERSION is yy.mm.dd.build — the date of the build, and the build number,
 * one counter for every target that never starts again.
 */

export const VERSION = '${next}';
export const BUILT_AT = '${builtAt}';
`);
  writeFileSync(files.tauri, `${JSON.stringify(tauri, null, 2)}\n`);

  console.log(`${values.sync ? 'synced ' : 'stamped'} ${pkg.version} (the app shows ${next}; installers ${semver}; store build ${store})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`version: ${err.message}`);
    process.exit(1);
  }
}
