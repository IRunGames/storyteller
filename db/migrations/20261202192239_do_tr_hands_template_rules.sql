-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_hands_template_rules;

    -- ------------------------------------------------------------
/*
Keeps a hand made from a hand template (hands.id_hand_template) with that
template's deck: the hand's home deck (id_deck) is the story deck that owns
the template. A design's template, or another deck's, is refused.

A hand with no home deck follows no template: when id_deck becomes NULL the
template link is cleared with it. Deleting a deck clears its hands' id_deck
(ON DELETE SET NULL) and deletes its templates, which clears their hands'
id_hand_template (ON DELETE SET NULL); clearing both here, whichever of the
two comes first, keeps the hand valid at every step, so the deck's deletion
lets the hand go with its cards. A template that does not exist is left to
the foreign key.

A template's deck never changes, so the template row is read without a lock.
*/
CREATE OR REPLACE FUNCTION tr_hands_template_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    template_deck integer;
BEGIN
    IF NEW.id_deck IS NULL THEN
        NEW.id_hand_template := NULL;
        RETURN NEW;
    END IF;

    IF NEW.id_hand_template IS NOT NULL THEN
        SELECT id_deck
        INTO template_deck
        FROM hand_templates
        WHERE id_hand_template = NEW.id_hand_template;

        IF FOUND AND template_deck IS DISTINCT FROM NEW.id_deck THEN
            RAISE EXCEPTION 'That hand template is not one of the hand''s deck''s.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

