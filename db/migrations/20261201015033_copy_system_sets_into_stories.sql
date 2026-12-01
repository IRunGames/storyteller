-- migrate:up
-- Gives each existing story a copy of every design in its system's set (spec
-- Schema 10, call 3): Basic D&D's stories get Basic D&D Spells. From here on
-- a new story gets its system's set as it is made, and a design added to a
-- set later reaches existing stories only through Import.
--
-- One copy routine, instantiate_deck_stock, called with no user: the migration made
-- these copies. A story already holding a copy of a design is skipped, so a
-- second run copies nothing twice; with no sets or no stories it copies
-- nothing. Within a story the copies are made in the set's order.
DO
$$
    DECLARE
        pending RECORD;
        made    integer := 0;
    BEGIN
        FOR pending IN
            SELECT s.id_story, sds.id_deck_stock
            FROM stories s
                     JOIN system_deck_stocks sds ON sds.id_system = s.id_system
            WHERE NOT EXISTS (SELECT 1
                              FROM decks d
                              WHERE d.id_story = s.id_story
                                AND d.id_deck_stock = sds.id_deck_stock)
            ORDER BY s.id_story, sds.sort_order NULLS LAST, sds.id_deck_stock
            LOOP
                PERFORM instantiate_deck_stock(pending.id_deck_stock, pending.id_story);
                made := made + 1;
            END LOOP;

        RAISE NOTICE 'Copied % design(s) of their systems'' sets into existing stories.', made;
    END
$$;

-- migrate:down

