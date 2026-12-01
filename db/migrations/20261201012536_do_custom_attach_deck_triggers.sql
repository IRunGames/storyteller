-- migrate:up
-- The deck rules, attached for the shape of designs and story decks: a
-- design's cards (card_stocks), a story deck's cards (deck_cards), the cards
-- dealt of those (cards), hands, and the card types of both.
-- Each is dropped and created again, so the file can run any number of times.

-- The BEFORE triggers on cards fire in name order: the card is held to its
-- story (deck in play, hand, slot, selection), then to its copies. Copies
-- count per deck card, so only a change of deck card counts again.
DROP TRIGGER IF EXISTS tr_biu_cards_in_play ON cards;
CREATE TRIGGER tr_biu_cards_in_play
    BEFORE INSERT OR UPDATE ON cards
    FOR EACH ROW EXECUTE FUNCTION tr_cards_in_play();

DROP TRIGGER IF EXISTS tr_biu_cards_within_copies ON cards;
CREATE TRIGGER tr_biu_cards_within_copies
    BEFORE INSERT OR UPDATE OF id_deck_card ON cards
    FOR EACH ROW EXECUTE FUNCTION tr_cards_within_copies();

DROP TRIGGER IF EXISTS tr_biu_hands_same_story ON hands;
CREATE TRIGGER tr_biu_hands_same_story
    BEFORE INSERT OR UPDATE ON hands
    FOR EACH ROW EXECUTE FUNCTION tr_hands_same_story();

DROP TRIGGER IF EXISTS tr_biu_card_stocks_rules ON card_stocks;
CREATE TRIGGER tr_biu_card_stocks_rules
    BEFORE INSERT OR UPDATE ON card_stocks
    FOR EACH ROW EXECUTE FUNCTION tr_card_stocks_rules();

DROP TRIGGER IF EXISTS tr_biu_deck_cards_rules ON deck_cards;
CREATE TRIGGER tr_biu_deck_cards_rules
    BEFORE INSERT OR UPDATE ON deck_cards
    FOR EACH ROW EXECUTE FUNCTION tr_deck_cards_rules();

DROP TRIGGER IF EXISTS tr_bu_s_card_types_rules ON s_card_types;
CREATE TRIGGER tr_bu_s_card_types_rules
    BEFORE UPDATE OF id_deck_stock, id_deck ON s_card_types
    FOR EACH ROW EXECUTE FUNCTION tr_s_card_types_rules();

-- tr_au_stories_system_changed went with its function
-- (20261201010003_drop_tr_stories_system_changed.sql): a story's decks are its
-- own, so changing system takes nothing.

-- migrate:down

