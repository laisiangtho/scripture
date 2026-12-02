#!/usr/bin/env node
/**
 * The desktop updater's manifest, latest.json: published on every release, and
 * read by installed copies at releases/latest/download/latest.json
 * (tauri.conf.json, plugins.updater.endpoints).
 *
 * It names the version and, for each system that installs updates itself, the
 * download and its signature (made with the release's private key while the
 * bundles were built). The version carries the build of the day in semver's
 * build metadata — 26.10.18.2 is "26.10.18+2" — because the updater reads
 * semver, and the app compares that build too (src-tauri/src/update.rs).
 *
 *   node scripts/updater-manifest.mjs --dir release --version 26.10.18.2 --tag v26.10.18.2            # prints it
 *   node scripts/updater-manifest.mjs --dir release --version 26.10.18.2 --tag v26.10.18.2 --apply    # writes release/latest.json
 *
 * Every signature must be there: a manifest that left a system out would
 * leave that system's readers on the old version without a word.
 *
 * Node standard library only.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { BUNDLES } from './collect-bundles.mjs';
import { releaseSemver } from './version.mjs';

export { releaseSemver };

/** The updater's platform keys, and which published bundle each one installs. */
export const PLATFORMS = Object.freeze({
  'linux-x86_64': BUNDLES.linux.find((b) => b.signed).name,
  'windows-x86_64': BUNDLES.win.find((b) => b.signed).name,
  // One universal .app serves both kinds of Mac.
  'darwin-aarch64': BUNDLES.mac.find((b) => b.signed).name,
  'darwin-x86_64': BUNDLES.mac.find((b) => b.signed).name,
});

/**
 * @param {{ dir: string, version: string, tag: string, repo: string, date?: Date, notes?: string }} options
 */
export function manifest({ dir, version, tag, repo, date = new Date(), notes = '' }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`repo ${repo} is not owner/name`);
  const platforms = {};
  const missing = [];
  for (const [platform, file] of Object.entries(PLATFORMS)) {
    const sig = join(dir, `${file}.sig`);
    if (!existsSync(sig)) { missing.push(`${file}.sig (${platform})`); continue; }
    platforms[platform] = {
      signature: readFileSync(sig, 'utf8').trim(),
      url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${file}`,
    };
  }
  if (missing.length) throw new Error(`in ${dir}, no signature for:\n  ${[...new Set(missing)].join('\n  ')}`);
  return { version: releaseSemver(version), notes, pub_date: date.toISOString(), platforms };
}

function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string', default: 'release' },
      version: { type: 'string' },
      tag: { type: 'string' },
      repo: { type: 'string', default: process.env.GITHUB_REPOSITORY ?? 'laisiangtho/scripture' },
      notes: { type: 'string', default: '' },
      apply: { type: 'boolean', default: false },
    },
  });
  if (!values.version || !values.tag) throw new Error('--version and --tag are required');
  const out = manifest({ ...values, dir: resolve(values.dir) });
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (!values.apply) { process.stdout.write(text); console.error('\nDry run. Re-run with --apply to write latest.json.'); return; }
  writeFileSync(join(resolve(values.dir), 'latest.json'), text);
  console.log(`wrote ${join(values.dir, 'latest.json')} for ${out.version}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`updater-manifest: ${err.message}`);
    process.exit(1);
  }
}
