#!/usr/bin/env node
/**
 * Gather what `tauri build` made for one system into release/, under the names
 * a release has always used: LaiSiangtho.<os>.<arch>.<ext>, with no spaces
 * (GitHub renames an asset that has them) and no version (the version is the
 * release's tag; a name without it stays the same from release to release, so
 * releases/latest/download/LaiSiangtho.win.x64.exe always fetches the newest).
 *
 * The updater's signature of each self-updating bundle (.sig) comes along
 * under the bundle's new name: a signature covers the bytes, not the name.
 *
 * Every expected bundle must be there: a format that silently failed to build
 * would otherwise be a release with a download missing.
 *
 *   node scripts/collect-bundles.mjs --os linux                 # dry run: what would be copied
 *   node scripts/collect-bundles.mjs --os linux --apply
 *   node scripts/collect-bundles.mjs --os mac --from targets/tauri/src-tauri/target/universal-apple-darwin/release/bundle --apply
 *
 * Node standard library only.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/**
 * What each system's build leaves, by folder under bundle/ and file ending,
 * and the name it is published under. `signed`: the updater installs it, so
 * its .sig goes too.
 */
export const BUNDLES = Object.freeze({
  linux: [
    { dir: 'appimage', ends: '.AppImage', name: 'LaiSiangtho.linux.x64.AppImage', signed: true },
    { dir: 'deb', ends: '.deb', name: 'LaiSiangtho.linux.x64.deb' },
    { dir: 'rpm', ends: '.rpm', name: 'LaiSiangtho.linux.x64.rpm' },
  ],
  win: [
    { dir: 'nsis', ends: '-setup.exe', name: 'LaiSiangtho.win.x64.exe', signed: true },
  ],
  mac: [
    { dir: 'dmg', ends: '.dmg', name: 'LaiSiangtho.mac.universal.dmg' },
    { dir: 'macos', ends: '.app.tar.gz', name: 'LaiSiangtho.mac.universal.app.tar.gz', signed: true },
  ],
});

/**
 * @param {{ os: string, from: string, to: string, apply?: boolean }} options
 * @returns {{ from: string, to: string }[]} what was (or would be) copied
 */
export function collect({ os, from, to, apply = false }) {
  const wanted = BUNDLES[os];
  if (!wanted) throw new Error(`unknown --os ${os} (expected ${Object.keys(BUNDLES).join(', ')})`);
  const copies = [];
  const missing = [];
  for (const bundle of wanted) {
    const dir = join(from, bundle.dir);
    const found = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(bundle.ends)) : [];
    if (found.length !== 1) {
      missing.push(`${bundle.dir}/*${bundle.ends}: ${found.length ? `${found.length} candidates (${found.join(', ')})` : 'none'}`);
      continue;
    }
    copies.push({ from: join(dir, found[0]), to: join(to, bundle.name) });
    if (bundle.signed) {
      const sig = join(dir, `${found[0]}.sig`);
      if (!existsSync(sig)) missing.push(`${bundle.dir}/${found[0]}.sig: none (is TAURI_SIGNING_PRIVATE_KEY set?)`);
      else copies.push({ from: sig, to: join(to, `${bundle.name}.sig`) });
    }
  }
  if (missing.length) throw new Error(`in ${from}, expected exactly one of each:\n  ${missing.join('\n  ')}`);
  if (apply) {
    mkdirSync(to, { recursive: true });
    for (const copy of copies) copyFileSync(copy.from, copy.to);
  }
  return copies;
}

function main() {
  const { values } = parseArgs({
    options: {
      os: { type: 'string' },
      from: { type: 'string', default: resolve(ROOT, 'targets/tauri/src-tauri/target/release/bundle') },
      to: { type: 'string', default: resolve(ROOT, 'release') },
      apply: { type: 'boolean', default: false },
    },
  });
  if (!values.os) throw new Error('--os is required (linux, win or mac)');
  const copies = collect({ os: values.os, from: resolve(values.from), to: resolve(values.to), apply: values.apply });
  for (const copy of copies) console.log(`${copy.from}\n  → ${copy.to}`);
  if (!values.apply) console.log('\nDry run. Re-run with --apply to copy.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`collect-bundles: ${err.message}`);
    process.exit(1);
  }
}
