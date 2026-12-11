/**
 * The device's own text size, as a first reading size.
 *
 * Only where the platform says one: iOS gives its Dynamic Type body size
 * through the `-apple-system-body` font, 17px at its default setting. That
 * default is taken as this app's own default and other settings scale from
 * it, so a reader who set large text on the phone starts with large text
 * here. Elsewhere nothing is said and the app's default stands.
 *
 * @param {{ default: number, min: number, max: number }} spec  READING.size
 * @returns {number|null}
 */
export function systemReadingSize(spec) {
  const doc = globalThis.document;
  if (!doc?.body || !globalThis.CSS?.supports?.('font', '-apple-system-body')) return null;
  const probe = doc.createElement('span');
  probe.style.font = '-apple-system-body';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  doc.body.append(probe);
  const px = parseFloat(globalThis.getComputedStyle(probe).fontSize);
  probe.remove();
  if (!Number.isFinite(px) || px <= 0) return null;
  const scaled = Math.round((px / 17) * spec.default);
  if (scaled === spec.default) return null;
  return Math.min(Math.max(scaled, spec.min), spec.max);
}
