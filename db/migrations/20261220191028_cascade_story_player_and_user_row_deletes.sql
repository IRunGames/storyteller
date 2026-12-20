-- migrate:up

-- Deleting a story was refused by story_players_stories_id_story_fk: a seat
-- at the story, with no rule for what happens to it when the story goes.
-- Five foreign keys had no such rule, each on a row that means nothing
-- without its parent, so each now deletes with it:
--
--   story_players.id_story     -> stories   a seat at a story
--   story_players.id_user      -> s_users   a seat held by a user
--   user_preferences.id_user   -> s_users   a user's settings
--   user_systems.id_user       -> s_users   a system a user chose
--   user_systems.id_system     -> systems   a system a user chose
--
-- The keys onto the lookup tables (s_hand_types, s_user_types,
-- s_status_workflows) are left refusing, on purpose: a type or a workflow
-- still in use is not to be deleted.
--
-- Each key is dropped and added again in one statement, so its column is
-- never without it, and only while it does not cascade yet, so running this
-- again changes nothing.
DO $$
DECLARE
    fk record;
BEGIN
    FOR fk IN
        SELECT * FROM (VALUES
            ('story_players',    'story_players_stories_id_story_fk', 'id_story',  'stories',  'id_story'),
            ('story_players',    'story_players_users_id_user_fk',    'id_user',   's_users',  'id_user'),
            ('user_preferences', 'user_preferences_id_user_fkey',     'id_user',   's_users',  'id_user'),
            ('user_systems',     'user_systems_id_user_fkey',         'id_user',   's_users',  'id_user'),
            ('user_systems',     'user_systems_id_system_fkey',       'id_system', 'systems',  'id_system')
        ) AS t (child, conname, col, parent, parent_col)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = fk.child::regclass
              AND conname = fk.conname
              AND confdeltype = 'c'
        ) THEN
            EXECUTE format(
                'ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I, '
                'ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I (%I) ON DELETE CASCADE',
                fk.child, fk.conname, fk.conname, fk.col, fk.parent, fk.parent_col
            );
        END IF;
    END LOOP;
END
$$;

-- stories.id_system named a system with no foreign key behind it, so
-- deleting a system left its stories pointing at nothing. It is one now,
-- and a story whose system is deleted stays, with no system. No story
-- names a missing system, locally or in production, so nothing is blanked
-- to add it.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'stories'::regclass
          AND conname = 'stories_id_system_fkey'
    ) THEN
        ALTER TABLE stories
            ADD CONSTRAINT stories_id_system_fkey
            FOREIGN KEY (id_system) REFERENCES systems (id_system) ON DELETE SET NULL;
    END IF;
END
$$;

-- migrate:down
