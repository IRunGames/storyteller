-- migrate:up
-- The BEFORE triggers on cards fire in name order: the card is held to its
-- story (deck in play, hand, slot, selection), then to its copies.
DROP TRIGGER IF EXISTS tr_biu_cards_in_play ON cards;
CREATE TRIGGER tr_biu_cards_in_play
    BEFORE INSERT OR UPDATE ON cards
    FOR EACH ROW EXECUTE FUNCTION tr_cards_in_play();

DROP TRIGGER IF EXISTS tr_biu_cards_within_copies ON cards;
CREATE TRIGGER tr_biu_cards_within_copies
    BEFORE INSERT OR UPDATE OF id_card_stock, id_story ON cards
    FOR EACH ROW EXECUTE FUNCTION tr_cards_within_copies();

DROP TRIGGER IF EXISTS tr_biu_hands_same_story ON hands;
CREATE TRIGGER tr_biu_hands_same_story
    BEFORE INSERT OR UPDATE ON hands
    FOR EACH ROW EXECUTE FUNCTION tr_hands_same_story();

DROP TRIGGER IF EXISTS tr_biu_card_stocks_rules ON card_stocks;
CREATE TRIGGER tr_biu_card_stocks_rules
    BEFORE INSERT OR UPDATE ON card_stocks
    FOR EACH ROW EXECUTE FUNCTION tr_card_stocks_rules();

DROP TRIGGER IF EXISTS tr_au_stories_system_changed ON stories;
CREATE TRIGGER tr_au_stories_system_changed
    AFTER UPDATE OF id_system ON stories
    FOR EACH ROW WHEN (OLD.id_system IS DISTINCT FROM NEW.id_system)
    EXECUTE FUNCTION tr_stories_system_changed();

-- migrate:down

