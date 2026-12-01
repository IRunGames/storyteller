-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE PROCEDURE', clock_timestamp();

    DROP PROCEDURE IF EXISTS _p_rename_table;

    -- ------------------------------------------------------------
/*
The new name for one of a renamed table's constraints or indexes: the old
table's name swapped for the new where it opens the name (`<t>_`, `fk_<t>_`,
`idx_fk_<t>_`), then the old id column's name swapped for the new where it
follows the table's name and ends it or is followed by `_not_null`, `_fkey`,
`_check`, `_key` or `_idx`. Anything else comes back unchanged.
*/
CREATE OR REPLACE FUNCTION _rename_table_name_for(
    p_name          TEXT,
    p_old_table     TEXT,
    p_new_table     TEXT,
    p_old_id_column TEXT,
    p_new_id_column TEXT
) RETURNS TEXT
    LANGUAGE plpgsql
    IMMUTABLE
AS $$
DECLARE
    v_prefix TEXT;
    v_name   TEXT := p_name;
    v_rest   TEXT;
BEGIN
    FOREACH v_prefix IN ARRAY ARRAY ['idx_fk_', 'fk_', '']
    LOOP
        IF left(v_name, length(v_prefix || p_old_table || '_')) = v_prefix || p_old_table || '_' THEN
            v_name := v_prefix || p_new_table || '_'
                          || substr(v_name, length(v_prefix || p_old_table || '_') + 1);
            EXIT;
        END IF;
    END LOOP;

    IF p_old_id_column IS NOT NULL THEN
        FOREACH v_prefix IN ARRAY ARRAY ['idx_fk_', 'fk_', '']
        LOOP
            IF left(v_name, length(v_prefix || p_new_table || '_' || p_old_id_column))
                = v_prefix || p_new_table || '_' || p_old_id_column THEN
                v_rest := substr(v_name, length(v_prefix || p_new_table || '_' || p_old_id_column) + 1);
                IF v_rest IN ('', '_not_null', '_fkey', '_check', '_key', '_idx') THEN
                    v_name := v_prefix || p_new_table || '_' || p_new_id_column || v_rest;
                END IF;
                EXIT;
            END IF;
        END LOOP;
    END IF;

    RETURN v_name;
END;
$$;

/* Renames a constraint of a table when it exists under the old name. */
CREATE OR REPLACE FUNCTION _rename_constraint_if_exists(
    p_table    TEXT,
    p_old_name TEXT,
    p_new_name TEXT
) RETURNS VOID
    LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (SELECT 1
               FROM pg_constraint
               WHERE conrelid = to_regclass(p_table)
                 AND conname = p_old_name) THEN
        EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', p_table, p_old_name, p_new_name);
    END IF;
END;
$$;

CREATE OR REPLACE PROCEDURE _p_rename_table(
    p_old_table           TEXT,
    p_new_table           TEXT,
    p_old_id_column       TEXT    DEFAULT NULL,
    p_new_id_column       TEXT    DEFAULT NULL,
    p_rename_foreign_keys BOOLEAN DEFAULT FALSE
)
LANGUAGE plpgsql
AS $$
/*
====================================================================
- Description -
Renames a table and, optionally, its id column, along with everything named
after them, and keeps the `_tables` metatable in step. Safe to run again: once
the new table exists, it does nothing.

- Parameters -
  p_old_table           the table's current name
  p_new_table           its new name
  p_old_id_column       its id column's current name (with p_new_id_column),
                        or NULL to leave the column as it is
  p_new_id_column       the id column's new name
  p_rename_foreign_keys TRUE to rename, in every table, the foreign key
                        columns that reference the id column and are named
                        like it (`p_old_id_column`), to `p_new_id_column`,
                        with their constraints and indexes. Leave it FALSE
                        when a column referencing the id should keep its
                        name, because a later migration points it elsewhere.

- Steps Performed -
1. Skip with a notice when p_new_table already exists; raise when neither
   table exists.
2. Rename the table and, when given, its id column.
3. Rename the identity's sequence to `<new_table>_<new_id_column>_seq`.
4. Rename the table's constraints and indexes named after it: a name that
   starts with `<old_table>_`, `fk_<old_table>_` or `idx_fk_<old_table>_`
   takes the new table's name in that place. A name built on the old id
   column (`<table>_<old_id>_not_null`, `_fkey`, `_check`) takes the new id
   column's.
5. Rename the enum types of the table's columns named `<old_table>_<column>`
   (the kind column's, by _p_update_tables_kinds) to `<new_table>_<column>`.
6. With p_rename_foreign_keys, rename each referencing column and its
   `<table>_<old_id>_fkey`, `<table>_<old_id>_not_null`, `fk_<table>_<old_id>`
   and `idx_fk_<table>_<old_id>`.
7. Move the `_tables` row to the new name, keeping its needs_* flags and kind
   declaration (_p_update_tables would drop and re-insert it, losing them),
   then run _p_update_tables() to restate the foreign keys it records.

- Notes -
Constraints, indexes, sequences, enums and triggers track their table by OID,
so a rename disturbs nothing they describe; only names change. Names are
schema-wide, which is why they move with the table: a new table of the old
name would want them. Only names matching the patterns above are renamed —
exact prefixes, never a substring found mid-name.
====================================================================
*/
DECLARE
    v_seq        TEXT;
    v_new_name   TEXT;
    v_old_prefix TEXT;
    r            RECORD;
BEGIN
    IF to_regclass(p_new_table) IS NOT NULL THEN
        RAISE NOTICE '% already exists; skipping the rename of %.', p_new_table, p_old_table;
        RETURN;
    END IF;

    IF to_regclass(p_old_table) IS NULL THEN
        RAISE EXCEPTION 'Cannot rename %: neither it nor % exists.', p_old_table, p_new_table;
    END IF;

    IF (p_old_id_column IS NULL) <> (p_new_id_column IS NULL) THEN
        RAISE EXCEPTION 'Give both p_old_id_column and p_new_id_column, or neither.';
    END IF;

    IF p_rename_foreign_keys AND p_old_id_column IS NULL THEN
        RAISE EXCEPTION 'p_rename_foreign_keys needs the id columns to rename.';
    END IF;

    -- 2. The table and its id column.
    EXECUTE format('ALTER TABLE %I RENAME TO %I', p_old_table, p_new_table);

    IF p_old_id_column IS NOT NULL THEN
        EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I',
                       p_new_table, p_old_id_column, p_new_id_column);

        -- 3. The identity's sequence keeps the name it was made with.
        v_seq := pg_get_serial_sequence(quote_ident(p_new_table), p_new_id_column);
        IF v_seq IS NOT NULL THEN
            EXECUTE format('ALTER SEQUENCE %s RENAME TO %I',
                           v_seq, p_new_table || '_' || p_new_id_column || '_seq');
        END IF;
    END IF;

    -- 4. Constraints first: renaming a primary key or unique constraint also
    -- renames its backing index, so the index loop sees only what is left.
    FOR r IN
        SELECT conname AS name
        FROM pg_constraint
        WHERE conrelid = to_regclass(p_new_table)
        LOOP
            v_new_name := _rename_table_name_for(r.name, p_old_table, p_new_table,
                                                 p_old_id_column, p_new_id_column);
            IF v_new_name <> r.name THEN
                EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I',
                               p_new_table, r.name, v_new_name);
            END IF;
        END LOOP;

    FOR r IN
        SELECT indexname AS name
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = p_new_table
        LOOP
            v_new_name := _rename_table_name_for(r.name, p_old_table, p_new_table,
                                                 p_old_id_column, p_new_id_column);
            IF v_new_name <> r.name THEN
                EXECUTE format('ALTER INDEX %I RENAME TO %I', r.name, v_new_name);
            END IF;
        END LOOP;

    -- 5. Enum types named after the table, one per column that uses one.
    v_old_prefix := p_old_table || '_';
    FOR r IN
        SELECT DISTINCT t.typname
        FROM pg_attribute a
                 JOIN pg_type t ON t.oid = a.atttypid
        WHERE a.attrelid = to_regclass(p_new_table)
          AND a.attnum > 0
          AND NOT a.attisdropped
          AND t.typtype = 'e'
          AND t.typnamespace = current_schema()::regnamespace
          AND left(t.typname, length(v_old_prefix)) = v_old_prefix
        LOOP
            v_new_name := p_new_table || '_' || substr(r.typname, length(v_old_prefix) + 1);
            IF NOT EXISTS (SELECT 1
                           FROM pg_type
                           WHERE typname = v_new_name
                             AND typnamespace = current_schema()::regnamespace) THEN
                EXECUTE format('ALTER TYPE %I RENAME TO %I', r.typname, v_new_name);
            END IF;
        END LOOP;

    -- 6. Columns elsewhere that reference the id and are named like it.
    IF p_rename_foreign_keys THEN
        FOR r IN
            SELECT DISTINCT cl.relname::text AS tbl
            FROM pg_constraint c
                     JOIN pg_class cl
                          ON cl.oid = c.conrelid
                              AND cl.relnamespace = current_schema()::regnamespace
                     JOIN pg_attribute ref
                          ON ref.attrelid = c.confrelid AND ref.attnum = c.confkey[1]
                     JOIN pg_attribute col
                          ON col.attrelid = c.conrelid AND col.attnum = c.conkey[1]
            WHERE c.contype = 'f'
              AND c.confrelid = to_regclass(p_new_table)
              AND cardinality(c.conkey) = 1
              AND ref.attname = p_new_id_column
              AND col.attname = p_old_id_column
            LOOP
                IF _column_exists(r.tbl, p_new_id_column) THEN
                    RAISE EXCEPTION 'Cannot rename %.% to %: the column already exists.',
                        r.tbl, p_old_id_column, p_new_id_column;
                END IF;

                EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I',
                               r.tbl, p_old_id_column, p_new_id_column);

                PERFORM _rename_constraint_if_exists(r.tbl,
                    r.tbl || '_' || p_old_id_column || '_fkey',
                    r.tbl || '_' || p_new_id_column || '_fkey');
                PERFORM _rename_constraint_if_exists(r.tbl,
                    r.tbl || '_' || p_old_id_column || '_not_null',
                    r.tbl || '_' || p_new_id_column || '_not_null');
                PERFORM _rename_constraint_if_exists(r.tbl,
                    'fk_' || r.tbl || '_' || p_old_id_column,
                    'fk_' || r.tbl || '_' || p_new_id_column);

                IF to_regclass(format('idx_fk_%s_%s', r.tbl, p_old_id_column)) IS NOT NULL THEN
                    EXECUTE format('ALTER INDEX %I RENAME TO %I',
                                   format('idx_fk_%s_%s', r.tbl, p_old_id_column),
                                   format('idx_fk_%s_%s', r.tbl, p_new_id_column));
                END IF;
            END LOOP;
    END IF;

    -- 7. The _tables row moves with the table. A row already made for the
    -- new name (by a _p_update_tables run in between) wins, and the stale
    -- one goes.
    IF EXISTS (SELECT 1 FROM _tables WHERE table_name = p_new_table) THEN
        DELETE FROM _tables WHERE table_name = p_old_table;
    ELSE
        UPDATE _tables SET table_name = p_new_table WHERE table_name = p_old_table;
    END IF;

    PERFORM _log_table_activity(p_new_table, 'success', 'rename_table',
        jsonb_build_object('procedure', '_p_rename_table',
                           'feature', 'rename', 'target', p_new_table,
                           'detail', format('%s → %s%s', p_old_table, p_new_table,
                               CASE WHEN p_old_id_column IS NULL THEN ''
                                    ELSE format(', %s → %s', p_old_id_column, p_new_id_column) END)));

    CALL _p_update_tables();
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_PROCEDURE.SH', clock_timestamp();
END $migrate$;

-- migrate:down

