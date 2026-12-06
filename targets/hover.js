/**
 * Hover where there is something to hover with.
 *
 * A touch screen reports a tap as a hover that stays until the next tap
 * elsewhere, so a card or row pressed once keeps its hover colour as if the
 * pointer were still on it. Every rule whose selector names `:hover` is moved
 * under `@media (hover: hover)` at build time; the other selectors of the same
 * rule (`:focus-visible`, `[aria-pressed]`…) stay where they were, for every
 * device. The stylesheets themselves are written plainly.
 */

/** A selector list split at its own commas, not those inside :is(…) or [..]. */
function split(list) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { parts.push(list.slice(from, i).trim()); from = i + 1; }
  }
  parts.push(list.slice(from).trim());
  return parts.filter(Boolean);
}

const HOVERING = /\(\s*hover\s*:\s*hover\s*\)/;

export function hoverOnly() {
  return {
    postcssPlugin: 'hover-only',
    Rule(rule, { AtRule }) {
      if (!rule.selector.includes(':hover')) return;
      for (let at = rule.parent; at; at = at.parent) {
        if (at.type === 'atrule' && (at.name === 'keyframes' || (at.name === 'media' && HOVERING.test(at.params)))) return;
      }
      const parts = split(rule.selector);
      const hovering = parts.filter((s) => s.includes(':hover'));
      const rest = parts.filter((s) => !s.includes(':hover'));
      const moved = rule.clone({ selector: hovering.join(',\n') });
      const media = new AtRule({ name: 'media', params: '(hover: hover)' });
      media.append(moved);
      rule.after(media);
      if (rest.length) rule.selector = rest.join(',\n');
      else rule.remove();
    },
  };
}
hoverOnly.postcss = true;
