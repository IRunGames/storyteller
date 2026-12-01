    -- Seed data for `s_card_types`: the card types of the Basic D&D Spells
    -- design (-1, seed_deck_stocks.sql), one per class that casts spells. The
    -- type of a spell card is who it is for.
    INSERT INTO s_card_types (id_card_type, id_deck_stock, type_title, details)
    VALUES
        (-1, -1, 'Cleric',     'Spells a cleric casts.'),
        (-2, -1, 'Magic-User', 'Spells a magic-user or an elf casts.'),
        (-3, -1, 'Druid',      'Spells a druid casts.');
