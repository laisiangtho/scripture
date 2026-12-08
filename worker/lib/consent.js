/**
 * Where the law asks for consent before analytics (Google Analytics in the
 * app, app/services/analytics.js): the EU and the rest of the EEA (Iceland,
 * Liechtenstein, Norway), the United Kingdom and Switzerland. Told by the
 * country Cloudflare gives every request (`cf-ipcountry`); nothing is looked
 * up and nothing is kept. A request whose country is not known is asked, on
 * the safe side.
 */
export const CONSENT_COUNTRIES = Object.freeze(new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'GB', 'CH',
]));

/** Whether a reader where this request comes from is asked first. @param {Request} request */
export function consentRequired(request) {
  const country = (request.headers.get('cf-ipcountry') ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country) || country === 'XX' || country === 'T1') return true;
  return CONSENT_COUNTRIES.has(country);
}
