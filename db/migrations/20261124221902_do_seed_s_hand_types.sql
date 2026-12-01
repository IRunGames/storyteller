-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('s_hand_types');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM s_hand_types WHERE id_hand_type IN (-1,-2,-3,-4,-5,-6,-7,-8);

    RAISE NOTICE '+++    [%] Seeding s_hand_types', clock_timestamp();

    -- ------------------------------------------------------------
    -- Seed data for `s_hand_types`: the eight layouts a hand can take.
    -- custom_properties carries the defaults a layout needs: the slot names
    -- of a character hand, the states of a stack.
    INSERT INTO s_hand_types (id_hand_type, type_title, details, custom_properties)
    VALUES
        (-1, 'grid',           'A wrapping grid of cards',                       NULL),
        (-2, 'block',          'One horizontal row that scrolls sideways',       NULL),
        (-3, 'block-vertical', 'One vertical column',                            NULL),
        (-4, 'character',      'Equipment slots, one card in each',              '{"slots": ["Head", "Body", "Main hand", "Off hand"]}'::jsonb),
        (-5, 'select',         'A dropdown of selectable cards; one is active',  NULL),
        (-6, 'track',          'A sequence with one card showing',               NULL),
        (-7, 'current',        'Current effects, toggled on and off',            NULL),
        (-8, 'stack',          'A pile that opens and closes',                   '{"states": ["open", "closed"]}'::jsonb);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('s_hand_types');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

