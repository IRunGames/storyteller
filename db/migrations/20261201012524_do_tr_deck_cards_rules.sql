-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_deck_cards_rules;

    -- ------------------------------------------------------------
/*
Rules of a story deck's card (a deck_cards row) that depend on its deck: a
STANDARD deck's card has no copies of its own (it reads as one); a SUPPLY
deck's copies cannot go below the cards of it out; its card type, if it has
one, is one of its deck's own.

An update holds the deck card's row lock before a BEFORE trigger runs, and a
deal locks the same row FOR UPDATE (tr_cards_within_copies), so a change of
copies and a deal queue up, and the count below sees every card dealt before
it. A deck card belongs to one story's deck, so every card of it counts.
*/
CREATE OR REPLACE FUNCTION tr_deck_cards_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    deck_kind decks_kind;
    cards_out integer;
    type_deck integer;
BEGIN
    SELECT kind INTO deck_kind FROM decks WHERE id_deck = NEW.id_deck;

    -- A deck that does not exist is left to the foreign key; one deleted in
    -- this statement is taking its cards with it.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF deck_kind = 'STANDARD' THEN
        NEW.copies := NULL;
    ELSIF TG_OP = 'UPDATE' AND NEW.copies IS NOT NULL
        AND NEW.copies IS DISTINCT FROM OLD.copies THEN
        SELECT count(*) INTO cards_out FROM cards WHERE id_deck_card = NEW.id_deck_card;
        IF cards_out > NEW.copies THEN
            RAISE EXCEPTION '% copies of "%" are out; copies cannot go below that.',
                cards_out, NEW.title;
        END IF;
    END IF;

    IF NEW.id_card_type IS NOT NULL THEN
        SELECT id_deck INTO type_deck FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_deck IS DISTINCT FROM NEW.id_deck THEN
            RAISE EXCEPTION 'That card type belongs to another deck.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

