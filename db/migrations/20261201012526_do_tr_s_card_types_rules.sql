-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_s_card_types_rules;

    -- ------------------------------------------------------------
/*
A card type stays with the deck it was made in: a design's (id_deck_stock)
or a story deck's (id_deck). The cards filed under it are that deck's
(tr_card_stocks_rules, tr_deck_cards_rules), and moving the type would take
it out from under them. s_card_types_one_owner and the per-deck title
UNIQUEs keep the rest.
*/
CREATE OR REPLACE FUNCTION tr_s_card_types_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
BEGIN
    IF NEW.id_deck_stock IS DISTINCT FROM OLD.id_deck_stock
        OR NEW.id_deck IS DISTINCT FROM OLD.id_deck THEN
        RAISE EXCEPTION 'A card type stays with its deck.';
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

