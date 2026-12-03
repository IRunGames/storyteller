/*
Rules of a deck design's card (a card_designs row) that depend on its design:
a STANDARD design's card has no copies of its own (it reads as one), and its
card type, if it has one, is one of its design's own. A design is never dealt
from, so a SUPPLY design's copies answer to no cards out; a story's copy of
the card does (tr_deck_cards_rules).
*/
CREATE OR REPLACE FUNCTION tr_card_designs_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    design_kind deck_designs_kind;
    type_design integer;
BEGIN
    SELECT kind INTO design_kind FROM deck_designs WHERE id_deck_design = NEW.id_deck_design;

    -- A design that does not exist is left to the foreign key; one deleted
    -- in this statement is taking its cards with it.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF design_kind = 'STANDARD' THEN
        NEW.copies := NULL;
    END IF;

    IF NEW.id_card_type IS NOT NULL THEN
        SELECT id_deck_design INTO type_design FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_design IS DISTINCT FROM NEW.id_deck_design THEN
            RAISE EXCEPTION 'That card type belongs to another deck.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
