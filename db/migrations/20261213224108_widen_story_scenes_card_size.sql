-- migrate:up

-- story_scenes.card_size takes a fourth size, XLARGE, for cards drawn larger
-- than LARGE. The CHECK that holds the column to its values is replaced by
-- one that names all four; dropped and added in one statement, so the
-- column is never without it.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'story_scenes'::regclass
          AND conname = 'story_scenes_card_size_check'
          AND pg_get_constraintdef(oid) LIKE '%XLARGE%'
    ) THEN
        ALTER TABLE story_scenes
            DROP CONSTRAINT IF EXISTS story_scenes_card_size_check,
            ADD CONSTRAINT story_scenes_card_size_check
            CHECK (card_size IN ('SMALL', 'MEDIUM', 'LARGE', 'XLARGE'));
    END IF;
END
$$;

COMMENT ON COLUMN story_scenes.card_size IS
    'How large the scene''s cards are drawn: SMALL, MEDIUM, LARGE or XLARGE. Kept while element_view is PILL.';

-- migrate:down
