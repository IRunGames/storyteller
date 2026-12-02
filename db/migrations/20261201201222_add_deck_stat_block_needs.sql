-- migrate:up

-- stat_block_needs: the stat blocks a deck reads its cards' rolls from, as a
-- JSON array of { "idSystem": <system>, "group": <stat block name> }. A design
-- (deck_stocks) and a story's deck (decks) each hold one; a copy takes its
-- design's. Always an array, never null, an object or a bare value, so a
-- reader can walk it without checking first. Each statement checks before it
-- acts, so a re-run changes nothing.
ALTER TABLE deck_stocks
    ADD COLUMN IF NOT EXISTS stat_block_needs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE decks
    ADD COLUMN IF NOT EXISTS stat_block_needs jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'deck_stocks'::regclass
          AND conname = 'deck_stocks_stat_block_needs_array'
    ) THEN
        ALTER TABLE deck_stocks
            ADD CONSTRAINT deck_stocks_stat_block_needs_array
                CHECK (jsonb_typeof(stat_block_needs) = 'array');
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'decks'::regclass
          AND conname = 'decks_stat_block_needs_array'
    ) THEN
        ALTER TABLE decks
            ADD CONSTRAINT decks_stat_block_needs_array
                CHECK (jsonb_typeof(stat_block_needs) = 'array');
    END IF;
END $$;

-- migrate:down
