-- migrate:up

-- Games played on a hand-made Basic D&D system move to the seeded one (-122,
-- 20261130181729_add_basic_dnd_system.sql), and the hand-made system goes, so
-- there is one Basic D&D and the seeded Basic D&D Spells deck is in play in
-- every Basic D&D game.
--
-- Basic D&D was first made in the app rather than by a seed, so its id is
-- not the same in every database. It is found by what it is called: named
-- Dungeons and Dragons (or Dungeons & Dragons, or D&D), version Basic, any
-- variant, and not -122 itself.
--
-- For each one found, oldest first:
--   * its stat block template is carried onto -122 (from the system with the
--     most games when there are several), so the games keep the template
--     their stat blocks were made with;
--   * its standard tags join -122's;
--   * its stories move to -122 (tr_stories_system_changed runs as for any
--     change of system; it has nothing to return, since the system has no
--     decks, as checked below);
--   * element and scene element stat blocks kept under its id are kept under
--     -122 instead, so no value is lost;
--   * players who list it among their systems list -122 instead;
--   * it is deleted.
-- One that still has decks or card types stops the migration instead of
-- losing them to the cascade: move or delete those first.
--
-- Idempotent: once moved, nothing matches, and a second run changes nothing.
DO $$
DECLARE
    old              RECORD;
    old_key          TEXT;
    template_carried BOOLEAN := FALSE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM systems WHERE id_system = -122) THEN
        RAISE EXCEPTION 'System -122 (Dungeons & Dragons Basic) is missing; run 20261130181729_add_basic_dnd_system first.';
    END IF;

    FOR old IN
        SELECT s.id_system, s.stat_block_definition, s.standard_tags
        FROM systems s
        WHERE s.id_system <> -122
          AND lower(btrim(s.system_name)) IN ('dungeons and dragons', 'dungeons & dragons', 'd&d')
          AND lower(btrim(coalesce(s.system_version, ''))) = 'basic'
        ORDER BY (SELECT count(*) FROM stories st WHERE st.id_system = s.id_system) DESC,
                 s.id_system
    LOOP
        old_key := old.id_system::TEXT;
        RAISE NOTICE 'Moving Basic D&D system % onto -122', old.id_system;

        IF EXISTS (SELECT 1 FROM decks WHERE id_system = old.id_system)
           OR EXISTS (SELECT 1 FROM s_card_types WHERE id_system = old.id_system) THEN
            RAISE EXCEPTION
                'System % (Basic D&D, made by hand) still has decks or card types; move or delete them before this migration.',
                old.id_system;
        END IF;

        IF NOT template_carried
           AND old.stat_block_definition IS NOT NULL
           AND old.stat_block_definition <> '{"groups": []}'::jsonb THEN
            UPDATE systems
            SET stat_block_definition = old.stat_block_definition,
                updated_at            = NOW()
            WHERE id_system = -122
              AND stat_block_definition IS DISTINCT FROM old.stat_block_definition;
            template_carried := TRUE;
        END IF;

        UPDATE systems
        SET standard_tags = ARRAY(SELECT DISTINCT unnest(standard_tags || old.standard_tags) ORDER BY 1),
            updated_at    = NOW()
        WHERE id_system = -122
          AND NOT (standard_tags @> old.standard_tags);

        UPDATE stories SET id_system = -122 WHERE id_system = old.id_system;

        -- Stat blocks are kept by system id, then group; a group under both
        -- keys keeps the old system's values.
        UPDATE elements
        SET stat_blocks = (stat_blocks - old_key)
                          || jsonb_build_object('-122',
                                 coalesce(stat_blocks -> '-122', '{}'::jsonb) || (stat_blocks -> old_key))
        WHERE stat_blocks ? old_key;
        UPDATE scene_elements
        SET stat_blocks = (stat_blocks - old_key)
                          || jsonb_build_object('-122',
                                 coalesce(stat_blocks -> '-122', '{}'::jsonb) || (stat_blocks -> old_key))
        WHERE stat_blocks ? old_key;

        INSERT INTO user_systems (id_user, id_system)
        SELECT id_user, -122 FROM user_systems WHERE id_system = old.id_system
        ON CONFLICT (id_user, id_system) DO NOTHING;
        DELETE FROM user_systems WHERE id_system = old.id_system;

        DELETE FROM systems WHERE id_system = old.id_system;
    END LOOP;
END $$;

-- migrate:down
