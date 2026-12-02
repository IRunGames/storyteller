-- migrate:up

-- Where a deck design comes from: source_text names it (a book, a site) and
-- source_link is the address to read it at. Both are optional, so the
-- designs already made read as having no source. A change to either counts
-- as an edit of the design and raises its version (tr_deck_version counts
-- every column but its bookkeeping). A story's copy carries them too
-- (..._add_decks_source.sql). ADD COLUMN IF NOT EXISTS lets the migration run
-- again.
ALTER TABLE deck_stocks
    ADD COLUMN IF NOT EXISTS source_text text;

ALTER TABLE deck_stocks
    ADD COLUMN IF NOT EXISTS source_link text;

-- migrate:down
