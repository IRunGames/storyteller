-- migrate:up
-- Adds CARD_STOCK to attachment_uses.kind: a story deck's card is a holder of
-- pictures, its external_id being id_card_stock. The array replaces the kind
-- declaration in create_attachment_uses_table.sql, so it names all six kinds.
-- A new enum value cannot be used in the transaction that adds it, so this
-- does nothing else; the functions and triggers that read the value follow in
-- their own migrations.
CALL _p_set_and_update_table_features('attachment_uses',
    p_kind_values := ARRAY['STORY', 'STORY_SESSION', 'STORY_SCENE', 'ELEMENT', 'SCENE_ELEMENT', 'CARD_STOCK']);

-- migrate:down

