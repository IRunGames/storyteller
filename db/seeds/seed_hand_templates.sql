    -- Seed data for `hand_templates`: the hands the seeded deck designs deal
    -- into (seed_deck_designs.sql), copied into a story with its copy of the
    -- design.
    --
    -- The Palladium spell designs' (-2, -3): one Grid hand each, for the
    -- spells a caster knows, picked from the deck's unlimited Supply, so it
    -- is dealt nothing when it is made. Each card shows its text (P.P.E.,
    -- range, duration, saving throw) with its rolls, Strike and Damage, under it.
    INSERT INTO hand_templates (id_hand_template, id_deck_design, name, id_hand_type, starting_draw)
    VALUES
        (-1, -2, 'Wizard Spells',  -1, 0),
        (-2, -3, 'Warlock Spells', -1, 0);
