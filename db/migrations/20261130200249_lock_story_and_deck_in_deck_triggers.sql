-- migrate:up

/*
Holds a dealt card to its story: the card's deck is in play there (the
story's own, its system's, or a catalog deck), the hand it sits in is the
story's, a card is selected only when its card allows it, and a slot is one
of the hand's. A card in the discard pile (no hand) has no slot and is not
selected.
*/
CREATE OR REPLACE FUNCTION tr_cards_in_play() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    in_play    boolean;
    selectable boolean;
    hand_story integer;
    hand_slots text[];
BEGIN
    -- Shared locks, so a deal waits for a system change or a deck move in
    -- progress and they wait for it. Taken apart: FOR SHARE cannot name the
    -- nullable side of the outer join below.
    -- Story first, then deck: the order every deal locks in, so a deal never
    -- waits deck-before-story.
    PERFORM 1 FROM stories WHERE id_story = NEW.id_story FOR SHARE;
    PERFORM 1
    FROM card_stocks cs
             JOIN decks d ON d.id_deck = cs.id_deck
    WHERE cs.id_card_stock = NEW.id_card_stock
        FOR SHARE OF d;

    SELECT (d.id_story = NEW.id_story)
               OR (d.id_system IS NOT NULL AND d.id_system = s.id_system)
               OR (d.id_story IS NULL AND d.id_system IS NULL),
           cs.is_selectable
    INTO in_play, selectable
    FROM card_stocks cs
             JOIN decks d ON d.id_deck = cs.id_deck
             LEFT JOIN stories s ON s.id_story = NEW.id_story
    WHERE cs.id_card_stock = NEW.id_card_stock;

    IF FOUND AND NOT COALESCE(in_play, FALSE) THEN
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
            OR NEW.id_card_stock IS DISTINCT FROM OLD.id_card_stock)
        AND NOT COALESCE(selectable, FALSE) THEN
        RAISE EXCEPTION 'This card cannot be selected.';
    END IF;

    RETURN NEW;
END;
$$;

/*
Keeps a hand inside its story: the element, the scene element (through its
scene) or the story player that owns it belongs to the hand's story, and the
deck it draws from is in play there (the story's own, its system's, or a
catalog deck). An owner that does not exist is left to the foreign keys.
*/
CREATE OR REPLACE FUNCTION tr_hands_same_story() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    owner_story integer;
    in_play     boolean;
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
        -- Shared locks (taken apart: FOR SHARE cannot name the nullable side
        -- of the outer join below), so a system change or deck move in
        -- progress is waited for, and waits for this hand.
        -- Story first, then deck: the order every deal locks in.
        PERFORM 1 FROM stories WHERE id_story = NEW.id_story FOR SHARE;
        PERFORM 1 FROM decks WHERE id_deck = NEW.id_deck FOR SHARE;

        SELECT (d.id_story = NEW.id_story)
                   OR (d.id_system IS NOT NULL AND d.id_system = s.id_system)
                   OR (d.id_story IS NULL AND d.id_system IS NULL)
        INTO in_play
        FROM decks d
                 LEFT JOIN stories s ON s.id_story = NEW.id_story
        WHERE d.id_deck = NEW.id_deck;

        IF FOUND AND NOT COALESCE(in_play, FALSE) THEN
            RAISE EXCEPTION 'That deck is not in play in this story.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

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
            SELECT id_system INTO owner_system FROM stories WHERE id_story = deck_story FOR SHARE;
        END IF;

        SELECT id_system INTO type_system FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_system IS DISTINCT FROM owner_system THEN
            RAISE EXCEPTION 'That card type belongs to another system than the deck''s.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- migrate:down
