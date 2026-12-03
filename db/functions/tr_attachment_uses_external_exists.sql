/*
Proves a use's holder row exists. external_id cannot be a foreign key because
it points at one of seven tables depending on kind, so this stands in for the
constraint Postgres cannot express.
*/
CREATE OR REPLACE FUNCTION tr_attachment_uses_external_exists() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    parent_table TEXT;
    parent_key   TEXT;
    found        BOOLEAN;
BEGIN
    -- No ELSE: a kind added to the enum and not to this CASE raises the first
    -- time it is used, rather than silently attaching to nothing.
    CASE NEW.kind
        WHEN 'STORY' THEN
            parent_table := 'stories';        parent_key := 'id_story';
        WHEN 'STORY_SESSION' THEN
            parent_table := 'story_sessions'; parent_key := 'id_story_session';
        WHEN 'STORY_SCENE' THEN
            parent_table := 'story_scenes';   parent_key := 'id_story_scene';
        WHEN 'ELEMENT' THEN
            parent_table := 'elements';       parent_key := 'id_element';
        WHEN 'SCENE_ELEMENT' THEN
            parent_table := 'scene_elements'; parent_key := 'id_scene_element';
        WHEN 'CARD_DESIGN' THEN
            parent_table := 'card_designs';   parent_key := 'id_card_design';
        WHEN 'DECK_CARD' THEN
            parent_table := 'deck_cards';     parent_key := 'id_deck_card';
    END CASE;

    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE %I = $1)', parent_table, parent_key)
        INTO found USING NEW.external_id;

    IF NOT found THEN
        RAISE EXCEPTION 'attachment_uses.external_id % has no % row', NEW.external_id, parent_table;
    END IF;

    RETURN NEW;
END;
$$;
