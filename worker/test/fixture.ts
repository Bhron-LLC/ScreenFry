import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import type { Env } from "../src/db.ts";

export function fixture(): Env {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  const directory = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(directory)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    db.exec(readFileSync(new URL(file, directory), "utf8"));
  return {
    WRITES_ENABLED: "true",
    DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        let params: SQLInputValue[] = [];
        return {
          bind(...values) {
            params = values;
            return this;
          },
          async first<T>() {
            return (statement.get(...params) as T) ?? null;
          },
          async all<T>() {
            return { results: statement.all(...params) as T[] };
          },
          async run() {
            return { meta: { changes: Number(statement.run(...params).changes) } };
          },
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const changes = [];
          for (const stmt of statements) changes.push(await stmt.run());
          db.exec("COMMIT");
          return changes;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
}
