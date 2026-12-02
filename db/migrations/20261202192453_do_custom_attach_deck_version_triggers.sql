-- migrate:up
-- A deck's version and last edited date (functions/tr_deck_version.sql), for
-- a design and a story's deck: a change to the deck's own columns, or to one
-- of its cards, card types or hand templates, raises it once per transaction.
-- Each trigger is dropped and created again, so the file can run any number
-- of times.

-- The deck itself, before the row is written: the change and the new version
-- go in together.
DROP TRIGGER IF EXISTS tr_bu_deck_stocks_version ON deck_stocks;
CREATE TRIGGER tr_bu_deck_stocks_version
    BEFORE UPDATE ON deck_stocks
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version();

DROP TRIGGER IF EXISTS tr_bu_decks_version ON decks;
CREATE TRIGGER tr_bu_decks_version
    BEFORE UPDATE ON decks
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version();

-- Its cards and card types. An insert raises the version before the row is
-- written, so a design's new card or card type takes that version as its
-- added_in_version; an update or a delete raises it after, once the row is
-- as written. A story deck's cards and card types go the same way, though
-- they keep no added_in_version.
DROP TRIGGER IF EXISTS tr_bi_card_stocks_version ON card_stocks;
CREATE TRIGGER tr_bi_card_stocks_version
    BEFORE INSERT ON card_stocks
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_aud_card_stocks_version ON card_stocks;
CREATE TRIGGER tr_aud_card_stocks_version
    AFTER UPDATE OR DELETE ON card_stocks
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_bi_deck_cards_version ON deck_cards;
CREATE TRIGGER tr_bi_deck_cards_version
    BEFORE INSERT ON deck_cards
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_aud_deck_cards_version ON deck_cards;
CREATE TRIGGER tr_aud_deck_cards_version
    AFTER UPDATE OR DELETE ON deck_cards
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_bi_s_card_types_version ON s_card_types;
CREATE TRIGGER tr_bi_s_card_types_version
    BEFORE INSERT ON s_card_types
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_aud_s_card_types_version ON s_card_types;
CREATE TRIGGER tr_aud_s_card_types_version
    AFTER UPDATE OR DELETE ON s_card_types
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

-- Its hand templates, as its card types: a design's new template takes the
-- version its insert gives the design as its added_in_version.
DROP TRIGGER IF EXISTS tr_bi_hand_templates_version ON hand_templates;
CREATE TRIGGER tr_bi_hand_templates_version
    BEFORE INSERT ON hand_templates
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

DROP TRIGGER IF EXISTS tr_aud_hand_templates_version ON hand_templates;
CREATE TRIGGER tr_aud_hand_templates_version
    AFTER UPDATE OR DELETE ON hand_templates
    FOR EACH ROW EXECUTE FUNCTION tr_deck_version_contents();

-- migrate:down

