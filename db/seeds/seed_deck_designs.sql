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
    -- elements (seed_s_card_types.sql). Both are grouped by their cards'
    -- level property (numbers first, so level 10 follows level 9, then
    -- "Legend"); the wizard's then by title, the warlock's by element (card
    -- type) and then in Manual order, an element's spells in the book's
    -- order. Both need Palladium's Attack stat block, whose Strike their
    -- cards' Strike rolls add, and both are in the Palladium Fantasy 2e
    -- system's set (seed_system_deck_designs.sql), each with a hand template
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
         false, ARRAY['property:level', 'card_type']::text[],
         'sort_order', false, '[{"idSystem": -90, "group": "attack"}]'::jsonb,
         'Palladium Fantasy RPG, 2nd Edition',
         'https://anyflip.com/tjbvk/zuqu/basic/201-250');
