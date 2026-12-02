-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('s_card_types');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM s_card_types WHERE id_card_type IN (-4, -5, -6, -7);

    RAISE NOTICE '+++    [%] Seeding s_card_types', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium rows of seed_s_card_types.sql: the Basic D&D rows
    -- went in with 20261130181834_do_seed_s_card_types.sql and are left as they are.
    --
    -- The Palladium Warlock Spells design's (-3) card types, one per element:
    -- a warlock spell's type is the element it belongs to.
    INSERT INTO s_card_types (id_card_type, id_deck_stock, type_title, details)
    VALUES
        (-4, -3, 'Air',   'Spells of an air warlock.'),
        (-5, -3, 'Earth', 'Spells of an earth warlock.'),
        (-6, -3, 'Fire',  'Spells of a fire warlock.'),
        (-7, -3, 'Water', 'Spells of a water warlock.');
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('s_card_types');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

