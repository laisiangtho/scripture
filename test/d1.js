/**
 * Cloudflare D1's interface over Node's own SQLite, for tests: prepare →
 * bind → first / all / run, and batch in one transaction. The migrations in
 * assets/db/migrations are applied in order, so tests run against the real
 * schema.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { root } from './helpers.js';

class Statement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.db, this.sql, args); }
  first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
  all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  run() { const r = this.db.prepare(this.sql).run(...this.args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
}

export function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(root('assets/db/migrations')).sort()) db.exec(readFileSync(root(`assets/db/migrations/${file}`), 'utf8'));
  return {
    raw: db,
    prepare: (sql) => new Statement(db, sql),
    batch(statements) {
      db.exec('BEGIN');
      try { const out = statements.map((s) => s.run()); db.exec('COMMIT'); return out; } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
  };
}
