-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_card_stocks_rules;

    -- ------------------------------------------------------------
/*
Rules of a card (a card_stocks row) that depend on its deck: a STANDARD
deck's card has no copies of its own (it reads as one); a SUPPLY deck's copies
cannot go below the most of it dealt in any one story; its card type belongs
to the deck's system (a story deck's, to its story's system), and a catalog
deck's card has none.
*/
CREATE OR REPLACE FUNCTION tr_card_stocks_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    deck_kind   decks_kind;
    deck_system integer;
    deck_story  integer;
    owner_system integer;
    most_out    integer;
    type_system integer;
BEGIN
    SELECT kind, id_system, id_story INTO deck_kind, deck_system, deck_story
    FROM decks WHERE id_deck = NEW.id_deck;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF deck_kind = 'STANDARD' THEN
        NEW.copies := NULL;
    ELSIF NEW.copies IS NOT NULL AND TG_OP = 'UPDATE' THEN
        SELECT max(n) INTO most_out
        FROM (SELECT count(*) AS n FROM cards WHERE id_card_stock = NEW.id_card_stock GROUP BY id_story) c;
        IF most_out > NEW.copies THEN
            RAISE EXCEPTION '% copies of "%" are out in a story; copies cannot go below that.',
                most_out, NEW.title;
        END IF;
    END IF;

    IF NEW.id_card_type IS NOT NULL THEN
        IF deck_system IS NULL AND deck_story IS NULL THEN
            RAISE EXCEPTION 'A card in a catalog deck cannot have a card type.';
        END IF;

        owner_system := deck_system;
        IF deck_story IS NOT NULL THEN
            SELECT id_system INTO owner_system FROM stories WHERE id_story = deck_story;
        END IF;

        SELECT id_system INTO type_system FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_system IS DISTINCT FROM owner_system THEN
            RAISE EXCEPTION 'That card type belongs to another system than the deck''s.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

