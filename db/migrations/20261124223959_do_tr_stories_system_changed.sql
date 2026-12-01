-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_stories_system_changed;

    -- ------------------------------------------------------------
/*
When a story changes system, what it held of the old system's decks goes
back: its dealt cards of those decks are deleted, hands drawing from those
decks stop drawing from any, and the story's own decks' cards drop card
types of the old system.
*/
CREATE OR REPLACE FUNCTION tr_stories_system_changed() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
BEGIN
    IF OLD.id_system IS NULL THEN
        RETURN NULL;
    END IF;

    DELETE FROM cards c
    USING card_stocks cs, decks d
    WHERE c.id_story = NEW.id_story
      AND cs.id_card_stock = c.id_card_stock
      AND d.id_deck = cs.id_deck
      AND d.id_system = OLD.id_system;

    UPDATE hands h
    SET id_deck = NULL
    FROM decks d
    WHERE h.id_story = NEW.id_story
      AND d.id_deck = h.id_deck
      AND d.id_system = OLD.id_system;

    UPDATE card_stocks cs
    SET id_card_type = NULL
    FROM decks d, s_card_types t
    WHERE d.id_deck = cs.id_deck
      AND d.id_story = NEW.id_story
      AND t.id_card_type = cs.id_card_type
      AND t.id_system = OLD.id_system;

    RETURN NULL;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

