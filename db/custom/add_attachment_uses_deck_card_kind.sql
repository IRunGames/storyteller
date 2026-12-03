-- Adds DECK_CARD to attachment_uses.kind: a story deck's card (deck_cards) is
-- a holder of pictures, its external_id being id_deck_card. It takes over
-- what CARD_STOCK did for a story deck's cards; CARD_STOCK, now a deck
-- design's card (renamed CARD_DESIGN with card_designs), stays a kind and
-- refuses every use until designs can hold pictures. The array replaces the kind declaration, so it names all seven
-- kinds.
-- A new enum value cannot be used in the transaction that adds it, so this
-- does nothing else; the functions and triggers that read the value follow in
-- their own migrations.
CALL _p_set_and_update_table_features('attachment_uses',
    p_kind_values := ARRAY['STORY', 'STORY_SESSION', 'STORY_SCENE', 'ELEMENT', 'SCENE_ELEMENT', 'CARD_DESIGN', 'DECK_CARD']);

-- _p_update_tables_kinds reports a failure for one table as a notice and
-- carries on, so the value is checked here.
DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM pg_enum e
                                JOIN pg_type t ON t.oid = e.enumtypid
                       WHERE t.typname = 'attachment_uses_kind'
                         AND t.typnamespace = current_schema()::regnamespace
                         AND e.enumlabel = 'DECK_CARD') THEN
            RAISE EXCEPTION 'attachment_uses_kind has no DECK_CARD value.';
        END IF;
    END
$$;
