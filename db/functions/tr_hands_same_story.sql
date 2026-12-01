/*
Keeps a hand inside its story: the element, the scene element (through its
scene) or the story player that owns it belongs to the hand's story, and its
home deck, if it has one, is one of the story's decks. An owner or a deck
that does not exist is left to the foreign keys.
*/
CREATE OR REPLACE FUNCTION tr_hands_same_story() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    owner_story integer;
    deck_story  integer;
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
        -- Shared locks, story first, then deck: the order every deal takes
        -- them in, so a hand waits for a change to either in progress.
        PERFORM 1 FROM stories WHERE id_story = NEW.id_story FOR SHARE;
        SELECT id_story INTO deck_story FROM decks WHERE id_deck = NEW.id_deck FOR SHARE;

        IF FOUND AND deck_story <> NEW.id_story THEN
            RAISE EXCEPTION 'That deck is not in play in this story.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
