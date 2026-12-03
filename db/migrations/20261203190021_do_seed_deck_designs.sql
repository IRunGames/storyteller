-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('deck_designs');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM deck_designs WHERE id_deck_design IN (-4, -5);

    RAISE NOTICE '+++    [%] Seeding deck_designs', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium Weapons and Palladium Armor rows of
    -- seed_deck_designs.sql: the other designs' rows went in with earlier
    -- migrations and are left as they are.
    --
    -- -4 Palladium Weapons and -5 Palladium Armor: the weapons and the armor
    -- of Palladium Fantasy 2e (book pages 268 to 271, with the shields of page
    -- 61, the blowgun and boomerang of page 62 and the magic armor of page
    -- 249), from the sheet "Palladium Fantasy 2E Weapons & Armor Deck", tabs
    -- Weapons and Armor. Each is a Supply of unlimited cards, so any
    -- character can take any of them, its card types the sheet's categories
    -- (seed_s_card_types.sql) and its cards in seed_card_designs.sql; each
    -- groups its cards by card type and sorts them by title. Weapons needs
    -- Palladium's Attack stat block, whose Strike its cards' Strike rolls
    -- add. The description is the rules note under each tab. Both are in the
    -- Palladium Fantasy 2e system's set after its spell decks
    -- (seed_system_deck_designs.sql), each with a hand template
    -- (seed_hand_templates.sql).
    INSERT INTO deck_designs (id_deck_design, name, description, kind,
                              spent_returns_directly, group_by,
                              sort_column, sort_descending, stat_block_needs,
                              source_text, source_link)
    VALUES
        (-4, 'Palladium Weapons',
         'Giant weapons (troll, ogre, Wolfen) do one additional die of damage. Gnome-sized weapons do 1D4 (knives, short swords, blunt, staves, axes, sling, spears, short bow) or 1D6 (large swords, ball and chain, pole arms, crossbow). Weapons not designed for throwing have a 20 ft range at -1 to strike.',
         'SUPPLY',
         false, ARRAY['card_type']::text[],
         'title', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/251-300'),
        (-5, 'Palladium Armor',
         'Damaged armor: at half S.D.C. the A.R. drops by 2; at one-third S.D.C. it drops by 2 more. Light armor can add up to +20 S.D.C. (90 gold, +8 lb); heavy armor up to +50 S.D.C. (100 gold and +8 lb per 10). Dwarven armor costs 30% more, kobold 20% more.',
         'SUPPLY',
         false, ARRAY['card_type']::text[],
         'title', false, '[]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/251-300');
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('deck_designs');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

