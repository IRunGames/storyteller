-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_cards_in_play;

    -- ------------------------------------------------------------
/*
Holds a dealt card to its story: the card's deck is in play there (the
story's own, its system's, or a catalog deck), the hand it sits in is the
story's, a card is selected only when its card allows it, and a slot is one
of the hand's. A card in the discard pile (no hand) has no slot and is not
selected.
*/
CREATE OR REPLACE FUNCTION tr_cards_in_play() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    in_play    boolean;
    selectable boolean;
    hand_story integer;
    hand_slots text[];
BEGIN
    SELECT (d.id_story = NEW.id_story)
               OR (d.id_system IS NOT NULL AND d.id_system = s.id_system)
               OR (d.id_story IS NULL AND d.id_system IS NULL),
           cs.is_selectable
    INTO in_play, selectable
    FROM card_stocks cs
             JOIN decks d ON d.id_deck = cs.id_deck
             LEFT JOIN stories s ON s.id_story = NEW.id_story
    WHERE cs.id_card_stock = NEW.id_card_stock;

    IF FOUND AND NOT COALESCE(in_play, FALSE) THEN
        RAISE EXCEPTION 'That deck is not in play in this story.';
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.id_hand IS DISTINCT FROM NEW.id_hand THEN
        NEW.is_selected := FALSE;
        IF NEW.slot IS NOT DISTINCT FROM OLD.slot THEN
            NEW.slot := NULL;
        END IF;
    END IF;

    IF NEW.id_hand IS NULL THEN
        NEW.slot := NULL;
        NEW.is_selected := FALSE;
    ELSE
        SELECT id_story, slots INTO hand_story, hand_slots
        FROM hands WHERE id_hand = NEW.id_hand;

        IF FOUND THEN
            IF hand_story <> NEW.id_story THEN
                RAISE EXCEPTION 'That hand belongs to another story.';
            END IF;
            IF NEW.slot IS NOT NULL
                AND (TG_OP = 'INSERT' OR NEW.slot IS DISTINCT FROM OLD.slot
                    OR NEW.id_hand IS DISTINCT FROM OLD.id_hand)
                AND NOT (NEW.slot = ANY (hand_slots)) THEN
                RAISE EXCEPTION 'That slot is not one of the hand''s slots.';
            END IF;
        END IF;
    END IF;

    IF NEW.is_selected
        AND (TG_OP = 'INSERT' OR NOT OLD.is_selected
            OR NEW.id_card_stock IS DISTINCT FROM OLD.id_card_stock)
        AND NOT COALESCE(selectable, FALSE) THEN
        RAISE EXCEPTION 'This card cannot be selected.';
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

