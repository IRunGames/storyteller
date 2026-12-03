-- migrate:up
-- Tags only filter a deck's cards now (move_deck_sort_tags_to_group_by moved
-- every deck to group_by), so the sort-by-tags settings go from designs and
-- story decks. deck_settings_snapshot and instantiate_deck_design, replaced
-- just before this, no longer read them.
ALTER TABLE deck_designs DROP COLUMN IF EXISTS sort_by_tags;
ALTER TABLE deck_designs DROP COLUMN IF EXISTS sort_tags;
ALTER TABLE decks DROP COLUMN IF EXISTS sort_by_tags;
ALTER TABLE decks DROP COLUMN IF EXISTS sort_tags;

DO
$$
    BEGIN
        IF _column_exists('deck_designs', 'sort_tags') OR _column_exists('decks', 'sort_tags')
            OR NOT _column_exists('deck_designs', 'group_by')
            OR NOT _column_exists('decks', 'group_by') THEN
            RAISE EXCEPTION 'The card order did not move from sort tags to group_by.';
        END IF;
    END
$$;

-- migrate:down

