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
    DELETE FROM s_card_types WHERE id_card_type IN (-1, -2, -3);

    RAISE NOTICE '+++    [%] Seeding s_card_types', clock_timestamp();

    -- ------------------------------------------------------------
    -- Seed data for `s_card_types`: the Basic D&D system's (-122, see
    -- migrations/..._add_basic_dnd_system.sql) card types, one per class that
    -- casts spells, for the Basic D&D Spells deck (seed_decks.sql). The type
    -- of a spell card is who it is for.
    INSERT INTO s_card_types (id_card_type, id_system, type_title, details)
    VALUES
        (-1, -122, 'Cleric',     'Spells a cleric casts.'),
        (-2, -122, 'Magic-User', 'Spells a magic-user or an elf casts.'),
        (-3, -122, 'Druid',      'Spells a druid casts.');
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('s_card_types');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

