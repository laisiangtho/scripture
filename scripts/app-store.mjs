#!/usr/bin/env node
/**
 * The App Store side of Lai Siangtho through the App Store Connect API, as
 * the API key of the iOS build (secrets APPLE_API_ISSUER, APPLE_API_KEY,
 * APPLE_API_KEY_P8; the key needs the App Manager or Admin role for the
 * review). Standard library only.
 *
 *   node scripts/app-store.mjs status
 *   node scripts/app-store.mjs build [--build 203] [--apply]
 *   node scripts/app-store.mjs submit [--release manual|after-approval] [--apply]
 *   node scripts/app-store.mjs release [--apply]
 *
 *   status    the app's versions and their state, the newest builds and
 *             their processing. Changes nothing.
 *   build     the newest processed build (or --build, its build number)
 *             chosen for the version being prepared; a version is made for
 *             that build's version number when none is being prepared.
 *   submit    the version being prepared sent for review, to be released
 *             by hand once approved (manual, the default) or as soon as it
 *             is (after-approval).
 *   release   the approved version (waiting for its developer) released.
 *
 * The listing's texts and screenshots are kept in App Store Connect.
 * Without --apply each command prints what it would change and changes
 * nothing.
 */
import { sign } from 'node:crypto';
import { result } from './lib/result.mjs';

const BUNDLE = 'zotune.willsol.zo.laisiangtho';
const API = 'https://api.appstoreconnect.apple.com/v1';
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

if (!['status', 'build', 'submit', 'release'].includes(command)) fail('usage: node scripts/app-store.mjs status | build [--build N] | submit [--release manual|after-approval] | release [--apply]');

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
 * @param {{ method?: string, body?: object }} [init]
 */
async function call(what, path, init = {}) {
  const res = await fetch(path.startsWith('https:') ? path : `${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...AUTH, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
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
console.log(`${app.attributes.name} (${BUNDLE}, ${app.id})`);

/** The app's versions for iOS, newest first. */
async function versions() {
  return (await call('Reading the versions', `/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=10`)).data ?? [];
}
/** The newest builds, newest first. */
async function builds() {
  return (await call('Reading the builds', `/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=10&include=preReleaseVersion`)).data ?? [];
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
    body: { data: { type: 'appStoreVersions', attributes: { platform: 'IOS', versionString: make, releaseType: 'MANUAL' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } },
  });
  return made.data;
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
  if (bv !== version.attributes.versionString) fail(`build ${build.attributes.version} is version ${bv}; the version being prepared is ${version.attributes.versionString}`);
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
    await call('Opening a review submission', '/reviewSubmissions', { method: 'POST', body: { data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } } })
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
