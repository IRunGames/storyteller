-- migrate:up
-- Rename cards to card_stocks.
--
-- The legacy cards table becomes card_stocks, the reusable card definitions
-- a deck draws from. Its legacy columns stay as they are; a later migration
-- reshapes them. A new cards table (the cards actually dealt) follows, which
-- is why every cards_-named constraint and index moves to card_stocks_ now:
-- index names are schema-wide, and the new table will want idx_fk_cards_*.
--
-- Constraints, indexes, sequences and triggers all track their table by OID,
-- so none of these renames disturb the relationships they describe; only the
-- names change. Constraints and indexes are renamed by loop rather than from a
-- fixed list, because the set differs between databases (PG18 names its
-- not-null constraints, older servers do not). The table is expected to be
-- empty; if it is not, this raises rather than guess.

DO
$$
    DECLARE
        r RECORD;
    BEGIN
        IF to_regclass('card_stocks') IS NOT NULL THEN
            RAISE NOTICE 'card_stocks already exists; skipping rename.';
            RETURN;
        END IF;

        IF to_regclass('cards') IS NULL THEN
            RAISE EXCEPTION
                'Cannot rename cards: neither it nor card_stocks exists.';
        END IF;

        IF EXISTS (SELECT 1 FROM cards) THEN
            RAISE EXCEPTION
                'Cannot rename cards: it holds rows.';
        END IF;

        ALTER TABLE cards
            RENAME TO card_stocks;

        ALTER TABLE card_stocks
            RENAME COLUMN id_card TO id_card_stock;

        -- The column default tracks the sequence by OID, so renaming the
        -- sequence does not disturb it.
        ALTER SEQUENCE cards_id_card_seq
            RENAME TO card_stocks_id_card_stock_seq;

        -- Constraints first: renaming a primary key constraint also renames
        -- its backing index, so the index loop below only sees what is left.
        FOR r IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'card_stocks'::regclass
              AND conname LIKE '%cards\_%'
            LOOP
                EXECUTE format('ALTER TABLE card_stocks RENAME CONSTRAINT %I TO %I',
                               r.conname, replace(r.conname, 'cards_', 'card_stocks_'));
            END LOOP;

        FOR r IN
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = current_schema()
              AND tablename = 'card_stocks'
              AND indexname LIKE '%cards\_%'
            LOOP
                EXECUTE format('ALTER INDEX %I RENAME TO %I',
                               r.indexname, replace(r.indexname, 'cards_', 'card_stocks_'));
            END LOOP;
    END
$$;

-- Keep the _tables metatable in step. Guarded because table_name is unique.
UPDATE _tables
SET table_name = 'card_stocks'
WHERE table_name = 'cards'
  AND NOT EXISTS (SELECT 1 FROM _tables t2 WHERE t2.table_name = 'card_stocks');

-- Only while no table named cards exists, so a manual re-run after the new
-- cards table is created cannot delete its _tables row.
DELETE
FROM _tables
WHERE table_name = 'cards'
  AND to_regclass('cards') IS NULL;

-- The row identity above has to be done by hand: a rename is the one thing
-- _p_update_tables cannot infer, since it would see the old name gone and the
-- new name unknown, and drop and reinsert the row, losing the needs_* flags
-- set against it. The procedure then restates the derived columns.
CALL _p_update_tables();

-- migrate:down
