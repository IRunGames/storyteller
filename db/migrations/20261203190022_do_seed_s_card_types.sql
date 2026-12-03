-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('s_card_types');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM s_card_types WHERE id_card_type IN (SELECT generate_series(-24, -8));

    RAISE NOTICE '+++    [%] Seeding s_card_types', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium Weapons and Palladium Armor rows of
    -- seed_s_card_types.sql: the other designs' rows went in with earlier
    -- migrations and are left as they are.
    --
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
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('s_card_types');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

