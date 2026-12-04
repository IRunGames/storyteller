-- migrate:up
-- A hand made from a hand template takes the template's name, layout, deck
-- and slots, and is rewritten to the template whenever the template changes.
-- Its storyteller may give it a layout of its own (hands.own_layout): the
-- hand then keeps the layout it was given while its name, deck and slots
-- still follow the template, until it is given the template's layout again.
-- Meaningless for a hand that follows no template.
--
-- Guarded, so the file can run again with no effect.

ALTER TABLE hands
    ADD COLUMN IF NOT EXISTS own_layout boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN hands.own_layout IS
    'A template''s hand keeps its own layout (id_hand_type) when its template changes.';

-- migrate:down
