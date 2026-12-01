-- migrate:up

-- card_stocks.properties: whatever else a card carries that has no column of
-- its own (a spell's range and duration, say), as one JSON object. Always an
-- object, never null, an array or a bare value, so a reader can take its keys
-- without checking first. Both statements check before they act, so a re-run
-- changes nothing.
ALTER TABLE card_stocks
    ADD COLUMN IF NOT EXISTS properties jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'card_stocks'::regclass
          AND conname = 'card_stocks_properties_is_object'
    ) THEN
        ALTER TABLE card_stocks
            ADD CONSTRAINT card_stocks_properties_is_object
                CHECK (jsonb_typeof(properties) = 'object');
    END IF;
END $$;

-- migrate:down
