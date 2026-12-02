-- migrate:up

-- A story's deck carries its design's source as it carries the other
-- settings: source_text and source_link, as on deck_stocks
-- (..._add_deck_stocks_source.sql). A copy takes them when it is made
-- (instantiate_deck_stock) and again when Update takes the design's settings;
-- deck_settings_snapshot holds both, so Update can tell when the design's
-- source changed.
--
-- The copies already made are left with none. Their snapshots have no source
-- keys, which Update reads as none (a missing key is the same as null), so a
-- design given a source later shows as changed settings that Update brings
-- across. ADD COLUMN IF NOT EXISTS lets the migration run again.
ALTER TABLE decks
    ADD COLUMN IF NOT EXISTS source_text text;

ALTER TABLE decks
    ADD COLUMN IF NOT EXISTS source_link text;

-- migrate:down
