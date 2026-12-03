    -- Seed data for `deck_designs`: the deck designs every database starts
    -- with.
    --
    -- -1 Basic D&D Spells: every spell of the Rules Cyclopedia's cleric,
    -- magic-user (and elf) and druid lists as a Supply of unlimited Tappable
    -- cards, its card types the classes they are for (seed_s_card_types.sql),
    -- its cards in seed_card_designs.sql. Grouped by card type (the class)
    -- and then by each card's level property, then by title. It is in the
    -- Basic D&D system's set (seed_system_deck_designs.sql). Its source is
    -- the Rules Cyclopedia.
    INSERT INTO deck_designs (id_deck_design, name, description, kind,
                              spent_returns_directly, group_by,
                              sort_column, sort_descending,
                              source_text, source_link)
    VALUES
        (-1, 'Basic D&D Spells', '', 'SUPPLY',
         false, ARRAY['card_type', 'property:level']::text[],
         'title', false,
         'D&D Rules Cyclopedia',
         'https://www.americanroads.us/DandD/DnD_Rules_Cyclopedia.pdf');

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
        (-2, 'Palladium Wizard Spells', '', 'SUPPLY',
         false, ARRAY['property:level']::text[],
         'title', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/151-200'),
        (-3, 'Palladium Warlock Spells', '', 'SUPPLY',
         false, ARRAY['card_type', 'property:level']::text[],
         'title', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/201-250');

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
