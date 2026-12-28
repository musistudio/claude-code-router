import assert from "node:assert/strict";
import test from "node:test";
import { createSqliteDatabase, runSqliteTransaction } from "@miwu/core/storage/sqlite-native.ts";

test("SQLite transactions isolate nested failures and roll back commit errors", () => {
  const db = createSqliteDatabase(":memory:");
  try {
    assert.equal(db.prepare("PRAGMA busy_timeout").get().timeout, 5000);
    db.exec(`
      CREATE TABLE parent(id INTEGER PRIMARY KEY);
      CREATE TABLE child(id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);
    `);
    const count = db.prepare("SELECT count(*) AS n FROM parent");
    const result = runSqliteTransaction(db, () => {
      db.exec("INSERT INTO parent VALUES (1)");
      assert.throws(() => runSqliteTransaction(db, () => {
        db.exec("INSERT INTO parent VALUES (2), (1)");
      }), /UNIQUE/);
      assert.equal(db.isTransaction, true);
      return count.get().n;
    }, "immediate");
    assert.equal(result, 1);
    assert.throws(() => runSqliteTransaction(db, () => {
      db.exec("INSERT INTO parent VALUES (2); INSERT INTO child VALUES (3)");
    }), /FOREIGN KEY/);
    assert.equal(db.isTransaction, false);
    assert.equal(count.get().n, 1);
  } finally {
    db.close();
  }
});
