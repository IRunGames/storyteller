-- migrate:up
-- A card stock is one card of a deck design: card_stocks.id_deck becomes
-- id_deck_stock. Its foreign key already follows the renamed table (it
-- tracks deck_stocks by OID) and keeps ON DELETE CASCADE; the column, its
-- not-null constraint, its foreign key and its index take the new name.
--
-- added_in_version is the version of its design a card was added in, which
-- tells Update a card new in the design since a copy was made. Every card
-- there is now was there at version 1.
--
-- Every step is guarded, so the file can run again with no effect.

DO
$$
    BEGIN
        IF _column_exists('card_stocks', 'id_deck') THEN
            ALTER TABLE card_stocks
                RENAME COLUMN id_deck TO id_deck_stock;
        END IF;

        -- Not-null constraints keep the names of the columns they were
        -- created on.
        IF EXISTS (SELECT 1
                   FROM pg_constraint
                   WHERE conrelid = 'card_stocks'::regclass
                     AND conname = 'card_stocks_id_deck_not_null') THEN
            ALTER TABLE card_stocks
                RENAME CONSTRAINT card_stocks_id_deck_not_null TO card_stocks_id_deck_stock_not_null;
        END IF;

        IF EXISTS (SELECT 1
                   FROM pg_constraint
                   WHERE conrelid = 'card_stocks'::regclass
                     AND conname = 'card_stocks_id_deck_fkey') THEN
            ALTER TABLE card_stocks
                RENAME CONSTRAINT card_stocks_id_deck_fkey TO card_stocks_id_deck_stock_fkey;
        END IF;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 'card_stocks'::regclass
                         AND conname = 'card_stocks_id_deck_stock_fkey') THEN
            ALTER TABLE card_stocks
                ADD CONSTRAINT card_stocks_id_deck_stock_fkey
                    FOREIGN KEY (id_deck_stock) REFERENCES deck_stocks (id_deck_stock) ON DELETE CASCADE;
        END IF;
    END
$$;

-- _p_update_fk_indexes knows an index by its idx_fk_<table>_<column> name,
-- and would build a second one beside the old name.
ALTER INDEX IF EXISTS idx_fk_card_stocks_id_deck
    RENAME TO idx_fk_card_stocks_id_deck_stock;

ALTER TABLE card_stocks
    ADD COLUMN IF NOT EXISTS added_in_version integer NOT NULL DEFAULT 1;

-- Restate the foreign keys _tables records for card_stocks.
CALL _p_update_tables();

DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 'card_stocks'::regclass
                         AND conname = 'card_stocks_id_deck_stock_fkey'
                         AND confrelid = 'deck_stocks'::regclass
                         AND confdeltype = 'c') THEN
            RAISE EXCEPTION 'card_stocks.id_deck_stock does not cascade from deck_stocks.';
        END IF;
    END
$$;

-- migrate:down
