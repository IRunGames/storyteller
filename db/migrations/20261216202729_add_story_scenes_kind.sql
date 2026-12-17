-- migrate:up

-- story_scenes.kind: what sort of scene this is. STANDARD is every scene
-- there has been so far; INTRO is the one scene a sitting opens on, before
-- the first standard scene, showing a recap of the previous session above
-- its stacks. The intro is scene 0 of its session and the standard scenes
-- count from 1 without it (see v_story_scenes).
--
-- The column is the metatable's kind feature, as decks.kind is: declaring
-- kind_values makes _p_update_tables_kinds() build the story_scenes_kind enum
-- and the column, NOT NULL, defaulting to the first value. A plain varchar
-- named kind would make _p_update_tables raise for every table afterwards.
-- Rows already there take STANDARD.
CALL _p_set_and_update_table_features('story_scenes',
    p_kind_values := ARRAY['STANDARD', 'INTRO']);

-- _p_update_tables_kinds() reports a failure as a notice and goes on, so
-- the result is checked here.
DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM _tables
                       WHERE table_name = 'story_scenes'
                         AND kind_values = '{STANDARD,INTRO}')
            OR NOT EXISTS (SELECT 1
                           FROM information_schema.columns
                           WHERE table_schema = current_schema()
                             AND table_name = 'story_scenes'
                             AND column_name = 'kind'
                             AND udt_name = 'story_scenes_kind') THEN
            RAISE EXCEPTION 'story_scenes is missing its kind.';
        END IF;
    END
$$;

-- A session takes one intro. The index is partial so that intros which
-- belong to no session yet (id_story_session null, as a scene waiting on the
-- board has none) do not collide with one another.
--
-- v_story_scenes repeats every column of story_scenes, so it is rebuilt with
-- this one in the migration that follows this one.
CREATE UNIQUE INDEX IF NOT EXISTS story_scenes_one_intro_per_session
    ON story_scenes (id_story_session)
    WHERE kind = 'INTRO';

COMMENT ON COLUMN story_scenes.kind IS
    'STANDARD or INTRO. A session takes one INTRO, which is scene 0 of it.';

-- migrate:down
