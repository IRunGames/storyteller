-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_cards_within_copies;

    -- ------------------------------------------------------------
/*
Holds the cards dealt of one card to its copies, per story. A STANDARD deck's
card reads as one copy; a SUPPLY deck's copies, NULL meaning no limit.

The card_stocks row is locked first (FOR UPDATE), so two deals of the same
card queue up: the second waits for the first to commit, and under READ
COMMITTED its count then sees the first's row.
*/
CREATE OR REPLACE FUNCTION tr_cards_within_copies() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    stock_title text;
    stock_kind  decks_kind;
    stock_limit integer;
    dealt       integer;
BEGIN
    SELECT cs.title, d.kind, cs.copies
    INTO stock_title, stock_kind, stock_limit
    FROM card_stocks cs
             JOIN decks d ON d.id_deck = cs.id_deck
    WHERE cs.id_card_stock = NEW.id_card_stock
        FOR UPDATE OF cs;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF stock_kind = 'STANDARD' THEN
        stock_limit := 1;
    END IF;

    IF stock_limit IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT count(*) INTO dealt
    FROM cards
    WHERE id_card_stock = NEW.id_card_stock
      AND id_story = NEW.id_story
      AND (TG_OP = 'INSERT' OR id_card <> NEW.id_card);

    IF dealt >= stock_limit THEN
        RAISE EXCEPTION 'No copies of "%" are left in the deck.', stock_title;
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

