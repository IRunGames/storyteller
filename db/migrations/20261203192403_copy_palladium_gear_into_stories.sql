-- migrate:up
-- Gives each existing Palladium Fantasy 2e story (system -90) a copy of the
-- two designs just added to its system's set, Palladium Weapons (-4) and
-- Palladium Armor (-5), as a new story of the system gets them: each copy
-- with the design's card types, cards and hand template (Weapons, Armor), so
-- the story's characters can be given the hands. A design added to a set
-- later otherwise reaches an existing story only through Add deck; these two
-- are given to every story of the system by decision, as the spell decks
-- were (20261202194659_copy_palladium_spells_into_stories).
--
-- The same routine and guards: instantiate_deck_design, called with no user,
-- since the migration made the copies; a story already holding a copy of a
-- design is skipped, so a second run copies nothing twice; within a story the
-- copies are made in the set's order. Only the two designs, and only while
-- they are in the system's set.
DO
$$
    DECLARE
        pending RECORD;
        made    integer := 0;
    BEGIN
        FOR pending IN
            SELECT s.id_story, sds.id_deck_design
            FROM stories s
                     JOIN system_deck_designs sds ON sds.id_system = s.id_system
            WHERE s.id_system = -90
              AND sds.id_deck_design IN (-4, -5)
              AND NOT EXISTS (SELECT 1
                              FROM decks d
                              WHERE d.id_story = s.id_story
                                AND d.id_deck_design = sds.id_deck_design)
            ORDER BY s.id_story, sds.sort_order NULLS LAST, sds.id_deck_design
            LOOP
                PERFORM instantiate_deck_design(pending.id_deck_design, pending.id_story);
                made := made + 1;
            END LOOP;

        RAISE NOTICE 'Copied % Palladium weapon and armor design(s) into existing stories.', made;
    END
$$;

-- migrate:down

