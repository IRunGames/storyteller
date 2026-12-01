-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_hands_same_story;

    -- ------------------------------------------------------------
/*
Keeps a hand inside its story: the element, the scene element (through its
scene) or the story player that owns it belongs to the hand's story, and the
deck it draws from is in play there (the story's own, its system's, or a
catalog deck). An owner that does not exist is left to the foreign keys.
*/
CREATE OR REPLACE FUNCTION tr_hands_same_story() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    owner_story integer;
    in_play     boolean;
BEGIN
    IF NEW.id_element IS NOT NULL THEN
        SELECT id_story INTO owner_story FROM elements WHERE id_element = NEW.id_element;
    ELSIF NEW.id_scene_element IS NOT NULL THEN
        SELECT s.id_story INTO owner_story
        FROM scene_elements se
                 JOIN story_scenes s ON s.id_story_scene = se.id_story_scene
        WHERE se.id_scene_element = NEW.id_scene_element;
    ELSIF NEW.id_story_player IS NOT NULL THEN
        SELECT id_story INTO owner_story FROM story_players WHERE id_story_player = NEW.id_story_player;
    END IF;

    IF owner_story IS NOT NULL AND owner_story <> NEW.id_story THEN
        RAISE EXCEPTION 'The hand''s owner belongs to another story.';
    END IF;

    IF NEW.id_deck IS NOT NULL THEN
        SELECT (d.id_story = NEW.id_story)
                   OR (d.id_system IS NOT NULL AND d.id_system = s.id_system)
                   OR (d.id_story IS NULL AND d.id_system IS NULL)
        INTO in_play
        FROM decks d
                 LEFT JOIN stories s ON s.id_story = NEW.id_story
        WHERE d.id_deck = NEW.id_deck;

        IF FOUND AND NOT COALESCE(in_play, FALSE) THEN
            RAISE EXCEPTION 'That deck is not in play in this story.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

