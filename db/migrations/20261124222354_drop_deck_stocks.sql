-- migrate:up
-- Drop deck_stocks, a lone id_stock column left from an earlier design. The
-- decks and card_stocks tables replace it.
--
-- Skipped when the table is absent; raises if it holds rows rather than
-- discard them.

DO
$$
    BEGIN
        IF to_regclass('deck_stocks') IS NULL THEN
            RAISE NOTICE 'deck_stocks is already dropped; skipping.';
            RETURN;
        END IF;

        IF EXISTS (SELECT 1 FROM deck_stocks) THEN
            RAISE EXCEPTION 'Cannot drop deck_stocks: it holds rows.';
        END IF;

        DROP TABLE deck_stocks;
    END
$$;

-- Keep the _tables metatable in step.
DELETE
FROM _tables
WHERE table_name = 'deck_stocks';

CALL _p_update_tables();

-- migrate:down
