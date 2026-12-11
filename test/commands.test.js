/**
 * The tool commands (shared/commands.js): a line is understood word by word,
 * or refused with what was expected; nothing runs on a guess.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { COMMANDS, SECRETS, line, parse, split } from '../shared/commands.js';

const root = (path) => new URL(`../${path}`, import.meta.url).pathname;

test('a command line is words, then fields, then --apply', () => {
  const p = parse('google build bundle --track production --rollout 20 --notes "Fixes, and a new icon" --apply');
  assert.deepEqual(p.command.words, ['google', 'build', 'bundle']);
  assert.deepEqual(p.values, { track: 'production', rollout: 20, notes: 'Fixes, and a new icon', server: 'beta' });
  assert.equal(p.apply, true);
  assert.deepEqual(p.command.build(p.values, p.apply), { build: 'play-aab', server: 'beta', track: 'production', rollout: '20', notes: 'Fixes, and a new icon', upload: true });
  assert.equal(parse('google build bundle').command.build(parse('google build bundle').values, false).upload, false, 'without --apply the bundle is built, not sent');
  assert.deepEqual(split(`a 'b c' d\\ e #run ab12`), { words: ['a', 'b c', 'd e'], run: 'ab12' });
});

test('anything not in the description stops the line', () => {
  for (const [text, why] of [
    ['', /No command given/],
    ['google build bundel', /is not a command/],
    ['google status --apply', /changes nothing/],
    ['google build bundle --track moon', /is not one of/],
    ['google build bundle --rollout 0', /at least 1/],
    ['google build bundle --track', /has no value/],
    ['google build bundle --colour red', /has no --colour/],
    ['google release rollout --track production', /--rollout is needed/],
    ['database grant', /--email is needed/],
    ['apple status now', /stands alone/],
    ['google status; rm -rf /', /is not a command|stands alone/],
  ]) assert.throws(() => parse(text), why, text);
});

test('a line built from values is read back the same', () => {
  for (const command of COMMANDS) {
    const values = {};
    for (const [name, field] of Object.entries(command.fields)) {
      values[name] = field.choices ? field.choices.at(-1) : field.type === 'text' ? 'a "quoted" word' : field.min ?? 1;
      if (name === 'email') values[name] = 'reader@example.test';
      if (field.type === 'text' && field.max !== undefined && values[name].length > field.max) values[name] = 'a "b" c'.slice(0, field.max);
    }
    const back = parse(line(command, values, command.changes, 'ab12'));
    assert.equal(back.command, command);
    assert.deepEqual(back.values, values, command.words.join(' '));
    assert.equal(back.run, 'ab12');
  }
});

test('every command runs something that exists, with secrets the Run workflow hands out', () => {
  const workflow = readFileSync(root('.github/workflows/run.yml'), 'utf8');
  for (const secret of SECRETS) assert.ok(workflow.includes(`',${secret},') && secrets.${secret}`), `run.yml hands out ${secret}`);
  for (const command of COMMANDS) {
    const name = command.words.join(' ');
    assert.equal(typeof command.summary({}, false), 'string', name);
    if (command.runs === 'build') { assert.ok(command.build, name); continue; }
    const [bin] = command.argv(parse(line(command, Object.fromEntries(Object.entries(command.fields).filter(([, f]) => f.required).map(([n]) => [n, n === 'email' ? 'a@b.co' : 50])), false)).values, false);
    assert.ok(bin === 'wrangler' ? command.setup === 'npm' : existsSync(root(bin)), `${name} runs ${bin}`);
    // The Cloudflare credentials live in an environment, not the repository.
    if (command.secrets.includes('CLOUDFLARE_API_TOKEN')) assert.equal(command.environment, 'beta', name);
  }
});
