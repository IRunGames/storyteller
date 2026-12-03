-- migrate:up
-- deck_cards.search_text gains the values of a card's properties, leaving out
-- web addresses, as card_designs' did just before this and as
-- custom/create_deck_cards_table.sql now declares, so Pick and the deck
-- editor find a story deck's card by its properties too. _tables holds the
-- recipe and _p_update_tables_search_fields() builds the generated column
-- from it. That procedure leaves a column that already exists alone, so the
-- old column is dropped first, while the recipe still lacks properties; once
-- the call has recorded it, a re-run drops nothing. The drop waits for this
-- migration: every call of the procedure builds each missing search column
-- from the recipe it then finds, so dropped any earlier, this column would
-- be built again from the old recipe and then left alone. Nothing depends on
-- the column, and building one fires no row trigger, so no deck's version
-- moves.
DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM _tables
                       WHERE table_name = 'deck_cards' AND 'properties' = ANY (search_fields)) THEN
            ALTER TABLE deck_cards DROP COLUMN IF EXISTS search_text;
        END IF;
    END
$$;

CALL _p_set_and_update_table_features('deck_cards',
    p_search_fields := ARRAY ['title', 'description', 'tags', 'properties']);

DO
$$
    BEGIN
        IF NOT _column_exists('deck_cards', 'search_text') THEN
            RAISE EXCEPTION 'deck_cards.search_text was not created by _p_update_tables_search_fields().';
        END IF;
    END
$$;

-- migrate:down

