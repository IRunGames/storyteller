-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('decks');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM decks WHERE id_deck IN (-1);

    RAISE NOTICE '+++    [%] Seeding decks', clock_timestamp();

    -- ------------------------------------------------------------
    -- Seed data for `decks`: decks every database starts with.
    --
    -- -1 Basic D&D Spells, on the Basic D&D system (-122): every spell of the
    -- Rules Cyclopedia's cleric, magic-user (and elf) and druid lists as a
    -- Supply of unlimited Tappable cards, its card type the class it is for
    -- (seed_s_card_types.sql), its cards in seed_card_stocks.sql. Sorted by
    -- tags (each card's spell level), then title.
    INSERT INTO decks (id_deck, id_system, id_story, name, description, kind,
                       spent_returns_directly, sort_by_tags, sort_tags,
                       sort_column, sort_descending)
    VALUES
        (-1, -122, NULL, 'Basic D&D Spells', '', 'SUPPLY',
         false, true, '{}'::text[],
         'title', false);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('decks');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

