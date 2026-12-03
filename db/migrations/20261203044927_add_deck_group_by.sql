-- migrate:up
-- A deck's card order gains groupings
-- (docs/superpowers/specs/2026-12-02-card-groupings-design.md): group_by on a
-- design (deck_designs) and a story's deck (decks), up to three of card_type,
-- kind or property:<key>, which the lists draw as headings, and checked by
-- deck_group_by_valid (made just before this). sort_column may also name a
-- property now, with the same key rule. Every step replaces what is there, so
-- the file can run again with no effect.
ALTER TABLE deck_designs ADD COLUMN IF NOT EXISTS group_by text[] NOT NULL DEFAULT '{}';
ALTER TABLE decks ADD COLUMN IF NOT EXISTS group_by text[] NOT NULL DEFAULT '{}';

ALTER TABLE deck_designs DROP CONSTRAINT IF EXISTS deck_designs_group_by;
ALTER TABLE deck_designs ADD CONSTRAINT deck_designs_group_by CHECK (deck_group_by_valid(group_by));
ALTER TABLE decks DROP CONSTRAINT IF EXISTS decks_group_by;
ALTER TABLE decks ADD CONSTRAINT decks_group_by CHECK (deck_group_by_valid(group_by));

ALTER TABLE deck_designs DROP CONSTRAINT IF EXISTS deck_designs_sort_column;
ALTER TABLE deck_designs ADD CONSTRAINT deck_designs_sort_column
    CHECK (sort_column IN ('title', 'sort_order', 'kind', 'card_type',
                           'copies', 'counter_max', 'created_at')
        OR sort_column ~ '^property:\S(.{0,58}\S)?$');
ALTER TABLE decks DROP CONSTRAINT IF EXISTS decks_sort_column;
ALTER TABLE decks ADD CONSTRAINT decks_sort_column
    CHECK (sort_column IN ('title', 'sort_order', 'kind', 'card_type',
                           'copies', 'counter_max', 'created_at')
        OR sort_column ~ '^property:\S(.{0,58}\S)?$');

-- migrate:down

