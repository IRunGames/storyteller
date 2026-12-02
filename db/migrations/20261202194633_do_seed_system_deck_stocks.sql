-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('system_deck_stocks');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM system_deck_stocks WHERE id_system = -90 AND id_deck_stock IN (-2, -3);

    RAISE NOTICE '+++    [%] Seeding system_deck_stocks', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium rows of seed_system_deck_stocks.sql: the Basic D&D row went
    -- in when 20261201005742_rename_decks_to_deck_stocks.sql made the table,
    -- and is left as it is.
    --
    -- Palladium Fantasy 2e (-90, seed_systems.sql): Palladium Wizard Spells
    -- (-2), then Palladium Warlock Spells (-3).
    INSERT INTO system_deck_stocks (id_system, id_deck_stock, sort_order)
    VALUES
        (-90, -2, 1),
        (-90, -3, 2);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('system_deck_stocks');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

