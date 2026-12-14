-- migrate:up

-- story_scenes.element_view and card_size: how the scene's elements are
-- drawn in the play space, as pills or as portrait cards, and how large the
-- cards are. The storyteller chooses on the scene builder or the run page.
-- It belongs to the scene, as its stacks (tags, wide_tags) do: it is how the
-- scene opens on the storyteller's tables whenever it is opened, and what
-- the players' table draws for a player who has not chosen a view of their
-- own (a player's own choice is a user preference, not a column here).
--
-- card_size is kept while the view is PILL, so going back to cards finds
-- the size last used; MEDIUM is what cards are until one is chosen.
--
-- v_story_scenes repeats every column of story_scenes, so it is rebuilt with
-- these two in the migration that follows this one.
ALTER TABLE story_scenes
    ADD COLUMN IF NOT EXISTS element_view varchar NOT NULL DEFAULT 'PILL',
    ADD COLUMN IF NOT EXISTS card_size varchar NOT NULL DEFAULT 'MEDIUM';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'story_scenes'::regclass
          AND conname = 'story_scenes_element_view_check'
    ) THEN
        ALTER TABLE story_scenes
            ADD CONSTRAINT story_scenes_element_view_check
            CHECK (element_view IN ('PILL', 'CARD'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'story_scenes'::regclass
          AND conname = 'story_scenes_card_size_check'
    ) THEN
        ALTER TABLE story_scenes
            ADD CONSTRAINT story_scenes_card_size_check
            CHECK (card_size IN ('SMALL', 'MEDIUM', 'LARGE'));
    END IF;
END
$$;

COMMENT ON COLUMN story_scenes.element_view IS
    'How the scene''s elements are drawn in the play space: PILL or CARD.';
COMMENT ON COLUMN story_scenes.card_size IS
    'How large the scene''s cards are drawn: SMALL, MEDIUM or LARGE. Kept while element_view is PILL.';

-- migrate:down
