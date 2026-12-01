/*
Holds a dealt card to its story: its deck card's deck is one of the story's
decks, the hand it sits in is the story's, a card is selected only when its
deck card allows it, and a slot is one of the hand's. A card in the discard
pile (no hand) has no slot and is not selected, and a card that changes hand
leaves its selection, and its slot unless the move names one, behind.
*/
CREATE OR REPLACE FUNCTION tr_cards_in_play() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    deck_story integer;
    selectable boolean;
    hand_story integer;
    hand_slots text[];
BEGIN
    -- Shared locks, story first, then deck: the order every deal takes them
    -- in (tr_cards_within_copies then locks the deck card), so a deal waits
    -- for a change to the story or the deck in progress, and an edit to the
    -- deck, which locks the story and then the deck FOR UPDATE, waits for it.
    PERFORM 1 FROM stories WHERE id_story = NEW.id_story FOR SHARE;

    SELECT d.id_story, dc.is_selectable
    INTO deck_story, selectable
    FROM deck_cards dc
             JOIN decks d ON d.id_deck = dc.id_deck
    WHERE dc.id_deck_card = NEW.id_deck_card
        FOR SHARE OF d;

    IF FOUND AND deck_story <> NEW.id_story THEN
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
            OR NEW.id_deck_card IS DISTINCT FROM OLD.id_deck_card)
        AND NOT COALESCE(selectable, FALSE) THEN
        RAISE EXCEPTION 'This card cannot be selected.';
    END IF;

    RETURN NEW;
END;
$$;
