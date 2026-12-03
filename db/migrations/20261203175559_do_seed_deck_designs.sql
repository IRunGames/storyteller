-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
    -- The design's version before the seed, which re-inserting it would put
    -- back to 1.
    was_version INTEGER;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('deck_designs');

    SELECT version INTO was_version FROM deck_designs WHERE id_deck_design = -3;

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM deck_designs WHERE id_deck_design IN (-3);

    RAISE NOTICE '+++    [%] Seeding deck_designs', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium Warlock Spells row of seed_deck_designs.sql, which
    -- is now grouped by element (card type) and then by level, and sorted by
    -- title: Basic D&D Spells and Palladium Wizard Spells are left as they
    -- are.
    --
    -- -2 Palladium Wizard Spells and -3 Palladium Warlock Spells: every
    -- wizard spell (levels 1 to 15 and the Spells of Legend) and every
    -- warlock spell (levels 1 to 8, of air, earth, fire and water) of
    -- Palladium Fantasy 2e as a Supply of unlimited Static cards, their cards
    -- in seed_card_designs.sql; the warlock design's card types are the
    -- elements (seed_s_card_types.sql). The wizard's is grouped by its
    -- cards' level property (numbers first, so level 10 follows level 9,
    -- then "Legend"), the warlock's by element (card type) and then by
    -- level; both sort a group's spells by title. Both need Palladium's
    -- Attack stat block, whose Strike their cards' Strike rolls add, and
    -- both are in the Palladium Fantasy 2e system's set
    -- (seed_system_deck_designs.sql), each with a hand template
    -- (seed_hand_templates.sql).
    INSERT INTO deck_designs (id_deck_design, name, description, kind,
                              spent_returns_directly, group_by,
                              sort_column, sort_descending, stat_block_needs,
                              source_text, source_link)
    VALUES
        (-3, 'Palladium Warlock Spells', '', 'SUPPLY',
         false, ARRAY['card_type', 'property:level']::text[],
         'title', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/201-250');
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('deck_designs');

    -- The re-inserted design starts again at version 1. Give it the version
    -- it had, raised once, as a save of its settings would
    -- (functions/tr_deck_version.sql), so a story's copy says the design has
    -- moved on and Update offers it the new grouping and sort. A design that
    -- was not there before is new, and stays at 1.
    UPDATE deck_designs
    SET version   = coalesce(was_version + 1, 1),
        edited_at = now()
    WHERE id_deck_design = -3;

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

