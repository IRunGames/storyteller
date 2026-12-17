-- migrate:up
DO $$
BEGIN
    RAISE NOTICE '[%] START DROP AND CREATE VIEW', clock_timestamp();

    DROP VIEW IF EXISTS v_story_scenes;
    
    -- ------------------------------------------------------------
-- A scene with everything the app asks about it in one row: the scene itself,
-- when it entered the status it holds, where that status sits in its
-- workflow, when it was finished and which finished scene of its sitting it
-- was, and the sitting itself, numbered the way the Timeline numbers it.
--
-- It exists so that no caller has to know the shape of a status workflow.
-- Four things here would otherwise have to be written out in the app, and
-- would be wrong the day a workflow is edited:
--
--   status_at     The workflow builds one <status>_at column per status,
--                 named after the key lower-cased. Which of them is "the date
--                 of this status" depends on the status the row holds, so the
--                 row is turned into jsonb and the column looked up by its
--                 computed name. A CASE over the statuses as they stand today
--                 would need a migration every time one is added.
--
--   completed_at  The same trick against the workflow's last status rather
--                 than the row's own, so it is "when this scene was finished"
--                 without the word COMPLETE appearing anywhere. A scene that
--                 was finished and then reopened keeps the stamp, which is
--                 what it is: the time it was finished.
--
--   scene_number  Which finished scene of its sitting this was, in the order
--                 they were finished. Null until a scene is finished, so a
--                 board shows numbers against the scenes that have been
--                 played and nothing against the ones still to come. A
--                 sitting's intro is scene 0 from the moment it is made, and
--                 the finished standard scenes count from 1 without it; an
--                 intro that belongs to no sitting has no number.
--
--   s_status_id   The status's place in its workflow, for ordering. Scoped to
--                 the workflow mapped to story_scenes in _tables, since two
--                 workflows may each have a status of the same name.
--
-- The scene's own columns come through as they are, search_text included, so
-- a caller selects from here instead of from the table. They are named one by
-- one rather than taken as `sc.*`: Postgres expands a star once, when the view
-- is created, so a column added to story_scenes afterwards would be missing
-- from here, unnoticed, until someone rebuilt the view. With the names written
-- out, a new story_scenes column goes into both lists below (the scenes CTE
-- and the final SELECT) and the view is rebuilt with `just view
-- v_story_scenes`; apps/web/src/db/views.test.ts fails until it is.
CREATE VIEW v_story_scenes AS
WITH workflow AS (SELECT s.s_status_id, s.status_key, s.description
                  FROM s_statuses s
                  WHERE s.s_status_workflow_id = ANY (SELECT unnest(t.s_status_workflow_ids)
                                                      FROM _tables t
                                                      WHERE t.table_name = 'story_scenes')),
     -- The end of the workflow. s_status_id counts down in the order the seed
     -- lists the statuses, so the lowest id is the last one.
     final_status AS (SELECT status_key FROM workflow ORDER BY s_status_id LIMIT 1),
     scenes AS (SELECT sc.id_story_scene,
                       sc.id_story,
                       sc.id_story_session,
                       sc.status,
                       sc.scene_title,
                       sc.scene_description,
                       sc.created_at,
                       sc.updated_at,
                       sc.id_created_by_user,
                       sc.id_updated_by_user,
                       sc.activity_log,
                       sc.pending_at,
                       sc.active_at,
                       sc.complete_at,
                       sc.search_text,
                       sc.played_time,
                       sc.length,
                       sc.tags,
                       sc.notes,
                       sc.wide_tags,
                       sc.element_view,
                       sc.card_size,
                       sc.kind,
                       (to_jsonb(sc) ->> (lower(sc.status) || '_at'))::timestamptz AS status_at,
                       (to_jsonb(sc) ->>
                        (lower((SELECT status_key FROM final_status)) || '_at'))::timestamptz
                                                                                   AS completed_at
                FROM story_scenes sc)
SELECT s.id_story_scene,
       s.id_story,
       s.id_story_session,
       s.status,
       s.scene_title,
       s.scene_description,
       s.created_at,
       s.updated_at,
       s.id_created_by_user,
       s.id_updated_by_user,
       s.activity_log,
       s.pending_at,
       s.active_at,
       s.complete_at,
       s.search_text,
       s.played_time,
       s.length,
       s.tags,
       s.notes,
       s.wide_tags,
       s.element_view,
       s.card_size,
       s.kind,
       s.status_at,
       s.completed_at,
       -- Ascending puts the unfinished ones last, so the finished scenes take
       -- 1 upwards between them and the CASE drops the numbers that would
       -- have gone to scenes that are not finished. The id breaks a tie for
       -- scenes finished in the same statement, as the seed does.
       CASE
           WHEN s.kind = 'INTRO' AND s.id_story_session IS NOT NULL THEN 0
           WHEN s.kind <> 'INTRO' AND s.completed_at IS NOT NULL
               THEN row_number()
                    OVER (PARTITION BY s.id_story_session, s.kind ORDER BY s.completed_at, s.id_story_scene)
           END                                                    AS scene_number,
       w.s_status_id,
       w.description                                              AS status_description,
       ss.title                                                   AS session_title,
       ss.updated_at                                              AS session_updated_at,
       -- The sitting's place in its story's opening order, counted exactly as
       -- sa_listStorySessions sorts, so scene and Timeline agree on which one
       -- session three is. The CASE is what makes it null for a scene that has
       -- not been played: the outer join leaves ss.id_story null, every
       -- predicate below goes null with it, nothing matches and a bare
       -- count(*) + 1 would put every waiting scene in session 1.
       CASE
           WHEN s.id_story_session IS NOT NULL
               THEN (SELECT count(*) + 1
                     FROM story_sessions earlier
                     WHERE earlier.id_story = ss.id_story
                       AND (earlier.created_at, earlier.id_story_session)
                         < (ss.created_at, ss.id_story_session))
           END                                                    AS session_number
FROM scenes s
         -- Left: a scene waiting on the board has no sitting yet.
         LEFT JOIN story_sessions ss ON ss.id_story_session = s.id_story_session
         -- Left as well, so a row holding a status the workflow no longer
         -- lists still comes back rather than vanishing from the board.
         LEFT JOIN workflow w ON w.status_key = s.status;

    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE CREATING VIEW', clock_timestamp();
END $$;

-- migrate:down

