#!/usr/bin/env node
/**
 * Gives a member a level from the command line: the way the first owner is
 * made, after signing in once. From then on owners give levels in the app.
 *
 *   node scripts/grant.mjs --email you@example.com --role owner            # dry run: prints the SQL
 *   node scripts/grant.mjs --email you@example.com --role owner --apply    # runs it on laisiangtho-app
 *
 * --apply runs `wrangler d1 execute laisiangtho-app --remote`, which needs a
 * Cloudflare login or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; the
 * Database workflow (.github/workflows/database.yml) runs it with the beta
 * environment's. The member must have signed in, so the email is known;
 * otherwise nothing changes and the run says so.
 */
import { execFileSync } from 'node:child_process';

const ROLES = ['member', 'admin', 'owner'];
const EMAIL = /^[^\s@'"\\]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;

/** The statements that give `role` to the member with `email`, checked first. */
export function grantSql(email, role) {
  if (typeof email !== 'string' || !EMAIL.test(email)) throw new Error(`grant: ${JSON.stringify(email)} is not an email address`);
  if (!ROLES.includes(role)) throw new Error(`grant: --role must be one of ${ROLES.join(', ')}`);
  const e = email.toLowerCase();
  return [
    `UPDATE users SET role = '${role}' WHERE email = '${e}';`,
    `INSERT INTO role_grants (user_id, role, granted_by) SELECT id, '${role}', NULL FROM users WHERE email = '${e}';`,
    `SELECT id, name, email, role, status FROM users WHERE email = '${e}';`,
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const value = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const sql = grantSql(value('--email'), value('--role'));
  if (!args.includes('--apply')) {
    process.stdout.write(`Would run on laisiangtho-app (remote):\n\n${sql}\n\n(dry run; --apply runs it)\n`);
  } else {
    const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'laisiangtho-app', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const results = JSON.parse(out);
    const member = results.at(-1)?.results?.[0];
    if (!member) throw new Error(`grant: no member has the email ${value('--email')}; sign in on the site once, then run this again`);
    process.stdout.write(`${member.name} <${member.email}> is now ${member.role} (${member.status})\n`);
  }
}
