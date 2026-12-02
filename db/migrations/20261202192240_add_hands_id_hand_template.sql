-- migrate:up
-- A hand made from a hand template follows it (hands.id_hand_template). The
-- hand belongs to an element (hands_template_on_element; scene elements and
-- story players are not given template hands), an element holds one hand per
-- template (hands_one_per_template), and its home deck is the deck that owns
-- the template (tr_hands_template_rules). Deleting the template lets the
-- hand go, as an ordinary hand with its cards (ON DELETE SET NULL).
--
-- Every step is guarded, so the file can run again with no effect.

ALTER TABLE hands
    ADD COLUMN IF NOT EXISTS id_hand_template integer
        CONSTRAINT hands_id_hand_template_fkey
            REFERENCES hand_templates (id_hand_template) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS hands_id_hand_template_idx ON hands (id_hand_template);

DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 'hands'::regclass
                         AND conname = 'hands_template_on_element') THEN
            ALTER TABLE hands
                ADD CONSTRAINT hands_template_on_element
                    CHECK (id_hand_template IS NULL OR id_element IS NOT NULL);
        END IF;
    END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS hands_one_per_template
    ON hands (id_element, id_hand_template)
    WHERE id_hand_template IS NOT NULL;

DROP TRIGGER IF EXISTS tr_biu_hands_template_rules ON hands;
CREATE TRIGGER tr_biu_hands_template_rules
    BEFORE INSERT OR UPDATE OF id_deck, id_hand_template
    ON hands
    FOR EACH ROW
EXECUTE FUNCTION tr_hands_template_rules();

-- migrate:down
