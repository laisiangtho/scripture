/**
 * The Lai Siangtho app announces itself with a header,
 * `x-laisiangtho-app: android/26.10.18+1`: its platform, then its version as
 * the stores know it. Only the app links itself to an account
 * (worker/routes/link.js) and may write to the API without the site's own
 * Origin.
 */
const APP_HEADER = /^(android|ios|desktop)\/\d{1,4}\.\d{1,4}\.\d{1,4}\+\d{1,7}$/;

/** The header's value, or null. @param {Request} request */
export function appOf(request) {
  const value = request.headers.get('x-laisiangtho-app');
  return value && APP_HEADER.test(value) ? value : null;
}

/** A write from this site's own pages, or from the app. @param {Request} request */
export function trustedWrite(request) {
  return request.headers.get('origin') === new URL(request.url).origin || appOf(request) !== null;
}
