/**
 * Back on a phone is the shell's alone (shell/phone.js): one button, in one
 * place, on every page. A feature that draws a Back of its own does so for a
 * narrow desktop window only, and the phone hides it; this keeps it so. A new
 * Back drawn anywhere fails here until it is either the shell's (`head`,
 * `onBack`) or listed below with the rule that hides it on a phone.
 * The pages themselves are walked in test/e2e/phone-heads.test.mjs.
 */
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = new URL('../app/', import.meta.url).pathname;

/** Backs that are the desktop's, each with the phone.css rule that hides it there. */
const DESKTOP_ONLY = {
  'features/groups/index.js': {
    count: 3,
    hidden: [
      'body[data-phone][data-phone-view="groups"] .grc.is-narrow :is(.grc-list-head, .grc-head, .grc-side-head)',
      'body[data-phone][data-phone-view="groups"] .grc.is-narrow > .grc-conv > .grc-bar:first-child { display: none; }',
    ],
  },
  'features/workspace/index.js': { count: 1, hidden: ['body[data-phone] .wk-back { display: none !important; }'] },
};

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.js') ? [path] : [];
  });
}

test('a Back of its own is the desktop\'s, and hidden on a phone', () => {
  const css = readFileSync(join(ROOT, 'styles/phone.css'), 'utf8');
  const found = {};
  for (const path of files(ROOT)) {
    const rel = path.slice(ROOT.length);
    if (rel === 'shell/phone.js' || rel === 'shell/icons.js') continue;
    const n = (readFileSync(path, 'utf8').match(/icon\('chev-back'\)/g) ?? []).length;
    if (n) found[rel] = n;
  }
  for (const [rel, n] of Object.entries(found)) {
    assert.ok(DESKTOP_ONLY[rel], `${rel} draws ${n} Back of its own: use the phone's (shell.phone.head or onBack), or list it here with the rule that hides it on a phone`);
    assert.equal(n, DESKTOP_ONLY[rel].count, `${rel}: ${n} Backs of its own, ${DESKTOP_ONLY[rel].count} known`);
    for (const rule of DESKTOP_ONLY[rel].hidden) assert.ok(css.includes(rule), `${rel}: phone.css hides it (${rule})`);
  }
  for (const rel of Object.keys(DESKTOP_ONLY)) assert.ok(found[rel], `${rel} no longer draws its own Back: take it off the list`);
});
