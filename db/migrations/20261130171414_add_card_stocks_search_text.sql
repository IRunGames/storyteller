-- migrate:up

-- card_stocks.search_text: a card's title, text and tags, so the deck
-- editor's filter finds a card by any of them. _tables holds the recipe and
-- _p_update_tables_search_fields() builds the generated column from it; the
-- procedure leaves a column that already exists alone, so a re-run changes
-- nothing. The card type's title lives on s_card_types, which a generated
-- column cannot read, so it is not searched.
CALL _p_set_and_update_table_features('card_stocks',
    p_search_fields := ARRAY ['title', 'description', 'tags']);

DO $$
BEGIN
    IF NOT _column_exists('card_stocks', 'search_text') THEN
        RAISE EXCEPTION 'card_stocks.search_text was not created by _p_update_tables_search_fields().';
    END IF;
END $$;

-- migrate:down
