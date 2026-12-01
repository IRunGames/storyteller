// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. _p_rename_table renames a table,
// optionally its id column, and everything named after them, and moves its
// _tables row. Each test builds throwaway tables and runs the procedure inside
// a transaction it then rolls back, so nothing it makes outlives it.
import { it } from "node:test";
import { expect } from "expect";
import { sql } from "drizzle-orm";
import { describeWithDb, type Db } from "@/test/db-suite";

const OLD = "rename_probe_olds";
const NEW = "rename_probe_news";
const CHILD = "rename_probe_children";
const OLD_ID = "id_rename_probe_old";
const NEW_ID = "id_rename_probe_new";

// Thrown once a test has made its assertions, to roll back what it built.
const ROLLBACK = new Error("rollback");

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

describeWithDb("_p_rename_table", {}, (suite) => {
  async function rolledBack(work: (tx: Tx) => Promise<void>) {
    try {
      await suite.db.transaction(async (tx) => {
        await work(tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
  }

  // A table registered in _tables with a kind (so an enum named after it), a
  // CHECK, and a child whose foreign key column is named like the id, with
  // the foreign key index _p_update_fk_indexes would make.
  async function buildProbe(tx: Tx) {
    await tx.execute(
      sql.raw(`
        CREATE TABLE ${OLD} (
          ${OLD_ID} integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          label text NOT NULL CHECK (label <> '')
        );
        CALL _p_set_and_update_table_features('${OLD}', p_kind_values := ARRAY['A', 'B']);
        CREATE TABLE ${CHILD} (
          id_child integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          ${OLD_ID} integer NOT NULL REFERENCES ${OLD} (${OLD_ID})
        );
        CREATE INDEX idx_fk_${CHILD}_${OLD_ID} ON ${CHILD} (${OLD_ID});
      `),
    );
  }

  async function rename(tx: Tx, renameForeignKeys: boolean) {
    await tx.execute(
      sql.raw(`CALL _p_rename_table('${OLD}', '${NEW}',
                 p_old_id_column := '${OLD_ID}',
                 p_new_id_column := '${NEW_ID}',
                 p_rename_foreign_keys := ${renameForeignKeys})`),
    );
  }

  async function names(tx: Tx, table: string) {
    const { rows } = await tx.execute<{ name: string }>(sql`
      select conname as name from pg_constraint where conrelid = to_regclass(${table})
      union
      select indexname from pg_indexes where schemaname = current_schema() and tablename = ${table}
      order by 1`);
    return rows.map((row) => row.name);
  }

  async function columns(tx: Tx, table: string) {
    const { rows } = await tx.execute<{ name: string }>(sql`
      select attname as name from pg_attribute
      where attrelid = to_regclass(${table}) and attnum > 0 and not attisdropped
      order by attnum`);
    return rows.map((row) => row.name);
  }

  async function exists(tx: Tx, query: string) {
    const { rows } = await tx.execute<{ found: boolean }>(sql.raw(`select (${query}) as found`));
    return rows[0].found;
  }

  it("renames the table, its id, sequence, constraints, indexes, enum and _tables row", async () => {
    await rolledBack(async (tx) => {
      await buildProbe(tx);
      await rename(tx, false);

      expect(await exists(tx, `to_regclass('${OLD}') is null`)).toBe(true);
      expect(await columns(tx, NEW)).toEqual([NEW_ID, "label", "kind"]);
      expect(
        await exists(tx, `pg_get_serial_sequence('${NEW}', '${NEW_ID}') like '%${NEW}_${NEW_ID}_seq'`),
      ).toBe(true);

      const renamed = await names(tx, NEW);
      expect(renamed).toContain(`${NEW}_pkey`);
      expect(renamed).toContain(`${NEW}_label_check`);
      expect(renamed.filter((name) => name.includes(OLD) || name.includes(OLD_ID))).toEqual([]);

      expect(await exists(tx, `exists (select 1 from pg_type where typname = '${NEW}_kind')`)).toBe(true);
      expect(await exists(tx, `exists (select 1 from pg_type where typname = '${OLD}_kind')`)).toBe(false);

      const { rows } = await tx.execute<{ table_name: string; kind_values: string[] }>(sql`
        select table_name, kind_values from _tables where table_name in (${OLD}, ${NEW})`);
      expect(rows).toEqual([{ table_name: NEW, kind_values: ["A", "B"] }]);
    });
  });

  it("leaves the columns that reference the id alone by default", async () => {
    await rolledBack(async (tx) => {
      await buildProbe(tx);
      await rename(tx, false);

      expect(await columns(tx, CHILD)).toEqual(["id_child", OLD_ID]);
      expect(await names(tx, CHILD)).toContain(`idx_fk_${CHILD}_${OLD_ID}`);
      expect(
        await exists(
          tx,
          `exists (select 1 from pg_constraint where conrelid = '${CHILD}'::regclass
                     and contype = 'f' and confrelid = '${NEW}'::regclass)`,
        ),
      ).toBe(true);
    });
  });

  it("renames the referencing columns, their foreign keys and indexes when asked", async () => {
    await rolledBack(async (tx) => {
      await buildProbe(tx);
      await rename(tx, true);

      expect(await columns(tx, CHILD)).toEqual(["id_child", NEW_ID]);
      const childNames = await names(tx, CHILD);
      expect(childNames).toContain(`${CHILD}_${NEW_ID}_fkey`);
      expect(childNames).toContain(`idx_fk_${CHILD}_${NEW_ID}`);
      expect(childNames.filter((name) => name.includes(OLD_ID))).toEqual([]);
    });
  });

  it("does nothing when run again", async () => {
    await rolledBack(async (tx) => {
      await buildProbe(tx);
      await rename(tx, true);
      const before = [await names(tx, NEW), await names(tx, CHILD), await columns(tx, CHILD)];

      await rename(tx, true);

      expect([await names(tx, NEW), await names(tx, CHILD), await columns(tx, CHILD)]).toEqual(before);
    });
  });

  it("refuses when neither table exists, or when only one id column is given", async () => {
    await rolledBack(async (tx) => {
      await expect(
        tx.execute(sql.raw(`CALL _p_rename_table('${OLD}', '${NEW}')`)),
      ).rejects.toMatchObject({ cause: { message: expect.stringContaining("neither it nor") } });
    });
    await rolledBack(async (tx) => {
      await buildProbe(tx);
      await expect(
        tx.execute(sql.raw(`CALL _p_rename_table('${OLD}', '${NEW}', p_old_id_column := '${OLD_ID}')`)),
      ).rejects.toMatchObject({ cause: { message: expect.stringContaining("or neither") } });
    });
  });
});
