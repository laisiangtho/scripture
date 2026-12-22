#!/usr/bin/env node
/**
 * The App Store side of Lai Siangtho through the App Store Connect API, as
 * the API key of the iOS build (secrets APPLE_API_ISSUER, APPLE_API_KEY,
 * APPLE_API_KEY_P8; the key needs the App Manager or Admin role for the
 * review). Standard library only.
 *
 *   node scripts/app-store.mjs status
 *   node scripts/app-store.mjs listing [--only texts|screenshots] [--apply]
 *   node scripts/app-store.mjs build [--build 203] [--apply]
 *   node scripts/app-store.mjs submit [--release manual|after-approval] [--apply]
 *   node scripts/app-store.mjs release [--apply]
 *
 *   Each is for the iOS app; with --platform mac, for the macOS app of the
 *   same record (the Mac App Store), which has its own versions, builds,
 *   texts and screenshots.
 *
 *   status    the app's versions and their state, the newest builds and
 *             their processing. Changes nothing.
 *   listing   the version being prepared given the texts and screenshots of
 *             store/app-store/en-US/ (below); a version is made for the
 *             newest build's version number when none is being prepared.
 *             Only what differs is sent: a screenshot set is replaced
 *             whole, in file-name order, when its pictures differ (MD5).
 *   build     the newest processed build (or --build, its build number)
 *             chosen for the version being prepared; a version is made for
 *             that build's version number when none is being prepared.
 *   submit    the version being prepared sent for review, to be released
 *             by hand once approved (manual, the default) or as soon as it
 *             is (after-approval).
 *   release   the approved version (waiting for its developer) released.
 *
 *   store/app-store/en-US/
 *     name.txt               at most 30 characters   (the app's information)
 *     subtitle.txt           at most 30              (the app's information)
 *     privacy-url.txt                                (the app's information)
 *     description.txt        at most 4000
 *     keywords.txt           at most 100, commas between
 *     promotional-text.txt   at most 170 (changeable at any time)
 *     support-url.txt, marketing-url.txt
 *     whats-new.txt          at most 4000 (not for a first version)
 *     review-notes.txt       at most 4000: the notes for App Review
 *     iphone-6.9/*.png       1320×2868 (or 1290×2796), up to 10
 *     ipad-13/*.png          2064×2752 (or 2048×2732), up to 10
 *   store/app-store/<language>/    another language (`no`, Norwegian): the
 *     same files, each optional. The notes for review are the primary
 *     language's; a language with no pictures shows the primary's.
 *   store/app-store/<language>/mac/     the macOS app's own
 *     description.txt, keywords.txt, promotional-text.txt, whats-new.txt,
 *     review-notes.txt, support-url.txt, marketing-url.txt
 *     screens/*.png          2880×1800, 2560×1600, 1440×900 or 1280×800, up to 10
 *   The name, subtitle and privacy policy are the app's, one for both.
 *
 *   A file left out leaves that field as App Store Connect has it. The
 *   screenshots are taken of the app by scripts/store-shots.mjs.
 *
 * Without --apply each command prints what it would change and changes
 * nothing.
 */
import { createHash, sign } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { result } from './lib/result.mjs';

const BUNDLE = 'zotune.willsol.zo.laisiangtho';
const API = 'https://api.appstoreconnect.apple.com/v1';
const ROOT = new URL('../store/app-store/', import.meta.url).pathname;
/** The language the notes for review and, where a language has none of its own, the pictures are kept in. */
const PRIMARY = 'en-US';
/** The language being sent: each folder of store/app-store in turn (the listing command). */
let LOCALE = PRIMARY;
/** Texts of the version's localization: file, field, longest. */
const VERSION_TEXTS = /** @type {const} */ ([
  ['description.txt', 'description', 4000],
  ['keywords.txt', 'keywords', 100],
  ['promotional-text.txt', 'promotionalText', 170],
  ['support-url.txt', 'supportUrl', 255],
  ['marketing-url.txt', 'marketingUrl', 255],
  ['whats-new.txt', 'whatsNew', 4000],
]);
/** Texts of the app's information localization. */
const INFO_TEXTS = /** @type {const} */ ([
  ['name.txt', 'name', 30],
  ['subtitle.txt', 'subtitle', 30],
  ['privacy-url.txt', 'privacyPolicyUrl', 255],
]);
/**
 * Screenshot sets: App Store Connect's display type, the sizes it takes, and
 * the folders its pictures are in (the set's own name, where none is given)
 * with how many are taken from each, in name order. A set is 1 to 10
 * pictures.
 *
 * The iPhone Duo is one set for both its screens: five pictures of it closed
 * and five of it open. Its display type is not in Apple's published
 * reference; the service itself has taken it since October 2026.
 */
const IOS_SHOTS = {
  'iphone-6.9': { type: 'APP_IPHONE_67', sizes: ['1320x2868', '1290x2796'] },
  'ipad-13': { type: 'APP_IPAD_PRO_3GEN_129', sizes: ['2064x2752', '2048x2732'] },
  'iphone-duo': {
    type: 'APP_IPHONE_DUO',
    sizes: ['1398x2034', '2007x2853'],
    from: [['iphone-duo-outer', 5], ['iphone-duo-inner', 5]],
  },
};
/** The Mac App Store's one set: a window at 16:10. */
const MAC_SHOTS = { screens: { type: 'APP_DESKTOP', sizes: ['2880x1800', '2560x1600', '1440x900', '1280x800'] } };
/** The versions that can still be changed. */
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
const args = process.argv.slice(2);
const [command] = args;
const apply = args.includes('--apply');
/** @param {string} name */
const option = (name) => {
  const i = args.indexOf(name);
  return i > -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined;
};

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(`app-store: ${message}`);
  process.exit(1);
}

if (!['status', 'listing', 'build', 'submit', 'release'].includes(command)) fail('usage: node scripts/app-store.mjs status | listing [--only texts|screenshots] | build [--build N] | submit [--release manual|after-approval] | release [--platform ios|mac] [--apply]');
const platformName = option('--platform') ?? 'ios';
if (!['ios', 'mac'].includes(platformName)) fail(`--platform "${platformName}": ios or mac`);
const MAC = platformName === 'mac';
/** App Store Connect's name for the platform. */
const PLATFORM = MAC ? 'MAC_OS' : 'IOS';
const SHOTS = /** @type {Record<string, { type: string, sizes: string[], from?: [string, number][] }>} */ (MAC ? MAC_SHOTS : IOS_SHOTS);
/** Where the platform's texts and pictures are, under the language's folder. */
let FOLDER = MAC ? `${LOCALE}/mac` : LOCALE;

/** A token for the API: a JWT the key signs (ES256), good for 20 minutes. */
function token() {
  const { APPLE_API_ISSUER: issuer, APPLE_API_KEY: kid, APPLE_API_KEY_P8: p8 } = process.env;
  if (!issuer || !kid || !p8) fail('APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_KEY_P8 are needed (the App Store Connect API key, as GitHub Actions secrets)');
  const b64 = (/** @type {object} */ o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'ES256', kid, typ: 'JWT' })}.${b64({ iss: issuer, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' })}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key: p8, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const AUTH = { authorization: `Bearer ${token()}` };

/**
 * One call; a failure stops the run with Apple's own answer.
 * @param {string} what
 * @param {string} path  Under /v1, or a full address.
 * @param {{ method?: string, body?: object, allow404?: boolean }} [init]
 *   allow404: a missing thing answered as null rather than a failure.
 */
async function call(what, path, init = {}) {
  const res = await fetch(path.startsWith('https:') ? path : `${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...AUTH, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  if (res.status === 404 && init.allow404) return null;
  if (!res.ok) {
    const hint = res.status === 403 ? ' (the API key needs the App Manager or Admin role in App Store Connect, Users and Access, Integrations)' : '';
    fail(`${what}: ${res.status}${hint}\n${text}`);
  }
  return text ? JSON.parse(text) : {};
}

/** @param {string} type @param {string} id @param {object} attributes */
const patch = (type, id, attributes) => ({ data: { type, id, attributes } });

const app = (await call('Finding the app', `/apps?filter[bundleId]=${BUNDLE}`)).data?.[0];
if (!app) fail(`App Store Connect has no app ${BUNDLE} the key can see`);
console.log(`${app.attributes.name} (${BUNDLE}, ${app.id}), ${MAC ? 'macOS' : 'iOS'}`);

/** The app's versions for the platform, newest first. */
async function versions() {
  return (await call('Reading the versions', `/apps/${app.id}/appStoreVersions?filter[platform]=${PLATFORM}&limit=10`)).data ?? [];
}
/** The platform's newest builds, newest first: the iOS and macOS apps count builds apart, and may share a number. */
async function builds() {
  return (await call('Reading the builds', `/builds?filter[app]=${app.id}&filter[preReleaseVersion.platform]=${PLATFORM}&sort=-uploadedDate&limit=10&include=preReleaseVersion`)).data ?? [];
}
/** @param {any} b */
const buildVersion = async (b) => (await call('Reading a build\'s version', `/builds/${b.id}/preReleaseVersion`)).data?.attributes?.version;
const state = (/** @type {any} */ v) => v.attributes.appVersionState ?? v.attributes.appStoreState;
/** The version being prepared, or none. */
const editable = async () => (await versions()).find((/** @type {any} */ v) => EDITABLE.includes(state(v)));

if (command === 'status') {
  /** For the workspace's Tools (scripts/lib/result.mjs). */
  const found = { versions: /** @type {object[]} */ ([]), builds: /** @type {object[]} */ ([]), preparing: /** @type {object | null} */ (null) };
  console.log('\nVersions:');
  for (const v of await versions()) {
    console.log(`  ${v.attributes.versionString}  ${state(v)}  ${v.attributes.releaseType ?? ''}  ${v.attributes.createdDate?.slice(0, 10) ?? ''}`);
    found.versions.push({ version: v.attributes.versionString, state: state(v), release: v.attributes.releaseType ?? null });
  }
  console.log('\nBuilds (newest first):');
  for (const b of await builds()) {
    const bv = await buildVersion(b);
    console.log(`  ${bv} (${b.attributes.version})  ${b.attributes.processingState}  uploaded ${b.attributes.uploadedDate?.slice(0, 16).replace('T', ' ')}${b.attributes.expired ? '  expired' : ''}`);
    found.builds.push({ version: bv, build: b.attributes.version, state: b.attributes.processingState, uploaded: b.attributes.uploadedDate ?? null, expired: Boolean(b.attributes.expired) });
  }
  const v = await editable();
  if (v) {
    const build = (await call('Reading the version\'s build', `/appStoreVersions/${v.id}/build`)).data;
    found.preparing = { version: v.attributes.versionString, build: build ? build.attributes.version : null };
    console.log(`\nBeing prepared: ${v.attributes.versionString}, build ${build ? build.attributes.version : 'not chosen yet'}`);
  }
  result(found);
  process.exit(0);
}

/**
 * The version being prepared; with `make` (a version number), made when
 * there is none. Null on a dry run that would make one.
 * @param {string | false} make
 */
async function prepared(make) {
  const v = await editable();
  if (v || !make) return v;
  console.log(`${apply ? 'Making' : 'Would make'} version ${make} (the build's)`);
  if (!apply) return null;
  const made = await call('Making the version', '/appStoreVersions', {
    method: 'POST',
    body: { data: { type: 'appStoreVersions', attributes: { platform: PLATFORM, versionString: make, releaseType: 'MANUAL' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } },
  });
  return made.data;
}

if (command === 'listing') {
  const only = option('--only');
  if (only && !['texts', 'screenshots', 'all'].includes(only)) fail(`--only "${only}": texts or screenshots`);
  // The version being prepared; made, for the newest processed build's
  // version number, when there is none.
  let version = await editable();
  if (!version) {
    const newest = (await builds()).find((/** @type {any} */ b) => b.attributes.processingState === 'VALID');
    if (!newest) fail('No version is being prepared, and no processed build gives a version number for one');
    version = await prepared(await buildVersion(newest));
  }
  let changes = 0;
  const locales = (await readdir(ROOT, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)
    .sort((a, b) => Number(b === PRIMARY) - Number(a === PRIMARY) || a.localeCompare(b));
  if (version) console.log(`version ${version.attributes.versionString} (${state(version)})`);
  // Each language's folder in turn, the primary first.
  for (const locale of locales) {
    LOCALE = locale;
    FOLDER = MAC ? `${LOCALE}/mac` : LOCALE;
    const dir = join(ROOT, FOLDER);
    const files = await readdir(dir).catch(() => null);
    // A language with nothing for this platform (no mac folder) is left as it is.
    if (!files) { if (LOCALE === PRIMARY) fail(`no folder ${dir}`); continue; }
    /** @param {string} file @param {number} max */
    const text = async (file, max) => {
      if (!files.includes(file)) return undefined;
      const t = (await readFile(join(dir, file), 'utf8')).trim();
      if (!t) fail(`${FOLDER}/${file} is empty`);
      if ([...t].length > max) fail(`${FOLDER}/${file} has ${[...t].length} characters; the App Store takes at most ${max}`);
      return t;
    };

    if (only !== 'screenshots') {
      // The app's information: name, subtitle, privacy policy.
      const infos = (await call('Reading the app information', `/apps/${app.id}/appInfos`)).data ?? [];
      const info = infos.find((/** @type {any} */ i) => !['READY_FOR_DISTRIBUTION', 'REPLACED_WITH_NEW_INFO'].includes(i.attributes.state ?? i.attributes.appStoreState)) ?? infos[0];
      const infoLoc = (await call('Reading its languages', `/appInfos/${info.id}/appInfoLocalizations`)).data.find((/** @type {any} */ l) => l.attributes.locale === LOCALE);
      /** @type {Record<string, string>} */
      const infoChange = {};
      for (const [file, field, max] of INFO_TEXTS) {
        const t = await text(file, max);
        if (t !== undefined && infoLoc?.attributes[field] !== t) infoChange[field] = t;
      }
      if (Object.keys(infoChange).length) {
        changes++;
        console.log(`app information (${LOCALE}): ${Object.keys(infoChange).join(', ')}`);
        for (const [field, t] of Object.entries(infoChange)) console.log(`  ${field}: ${infoLoc?.attributes[field] ?? '(none)'}  →  ${t}`);
        if (apply) {
          if (!infoLoc) fail(`the app information has no ${LOCALE} language to change`);
          await call('Changing the app information', `/appInfoLocalizations/${infoLoc.id}`, { method: 'PATCH', body: patch('appInfoLocalizations', infoLoc.id, infoChange) });
        }
      }
    }

    if (!version) continue;
    const locs = (await call('Reading the version\'s languages', `/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data ?? [];
    let loc = locs.find((/** @type {any} */ l) => l.attributes.locale === LOCALE);

    if (only !== 'screenshots') {
      /** @type {Record<string, string>} */
      const change = {};
      const first = (await versions()).length === 1;
      for (const [file, field, max] of VERSION_TEXTS) {
        if (field === 'whatsNew' && first) continue;
        const t = await text(file, max);
        if (t !== undefined && loc?.attributes[field] !== t) change[field] = t;
      }
      if (Object.keys(change).length) {
        changes++;
        console.log(`version texts (${LOCALE}): ${Object.keys(change).join(', ')}`);
        if (apply) {
          if (loc) await call('Changing the version texts', `/appStoreVersionLocalizations/${loc.id}`, { method: 'PATCH', body: patch('appStoreVersionLocalizations', loc.id, change) });
          else
            loc = (
              await call('Adding the version language', '/appStoreVersionLocalizations', {
                method: 'POST',
                body: { data: { type: 'appStoreVersionLocalizations', attributes: { locale: LOCALE, ...change }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } },
              })
            ).data;
        }
      }
    }

    if (only !== 'screenshots' && LOCALE === PRIMARY) {
      // The notes for App Review: the version's review details, made if there are none.
      const notes = await text('review-notes.txt', 4000);
      if (notes !== undefined) {
        const detail = (await call('Reading the review details', `/appStoreVersions/${version.id}/appStoreReviewDetail`, { allow404: true }))?.data ?? null;
        if (detail?.attributes?.notes !== notes) {
          changes++;
          console.log('review notes');
          if (apply) {
            if (detail) await call('Changing the review notes', `/appStoreReviewDetails/${detail.id}`, { method: 'PATCH', body: patch('appStoreReviewDetails', detail.id, { notes }) });
            else
              await call('Adding the review details', '/appStoreReviewDetails', {
                method: 'POST',
                body: { data: { type: 'appStoreReviewDetails', attributes: { notes }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } },
              });
          }
        }
      }
    }

    // A language with no pictures of its own shows the primary language's.
    const pictured = Object.entries(SHOTS).some(([folder, { from }]) => (from ?? [[folder, 10]]).some(([source]) => files.includes(source)));
    if (only !== 'texts' && pictured) {
      if (!loc) fail(`version ${version.attributes.versionString} has no ${LOCALE} language for screenshots yet: send the texts first`);
      const sets = (await call('Reading the screenshot sets', `/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?include=appScreenshots&limit=50`)).data ?? [];
      for (const [folder, { type, sizes, from }] of Object.entries(SHOTS)) {
        /** @type {[string, number][]} */
        const sources = (from ?? [[folder, 10]]).filter(([source]) => files.includes(source));
        if (!sources.length) continue;
        /** @type {{ source: string, file: string, name: string }[]} */
        const names = [];
        for (const [source, most] of sources) {
          const held = (await readdir(join(dir, source))).filter((f) => /\.png$/i.test(f)).sort();
          if (!from && held.length > most) fail(`${FOLDER}/${source} holds ${held.length} pictures; the App Store takes 1–10`);
          // In a set of several folders a picture is named for its folder too: two hold a 01-cover.png.
          for (const file of held.slice(0, most)) names.push({ source, file, name: from ? `${source}-${file}` : file });
        }
        if (!names.length || names.length > 10) fail(`${FOLDER}/${folder} comes to ${names.length} pictures; the App Store takes 1–10`);
        const pictures = await Promise.all(
          names.map(async ({ source, file, name }) => {
            const data = await readFile(join(dir, source, file));
            const size = `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`;
            if (!sizes.includes(size)) fail(`${FOLDER}/${source}/${file} is ${size}; ${type} takes ${sizes.join(' or ')}`);
            return { name, data, md5: createHash('md5').update(data).digest('hex') };
          }),
        );
        let set = sets.find((/** @type {any} */ x) => x.attributes.screenshotDisplayType === type);
        const now = set ? ((await call('Reading the screenshots', `/appScreenshotSets/${set.id}/appScreenshots?limit=10`)).data ?? []) : [];
        const same = now.length === pictures.length && now.every((/** @type {any} */ x, /** @type {number} */ i) => x.attributes.sourceFileChecksum === pictures[i].md5);
        if (same) continue;
        changes++;
        console.log(`${folder}: ${pictures.length} screenshots (now ${now.length})`);
        if (!apply) continue;
        if (!set)
          set = (
            await call(`Making the ${type} set`, '/appScreenshotSets', {
              method: 'POST',
              body: { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: loc.id } } } } },
            })
          ).data;
        for (const x of now) await call('Removing a screenshot', `/appScreenshots/${x.id}`, { method: 'DELETE' });
        for (const p of pictures) {
          const made = (
            await call(`Reserving ${p.name}`, '/appScreenshots', {
              method: 'POST',
              body: { data: { type: 'appScreenshots', attributes: { fileName: p.name, fileSize: p.data.length }, relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } } } },
            })
          ).data;
          for (const op of made.attributes.uploadOperations) {
            const res = await fetch(op.url, {
              method: op.method,
              headers: Object.fromEntries(op.requestHeaders.map((/** @type {{ name: string, value: string }} */ h) => [h.name, h.value])),
              body: p.data.subarray(op.offset, op.offset + op.length),
            });
            if (!res.ok) fail(`Uploading ${p.name}: ${res.status} ${await res.text()}`);
          }
          await call(`Finishing ${p.name}`, `/appScreenshots/${made.id}`, { method: 'PATCH', body: patch('appScreenshots', made.id, { uploaded: true, sourceFileChecksum: p.md5 }) });
        }
        console.log(`${folder}: sent; Apple processes them in a few minutes`);
      }
    }
    if (only !== 'texts' && loc) {
      // Sets of older sizes, carried over from an earlier version: removed,
      // so the App Store scales the 6.9" and 13" pictures down instead of
      // showing old ones.
      const ours = Object.values(SHOTS).map((x) => x.type);
      const sets = (await call('Reading the screenshot sets', `/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`)).data ?? [];
      for (const set of sets.filter((/** @type {any} */ x) => !ours.includes(x.attributes.screenshotDisplayType) && /^APP_(IPHONE|IPAD)/.test(x.attributes.screenshotDisplayType))) {
        changes++;
        console.log(`${set.attributes.screenshotDisplayType}: ${apply ? 'removed' : 'would be removed'} (an older size; scaled from ours instead)`);
        if (apply) await call(`Removing the ${set.attributes.screenshotDisplayType} set`, `/appScreenshotSets/${set.id}`, { method: 'DELETE' });
      }
    }
  }
  if (!version) {
    console.log(`Dry run: ${changes} change(s) to the app information; the version's texts and screenshots follow once it exists. Add --apply.`);
    process.exit(0);
  }
  console.log(apply ? `Done: ${changes} change(s).` : `Dry run: ${changes} change(s); nothing sent. Add --apply.`);
  process.exit(0);
}

if (command === 'build') {
  const wanted = option('--build');
  const list = (await builds()).filter((/** @type {any} */ b) => b.attributes.processingState === 'VALID' && !b.attributes.expired);
  const build = wanted ? list.find((/** @type {any} */ b) => b.attributes.version === wanted) : list[0];
  if (!build) fail(wanted ? `no processed build ${wanted}` : 'no processed build yet (a build takes 10–30 minutes after upload)');
  const bv = await buildVersion(build);
  const version = await prepared(bv);
  if (!version) {
    console.log(`Would choose build ${build.attributes.version} for it`);
    process.exit(0);
  }
  if (bv !== version.attributes.versionString) {
    // A version App Store Connect made with a number of its own (a new
    // platform starts at 1.0) and that has had no build takes the build's.
    const held = (await call('Reading the version\'s build', `/appStoreVersions/${version.id}/build`)).data;
    if (held) fail(`build ${build.attributes.version} is version ${bv}; the version being prepared is ${version.attributes.versionString}, with build ${held.attributes.version}`);
    console.log(`${apply ? 'Renaming' : 'Would rename'} version ${version.attributes.versionString} to ${bv}: it has had no build`);
    if (apply) await call('Renaming the version', `/appStoreVersions/${version.id}`, { method: 'PATCH', body: patch('appStoreVersions', version.id, { versionString: bv }) });
  }
  console.log(`${apply ? 'Choosing' : 'Would choose'} build ${build.attributes.version} for version ${bv}`);
  if (apply) await call('Choosing the build', `/appStoreVersions/${version.id}/relationships/build`, { method: 'PATCH', body: { data: { type: 'builds', id: build.id } } });
  process.exit(0);
}

if (command === 'submit') {
  const version = await prepared(false);
  if (!version) fail('No version is being prepared');
  const build = (await call('Reading the version\'s build', `/appStoreVersions/${version.id}/build`)).data;
  if (!build) fail(`version ${version.attributes.versionString} has no build: run build first`);
  const release = option('--release') ?? 'manual';
  if (!['manual', 'after-approval'].includes(release)) fail(`--release "${release}": manual or after-approval`);
  const releaseType = release === 'manual' ? 'MANUAL' : 'AFTER_APPROVAL';
  console.log(`${apply ? 'Submitting' : 'Would submit'} version ${version.attributes.versionString} (build ${build.attributes.version}), released ${release === 'manual' ? 'by hand once approved' : 'as soon as approved'}`);
  if (!apply) process.exit(0);
  if (version.attributes.releaseType !== releaseType) await call('Setting the release', `/appStoreVersions/${version.id}`, { method: 'PATCH', body: patch('appStoreVersions', version.id, { releaseType }) });
  const submission = (
    await call('Opening a review submission', '/reviewSubmissions', { method: 'POST', body: { data: { type: 'reviewSubmissions', attributes: { platform: PLATFORM }, relationships: { app: { data: { type: 'apps', id: app.id } } } } } })
  ).data;
  await call('Adding the version', '/reviewSubmissionItems', {
    method: 'POST',
    body: { data: { type: 'reviewSubmissionItems', relationships: { reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } }, appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } },
  });
  await call('Submitting', `/reviewSubmissions/${submission.id}`, { method: 'PATCH', body: patch('reviewSubmissions', submission.id, { submitted: true }) });
  console.log('Submitted for review.');
  process.exit(0);
}

if (command === 'release') {
  const v = (await versions()).find((/** @type {any} */ x) => state(x) === 'PENDING_DEVELOPER_RELEASE');
  if (!v) fail('No version is approved and waiting to be released');
  console.log(`${apply ? 'Releasing' : 'Would release'} version ${v.attributes.versionString}`);
  if (apply) {
    await call('Releasing', '/appStoreVersionReleaseRequests', { method: 'POST', body: { data: { type: 'appStoreVersionReleaseRequests', relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v.id } } } } } });
    console.log('Released: on the App Store within a few hours.');
  }
}
