#!/usr/bin/env node
/**
 * Sign the Android release build: adds a release signing configuration to the
 * project `tauri android init` generates (src-tauri/gen/android, not kept in
 * the repository), reading the keystore from the environment at build time:
 *
 *   ANDROID_KEYSTORE_PATH   the upload keystore (.jks), decoded by CI from a secret
 *   ANDROID_KEY_ALIAS       its key's alias
 *   ANDROID_KEY_PASSWORD    the keystore's and the key's password
 *
 * Nothing secret is written into the project: the Gradle file names the
 * variables, not their values.
 *
 * Tauri's template is edited at two places, each of which must be found
 * exactly once; a template that has changed shape is an error naming the
 * place, not a build that quietly comes out unsigned.
 *
 *   node scripts/android-signing.mjs            # dry run: shows the edit
 *   node scripts/android-signing.mjs --apply
 *
 * Node standard library only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const GRADLE = resolve(ROOT, 'targets/tauri/src-tauri/gen/android/app/build.gradle.kts');
const MARK = '// lai: release signing';

const SIGNING = `    ${MARK} (scripts/android-signing.mjs)
    signingConfigs {
        create("release") {
            fun need(name: String) = System.getenv(name) ?: error("$name is not set; see scripts/android-signing.mjs")
            storeFile = file(need("ANDROID_KEYSTORE_PATH"))
            storePassword = need("ANDROID_KEY_PASSWORD")
            keyAlias = need("ANDROID_KEY_ALIAS")
            keyPassword = need("ANDROID_KEY_PASSWORD")
        }
    }
`;

/**
 * @param {string} text the generated app/build.gradle.kts
 * @returns {string} the same with the release build signed
 */
export function addSigning(text) {
  if (text.includes(MARK)) return text; // already signed: running twice changes nothing
  const once = (re, what) => {
    const found = [...text.matchAll(re)];
    if (found.length !== 1) throw new Error(`build.gradle.kts: expected ${what} once, found it ${found.length} times — has Tauri's Android template changed?`);
    return found[0];
  };
  const types = once(/^ {4}buildTypes \{$/gm, '"    buildTypes {"');
  const release = once(/^ {8}getByName\("release"\) \{$/gm, '"        getByName("release") {"');
  const releaseEnd = release.index + release[0].length;
  return text.slice(0, types.index) + SIGNING
    + text.slice(types.index, releaseEnd)
    + '\n            signingConfig = signingConfigs.getByName("release")'
    + text.slice(releaseEnd);
}

function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false }, file: { type: 'string', default: GRADLE } } });
  const before = readFileSync(values.file, 'utf8');
  const after = addSigning(before);
  if (after === before) { console.log(`${values.file}: already signed`); return; }
  if (!values.apply) { console.log(after); console.error('\nDry run. Re-run with --apply to write it.'); return; }
  writeFileSync(values.file, after);
  console.log(`${values.file}: release build signed from ANDROID_KEYSTORE_PATH, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`android-signing: ${err.message}`);
    process.exit(1);
  }
}
