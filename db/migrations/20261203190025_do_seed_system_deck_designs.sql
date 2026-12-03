-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('system_deck_designs');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM system_deck_designs WHERE id_system = -90 AND id_deck_design IN (-4, -5);

    RAISE NOTICE '+++    [%] Seeding system_deck_designs', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium Weapons and Palladium Armor rows of
    -- seed_system_deck_designs.sql: the other designs' rows went in with earlier
    -- migrations and are left as they are.
    --
    -- Palladium Fantasy 2e (-90) again: Palladium Weapons (-4) and Palladium
    -- Armor (-5), after its spell decks.
    INSERT INTO system_deck_designs (id_system, id_deck_design, sort_order)
    VALUES
        (-90, -4, 3),
        (-90, -5, 4);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('system_deck_designs');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

