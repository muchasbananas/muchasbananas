/**
 * A D1-shaped database over a local SQLite (node:sqlite in tests, bun:sqlite in scripts): the
 * subset of the D1 API the ingest Worker and the API read path use. It runs the same SQL and the
 * same migrations as production, so tests and the quote regression exercise the real queries.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** What node:sqlite's DatabaseSync and bun:sqlite's Database have in common. */
export interface SyncSqlite {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
  };
}

class Statement {
  constructor(
    private readonly db: SyncSqlite,
    readonly sql: string,
    readonly params: unknown[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new Statement(this.db, this.sql, params);
  }
  private rows() {
    return this.db.prepare(this.sql).all(...this.params) as Record<string, unknown>[];
  }
  async first<T>(column?: string): Promise<T | null> {
    const row = this.rows()[0];
    if (!row) return null;
    return (column ? row[column] : { ...row }) as T;
  }
  async all<T>() {
    return { results: this.rows().map((r) => ({ ...r })) as T[], success: true, meta: {} };
  }
  async run() {
    this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: {} };
  }
  async raw<T>() {
    return this.rows().map((r) => Object.values(r)) as T[];
  }
}

export class SqliteD1 {
  constructor(readonly db: SyncSqlite) {
    db.exec("PRAGMA foreign_keys = ON");
  }
  prepare(sql: string) {
    return new Statement(this.db, sql);
  }
  async batch(statements: Statement[]) {
    this.db.exec("BEGIN");
    try {
      const out = [];
      for (const s of statements) out.push(await s.all());
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  async exec(sql: string) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
  /** D1 Sessions API: a local database has one copy, so a session is the database itself. */
  withSession(_constraint?: string) {
    return Object.assign(Object.create(this) as SqliteD1, { getBookmark: () => null });
  }
  /** Applies every migration of the ingest Worker, in order. */
  migrate(dir: string) {
    for (const f of readdirSync(dir)
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      this.db.exec(readFileSync(join(dir, f), "utf8"));
    }
    return this;
  }
  /** Typed as the D1Database binding for code that takes one. */
  asD1<T>(): T {
    return this as unknown as T;
  }
}
