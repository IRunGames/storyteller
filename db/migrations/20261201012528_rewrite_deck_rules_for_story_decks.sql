-- migrate:up
-- The four deck rules, rewritten for designs and story decks. Each is the
-- file of the same name in functions/, replaced in place (CREATE OR REPLACE,
-- so this runs again whether or not its trigger is attached):
--   tr_card_stocks_rules    a design's card: a STANDARD design keeps copies
--                           NULL, and its card type is its design's own;
--   tr_cards_within_copies  a deal is held to its deck card's copies, every
--                           card of the deck card counting;
--   tr_cards_in_play        a dealt card's deck is its story's own; the hand,
--                           slot and selection rules as before;
--   tr_hands_same_story     a hand's home deck is its story's own.
-- 20261201005742_rename_decks_to_deck_stocks.sql took their triggers off;
-- custom/attach_deck_triggers.sql puts them back, next.

/*
Rules of a deck design's card (a card_stocks row) that depend on its design:
a STANDARD design's card has no copies of its own (it reads as one), and its
card type, if it has one, is one of its design's own. A design is never dealt
from, so a SUPPLY design's copies answer to no cards out; a story's copy of
the card does (tr_deck_cards_rules).
*/
CREATE OR REPLACE FUNCTION tr_card_stocks_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    design_kind deck_stocks_kind;
    type_design integer;
BEGIN
    SELECT kind INTO design_kind FROM deck_stocks WHERE id_deck_stock = NEW.id_deck_stock;

    -- A design that does not exist is left to the foreign key; one deleted
    -- in this statement is taking its cards with it.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF design_kind = 'STANDARD' THEN
        NEW.copies := NULL;
    END IF;

    IF NEW.id_card_type IS NOT NULL THEN
        SELECT id_deck_stock INTO type_design FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_design IS DISTINCT FROM NEW.id_deck_stock THEN
            RAISE EXCEPTION 'That card type belongs to another deck.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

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

/*
Keeps a hand inside its story: the element, the scene element (through its
scene) or the story player that owns it belongs to the hand's story, and its
home deck, if it has one, is one of the story's decks. An owner or a deck
that does not exist is left to the foreign keys.
*/
CREATE OR REPLACE FUNCTION tr_hands_same_story() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    owner_story integer;
    deck_story  integer;
BEGIN
    IF NEW.id_element IS NOT NULL THEN
        SELECT id_story INTO owner_story FROM elements WHERE id_element = NEW.id_element;
    ELSIF NEW.id_scene_element IS NOT NULL THEN
        SELECT s.id_story INTO owner_story
        FROM scene_elements se
                 JOIN story_scenes s ON s.id_story_scene = se.id_story_scene
        WHERE se.id_scene_element = NEW.id_scene_element;
    ELSIF NEW.id_story_player IS NOT NULL THEN
        SELECT id_story INTO owner_story FROM story_players WHERE id_story_player = NEW.id_story_player;
    END IF;

    IF owner_story IS NOT NULL AND owner_story <> NEW.id_story THEN
        RAISE EXCEPTION 'The hand''s owner belongs to another story.';
    END IF;

    IF NEW.id_deck IS NOT NULL THEN
        -- Shared locks, story first, then deck: the order every deal takes
        -- them in, so a hand waits for a change to either in progress.
        PERFORM 1 FROM stories WHERE id_story = NEW.id_story FOR SHARE;
        SELECT id_story INTO deck_story FROM decks WHERE id_deck = NEW.id_deck FOR SHARE;

        IF FOUND AND deck_story <> NEW.id_story THEN
            RAISE EXCEPTION 'That deck is not in play in this story.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- migrate:down
