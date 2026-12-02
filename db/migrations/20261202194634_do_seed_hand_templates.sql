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
    DELETE FROM hand_templates WHERE id_hand_template IN (-1, -2);

    RAISE NOTICE '+++    [%] Seeding hand_templates', clock_timestamp();

    -- ------------------------------------------------------------
    -- Seed data for `hand_templates`: the hands the seeded deck designs deal
    -- into (seed_deck_stocks.sql), copied into a story with its copy of the
    -- design.
    --
    -- The Palladium spell designs' (-2, -3): one Grid hand each, for the
    -- spells a caster knows, picked from the deck's unlimited Supply, so it
    -- is dealt nothing when it is made. Each card shows its text (P.P.E.,
    -- range, duration, saving throw) with its rolls, Strike and Damage, under it.
    INSERT INTO hand_templates (id_hand_template, id_deck_stock, name, id_hand_type, starting_draw)
    VALUES
        (-1, -2, 'Wizard Spells',  -1, 0),
        (-2, -3, 'Warlock Spells', -1, 0);
    -- ------------------------------------------------------------
    GET DIAGNOSTICS row_count = ROW_COUNT;

    RAISE NOTICE '>>>    [%] Rows inserted: %', CLOCK_TIMESTAMP(), row_count;

    -- ------------------------------------------------------------
    PERFORM _seed_end('hand_templates');

    RAISE NOTICE '[%] DONE SEEDING', clock_timestamp();
END $$;

-- migrate:down

