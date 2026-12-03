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

    -- The Palladium Weapons design's (-4) card types, one per category of the
    -- sheet's Weapons tab, in its order.
    INSERT INTO s_card_types (id_card_type, id_deck_design, type_title, details)
    VALUES
        (-8, -4, 'Axe',            'Axes and picks.'),
        (-9, -4, 'Pole Arm',       'Pole arms, held in both hands.'),
        (-10, -4, 'Spear',          'Spears, javelins, the trident and the lance.'),
        (-11, -4, 'Knife',          'Daggers and knives.'),
        (-12, -4, 'Short Sword',    'Short swords, sabres and scimitars.'),
        (-13, -4, 'Large Sword',    'Long and great swords.'),
        (-14, -4, 'Ball and Chain', 'Flails, the ball and chain and nunchaku.'),
        (-15, -4, 'Blunt',          'Maces, clubs and hammers.'),
        (-16, -4, 'Staff',          'Staves.'),
        (-17, -4, 'Missile',        'Bows, crossbows, the sling, the blowgun and the boomerang.'),
        (-18, -4, 'Shield',         'Shields, used to bash or thrown.'),
        (-19, -4, 'Miscellaneous',  'Tools and makeshift weapons, with no W.P. bonuses.');

    -- The Palladium Armor design's (-5) card types, one per category of the
    -- sheet's Armor tab, in its order.
    INSERT INTO s_card_types (id_card_type, id_deck_design, type_title, details)
    VALUES
        (-20, -5, 'Light',          'Cloth, padded and leather armor.'),
        (-21, -5, 'Heavy',          'Mail, scale, splint and plate armor.'),
        (-22, -5, 'Barding',        'Armor for horses and war horses.'),
        (-23, -5, 'Shield',         'Shields.'),
        (-24, -5, 'Magic',          'Enchanted armor and cloaks.');
