    -- Seed data for `deck_stocks`: the deck designs every database starts
    -- with.
    --
    -- -1 Basic D&D Spells: every spell of the Rules Cyclopedia's cleric,
    -- magic-user (and elf) and druid lists as a Supply of unlimited Tappable
    -- cards, its card types the classes they are for (seed_s_card_types.sql),
    -- its cards in seed_card_stocks.sql. Sorted by tags (each card's spell
    -- level), then title. It is in the Basic D&D system's set
    -- (seed_system_deck_stocks.sql).
    INSERT INTO deck_stocks (id_deck_stock, name, description, kind,
                             spent_returns_directly, sort_by_tags, sort_tags,
                             sort_column, sort_descending)
    VALUES
        (-1, 'Basic D&D Spells', '', 'SUPPLY',
         false, true, '{}'::text[],
         'title', false);
