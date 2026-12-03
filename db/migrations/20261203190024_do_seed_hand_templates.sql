-- migrate:up
DO $$
DECLARE
    row_count BIGINT;
BEGIN
    RAISE NOTICE '[%] START SEEDING', clock_timestamp();
    -- Foreign keys to and from the table off, its triggers off; _seed_end
    -- puts them back and checks every row (functions/_seed_begin.sql says why).
    PERFORM _seed_begin('hand_templates');

    RAISE NOTICE '+++    [%] clearing records', clock_timestamp();

    -- Name the ids this seed inserts; never clear by id < 0.
    DELETE FROM hand_templates WHERE id_hand_template IN (-3, -4);

    RAISE NOTICE '+++    [%] Seeding hand_templates', clock_timestamp();

    -- ------------------------------------------------------------
    -- Only the Palladium Weapons and Palladium Armor rows of
    -- seed_hand_templates.sql: the other designs' rows went in with earlier
    -- migrations and are left as they are.
    --
    -- The Palladium Weapons and Palladium Armor designs' (-4, -5): one Grid
    -- hand each, for what a character carries and wears, picked from the
    -- deck's unlimited Supply, so it is dealt nothing when it is made.
    INSERT INTO hand_templates (id_hand_template, id_deck_design, name, id_hand_type, starting_draw)
    VALUES
        (-3, -4, 'Weapons', -1, 0),
        (-4, -5, 'Armor',   -1, 0);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('hand_templates');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

