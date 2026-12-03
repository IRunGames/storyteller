-- migrate:up
-- card_designs.search_text gains the values of a card's properties, leaving
-- out web addresses, so the deck editor's search finds a spell by its school
-- or range as well as its title, text and tags. _tables holds the recipe and
-- _p_update_tables_search_fields() builds the generated column from it
-- (jsonb columns through immutable_jsonb_search_text, both made just before
-- this). That procedure leaves a column that already exists alone, so the
-- old column is dropped first, while the recipe still lacks properties; once
-- the call has recorded it, a re-run drops nothing. Nothing depends on the
-- column, and building one fires no row trigger, so no deck's version moves.
DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM _tables
                       WHERE table_name = 'card_designs' AND 'properties' = ANY (search_fields)) THEN
            ALTER TABLE card_designs DROP COLUMN IF EXISTS search_text;
        END IF;
    END
$$;

CALL _p_set_and_update_table_features('card_designs',
    p_search_fields := ARRAY ['title', 'description', 'tags', 'properties']);

DO
$$
    BEGIN
        IF NOT _column_exists('card_designs', 'search_text') THEN
            RAISE EXCEPTION 'card_designs.search_text was not created by _p_update_tables_search_fields().';
        END IF;
    END
$$;

-- migrate:down

