    -- Seed data for `s_card_types`: the card types of the seeded deck designs
    -- (seed_deck_designs.sql).
    --
    -- The Basic D&D Spells design's (-1), one per class that casts spells: the
    -- type of a spell card is who it is for.
    INSERT INTO s_card_types (id_card_type, id_deck_design, type_title, details)
    VALUES
        (-1, -1, 'Cleric',     'Spells a cleric casts.'),
        (-2, -1, 'Magic-User', 'Spells a magic-user or an elf casts.'),
        (-3, -1, 'Druid',      'Spells a druid casts.');

    -- The Palladium Warlock Spells design's (-3) card types, one per element:
    -- a warlock spell's type is the element it belongs to.
    INSERT INTO s_card_types (id_card_type, id_deck_design, type_title, details)
    VALUES
        (-4, -3, 'Air',   'Spells of an air warlock.'),
        (-5, -3, 'Earth', 'Spells of an earth warlock.'),
        (-6, -3, 'Fire',  'Spells of a fire warlock.'),
        (-7, -3, 'Water', 'Spells of a water warlock.');
