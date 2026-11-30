#!/usr/bin/env node
/**
 * Version stamping: the app's version is a date plus a build number for that
 * day — 26.09.23.5 means the fifth build on 23 September 2026.
 *
 * Where it goes:
 *
 *   app/version.js            VERSION = '26.09.23.5', what the app shows and
 *                             what the desktop updater compares (the shell
 *                             reads it at build time, src-tauri/build.rs)
 *   package.json              version 26.9.23 (npm wants semver)
 *   tauri.conf.json           version 26.9.23 (installers want semver);
 *                             bundle.android.versionCode and
 *                             bundle.iOS.bundleVersion 26092305 (yymmddbb),
 *                             which the stores require to grow with every
 *                             upload, the build of the day included
 *
 *   node scripts/version.mjs            # report the current and next version
 *   node scripts/version.mjs --apply    # stamp today's date, next build number
 *   node scripts/version.mjs --apply --build 3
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

/**
 * The store build number for yy.mm.dd.build: yymmddbb as one integer, which
 * grows with the date and with the build of the day. Two digits for the build:
 * a hundredth build in a day is refused rather than wrapped into the next day.
 *
 * @param {string} version yy.mm.dd.build
 */
export function storeBuild(version) {
  const parts = String(version).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`storeBuild: ${version} is not yy.mm.dd.build`);
  }
  const [y, m, d, b] = parts;
  if (b < 1 || b > 99) throw new Error(`storeBuild: build ${b} of ${version} is outside 1–99`);
  return ((y * 100 + m) * 100 + d) * 100 + b;
}

/**
 * yy.mm.dd.build as semver with the build of the day in its build metadata:
 * 26.10.18.2 → 26.10.18+2. What the updater's manifest names, and the version
 * of the Linux packages, where dpkg and rpm order 26.10.18+2 after 26.10.18+1
 * (and after 26.10.18), so a second build of a day installs as an upgrade.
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

function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false }, build: { type: 'string' } } });

  const current = /VERSION = '([\d.]+)'/.exec(readFileSync(files.version, 'utf8'))?.[1] ?? '';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${pad(now.getFullYear() % 100)}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;

  let build = Number(values.build ?? NaN);
  if (!Number.isInteger(build) || build < 1) {
    const [y, m, d, n] = current.split('.');
    build = `${y}.${m}.${d}` === today ? Number(n) + 1 : 1;
  }
  const next = `${today}.${build}`;
  const semver = semverOf(next);
  const store = storeBuild(next); // refuses a build number the stores cannot take

  if (!values.apply) {
    console.log(`current ${current}\nnext    ${next}  (semver ${semver}, store build ${store})\n\nDry run. Re-run with --apply to stamp.`);
    return;
  }

  // Read and checked before anything is written, so a failure leaves every
  // file as it was.
  const tauri = JSON.parse(readFileSync(files.tauri, 'utf8'));
  if (!tauri.bundle?.android || !tauri.bundle?.iOS) {
    throw new Error('tauri.conf.json has no bundle.android or bundle.iOS; nothing was stamped');
  }
  const pkg = JSON.parse(readFileSync(files.pkg, 'utf8'));

  tauri.version = semver;
  tauri.bundle.android.versionCode = store;
  tauri.bundle.iOS.bundleVersion = String(store);
  pkg.version = semver;

  writeFileSync(files.version, `/**
 * Version, stamped by scripts/version.mjs. Do not edit by hand.
 *
 * VERSION is yy.mm.dd.build — the date of the build and its number that day.
 */

export const VERSION = '${next}';
export const BUILT_AT = '${now.toISOString()}';
`);
  writeFileSync(files.pkg, `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(files.tauri, `${JSON.stringify(tauri, null, 2)}\n`);

  console.log(`stamped ${next} (semver ${semver}, store build ${store})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`version: ${err.message}`);
    process.exit(1);
  }
}
