-- migrate:up

-- deck_settings_snapshot now holds stat_block_needs. A copy made before that
-- records its settings without the key, so Update would read every one of
-- them as "settings changed in the design". Give each such snapshot the empty
-- list, which is what the design's column held when the copy was made. This
-- is bookkeeping, no edit, so tr_bu_decks_version is switched off around it:
-- a copy's version must not move. The WHERE leaves a snapshot that has the key
-- alone, so a re-run changes nothing.
ALTER TABLE decks DISABLE TRIGGER tr_bu_decks_version;

UPDATE decks
SET source_snapshot = source_snapshot || '{"stat_block_needs": []}'::jsonb
WHERE source_snapshot IS NOT NULL
  AND NOT source_snapshot ? 'stat_block_needs';

ALTER TABLE decks ENABLE TRIGGER tr_bu_decks_version;

-- migrate:down
