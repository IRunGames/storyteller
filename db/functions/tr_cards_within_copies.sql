/*
Holds the cards dealt of one deck card to its copies. A STANDARD deck's card
reads as one copy; a SUPPLY deck's has its copies, NULL meaning no limit.
Every card of the deck card counts: a deck card belongs to one story's deck,
so all its cards are that story's, and two copies of one design in a story
are two decks, each with deck cards of its own.

The deck card is locked first (FOR UPDATE), so two deals of the same card
queue up: the second waits for the first to commit, and under READ COMMITTED
its count then sees the first's row. tr_biu_cards_in_play has already locked
the story and the deck FOR SHARE (BEFORE triggers fire in name order), so a
deal takes its locks story, deck, deck card.
*/
CREATE OR REPLACE FUNCTION tr_cards_within_copies() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    card_title text;
    deck_kind  decks_kind;
    card_limit integer;
    dealt      integer;
BEGIN
    SELECT dc.title, d.kind, dc.copies
    INTO card_title, deck_kind, card_limit
    FROM deck_cards dc
             JOIN decks d ON d.id_deck = dc.id_deck
    WHERE dc.id_deck_card = NEW.id_deck_card
        FOR UPDATE OF dc;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF deck_kind = 'STANDARD' THEN
        card_limit := 1;
    END IF;

    IF card_limit IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT count(*) INTO dealt
    FROM cards
    WHERE id_deck_card = NEW.id_deck_card
      AND (TG_OP = 'INSERT' OR id_card <> NEW.id_card);

    IF dealt >= card_limit THEN
        RAISE EXCEPTION 'No copies of "%" are left in the deck.', card_title;
    END IF;

    RETURN NEW;
END;
$$;
