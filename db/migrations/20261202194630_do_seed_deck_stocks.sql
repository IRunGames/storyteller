-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('deck_stocks');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM deck_stocks WHERE id_deck_stock IN (-2, -3);

    RAISE NOTICE '+++    [%] Seeding deck_stocks', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium rows of seed_deck_stocks.sql: the Basic D&D rows
    -- went in with 20261130181835_do_seed_decks.sql and are left as they are.
    --
    -- -2 Palladium Wizard Spells and -3 Palladium Warlock Spells: every
    -- wizard spell (levels 1 to 15 and the Spells of Legend) and every
    -- warlock spell (levels 1 to 8, of air, earth, fire and water) of
    -- Palladium Fantasy 2e as a Supply of unlimited Static cards, their cards
    -- in seed_card_stocks.sql; the warlock design's card types are the
    -- elements (seed_s_card_types.sql). Sorted by their level tags, listed in
    -- order so level 10 follows level 9; then the wizard's by title, the
    -- warlock's by card type, an element's spells together in the book's
    -- order. Both need Palladium's Attack stat block, whose Strike their
    -- cards' Strike rolls add, and both are in the Palladium Fantasy 2e
    -- system's set (seed_system_deck_stocks.sql), each with a hand template
    -- (seed_hand_templates.sql).
    INSERT INTO deck_stocks (id_deck_stock, name, description, kind,
                             spent_returns_directly, sort_by_tags, sort_tags,
                             sort_column, sort_descending, stat_block_needs,
                             source_text, source_link)
    VALUES
        (-2, 'Palladium Wizard Spells', '', 'SUPPLY',
         false, true, ARRAY['level 1', 'level 2', 'level 3', 'level 4', 'level 5', 'level 6',
               'level 7', 'level 8', 'level 9', 'level 10', 'level 11', 'level 12',
               'level 13', 'level 14', 'level 15', 'legend']::text[],
         'title', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/151-200'),
        (-3, 'Palladium Warlock Spells', '', 'SUPPLY',
         false, true, ARRAY['level 1', 'level 2', 'level 3', 'level 4', 'level 5', 'level 6',
               'level 7', 'level 8']::text[],
         'card_type', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/201-250');
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('deck_stocks');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

