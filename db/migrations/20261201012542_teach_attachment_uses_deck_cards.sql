-- migrate:up
-- The two BEFORE rules on attachment_uses learn the DECK_CARD holder (added
-- to the enum by the migration before this one): its row is a deck_cards row,
-- and its story is its deck's. CARD_STOCK, now a deck design's card, has no
-- story and is refused. Each function is the file of the same name in
-- functions/, replaced in place (CREATE OR REPLACE): their triggers stay
-- attached throughout, so this runs again with no effect.
-- custom/attach_attachment_uses_triggers.sql then adds deck_cards' AFTER
-- DELETE trigger.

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
        WHEN 'CARD_STOCK' THEN
            parent_table := 'card_stocks';    parent_key := 'id_card_stock';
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

/*
Keeps a use inside its attachment's story. The holder's story is worked out
from kind and external_id (a story is its own; a session, a scene or an
element names theirs; a scene element's is its scene's; a story deck's card's
is its deck's; a deck design's card has none, and is refused), written into
attachment_uses.id_story, and held
against attachments.id_story: a use of another story's picture raises. An
attachment with no story yet (a create form's upload, not yet claimed) is
claimed by its first use, which is how attachments.id_story is set now that
attachments carry no holder of their own.

tr_biu_attachment_uses_external_exists runs before this one, triggers firing
in name order, so the holder is known to exist by the time it is looked up.
*/
CREATE OR REPLACE FUNCTION tr_attachment_uses_same_story() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    holder_story integer;
    file_story   integer;
BEGIN
    -- No ELSE, as in tr_attachment_uses_external_exists: a kind added to the
    -- enum and not here raises the first time it is used.
    CASE NEW.kind
        WHEN 'STORY' THEN
            holder_story := NEW.external_id;
        WHEN 'STORY_SESSION' THEN
            SELECT id_story INTO holder_story
            FROM story_sessions WHERE id_story_session = NEW.external_id;
        WHEN 'STORY_SCENE' THEN
            SELECT id_story INTO holder_story
            FROM story_scenes WHERE id_story_scene = NEW.external_id;
        WHEN 'ELEMENT' THEN
            SELECT id_story INTO holder_story
            FROM elements WHERE id_element = NEW.external_id;
        WHEN 'SCENE_ELEMENT' THEN
            -- Through the scene rather than the element: nothing holds a
            -- link's two halves to one story, and the scene is what the
            -- picture is for.
            SELECT s.id_story INTO holder_story
            FROM scene_elements se
                     JOIN story_scenes s ON s.id_story_scene = se.id_story_scene
            WHERE se.id_scene_element = NEW.external_id;
        WHEN 'CARD_STOCK' THEN
            -- A deck design's card. A design belongs to no story, and its
            -- cards use a face image address until designs can hold
            -- uploaded pictures, so the use is refused here rather than
            -- claiming the picture for no story.
            RAISE EXCEPTION 'Pictures on a deck design''s cards are not supported yet.';
        WHEN 'DECK_CARD' THEN
            -- A story deck's card: the deck's story.
            SELECT d.id_story INTO holder_story
            FROM deck_cards dc
                     JOIN decks d ON d.id_deck = dc.id_deck
            WHERE dc.id_deck_card = NEW.external_id;
    END CASE;

    SELECT id_story INTO file_story
    FROM attachments WHERE id_attachment = NEW.id_attachment;

    IF file_story IS NULL THEN
        UPDATE attachments SET id_story = holder_story
        WHERE id_attachment = NEW.id_attachment;
    ELSIF file_story <> holder_story THEN
        RAISE EXCEPTION 'attachment % belongs to story %, not to story % of % %',
            NEW.id_attachment, file_story, holder_story, NEW.kind, NEW.external_id;
    END IF;

    NEW.id_story := holder_story;
    RETURN NEW;
END;
$$;

-- migrate:down
