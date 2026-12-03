-- migrate:up
-- Rename the deck designs' tables after what they hold: deck_stocks becomes
-- deck_designs, card_stocks card_designs and system_deck_stocks
-- system_deck_designs. Every name built on them moves too: the id columns
-- (id_deck_stock → id_deck_design wherever it appears, id_card_stock →
-- id_card_design, decks.deck_stock_version → deck_design_version), their
-- sequences, constraints, indexes and enums, the _tables rows, the
-- attachment_uses kind CARD_STOCK (now CARD_DESIGN), the triggers on the two
-- tables, and the functions that name any of them. hand_templates keeps its
-- name: it holds the story decks' templates as well as the designs'.
--
-- Constraints, indexes, enums and triggers follow their table by OID, so the
-- renames disturb nothing they describe. Function bodies are text and do not
-- follow, so every function naming an old table, column or kind is created
-- again below from its source file (functions/), in this one transaction:
-- nothing is written to the renamed tables in between.
--
-- Every step is guarded or replaces what is there, so the file can run again
-- with no effect.

-- The tables and their ids, with everything named after them
-- (_p_rename_table). deck_designs' id is renamed in every table that
-- references it: card_stocks, decks, hand_templates, s_card_types and
-- system_deck_stocks. Nothing references card_stocks.id_card_stock by a
-- foreign key (a story deck's card remembers its design card by id alone), and
-- system_deck_stocks has no id of its own.
CALL _p_rename_table('deck_stocks', 'deck_designs',
                     p_old_id_column       := 'id_deck_stock',
                     p_new_id_column       := 'id_deck_design',
                     p_rename_foreign_keys := TRUE);

CALL _p_rename_table('card_stocks', 'card_designs',
                     p_old_id_column := 'id_card_stock',
                     p_new_id_column := 'id_card_design');

CALL _p_rename_table('system_deck_stocks', 'system_deck_designs');

DO
$$
    DECLARE
        r RECORD;
    BEGIN
        -- The columns no foreign key names: a copy's design version, and a
        -- story deck card's design card.
        IF _column_exists('decks', 'deck_stock_version') THEN
            ALTER TABLE decks RENAME COLUMN deck_stock_version TO deck_design_version;
        END IF;
        IF _column_exists('deck_cards', 'id_card_stock') THEN
            ALTER TABLE deck_cards RENAME COLUMN id_card_stock TO id_card_design;
        END IF;

        -- The per-design UNIQUEs, which _p_rename_table leaves: their names
        -- run on past the column. Renaming the constraint renames its index.
        PERFORM _rename_constraint_if_exists('hand_templates',
            'hand_templates_id_deck_stock_name_key', 'hand_templates_id_deck_design_name_key');
        PERFORM _rename_constraint_if_exists('s_card_types',
            's_card_types_id_deck_stock_type_title_key', 's_card_types_id_deck_design_type_title_key');

        -- A design card as a holder of pictures. RENAME VALUE keeps every row
        -- and CHECK that holds it; the kind declaration in _tables follows, so
        -- _p_update_tables_kinds does not add the old value back.
        IF EXISTS (SELECT 1
                   FROM pg_enum e
                            JOIN pg_type t ON t.oid = e.enumtypid
                   WHERE t.typname = 'attachment_uses_kind'
                     AND t.typnamespace = current_schema()::regnamespace
                     AND e.enumlabel = 'CARD_STOCK') THEN
            ALTER TYPE attachment_uses_kind RENAME VALUE 'CARD_STOCK' TO 'CARD_DESIGN';
        END IF;
        UPDATE _tables
        SET kind_values = array_replace(kind_values, 'CARD_STOCK', 'CARD_DESIGN')
        WHERE table_name = 'attachment_uses'
          AND 'CARD_STOCK' = ANY (kind_values);

        -- The triggers named after the tables. The attachment uses' delete
        -- trigger is made again below instead: its arguments name the kind
        -- and the id column.
        FOR r IN
            SELECT *
            FROM (VALUES ('deck_designs', 'tr_bu_deck_stocks_version', 'tr_bu_deck_designs_version'),
                         ('card_designs', 'tr_bi_card_stocks_version', 'tr_bi_card_designs_version'),
                         ('card_designs', 'tr_aud_card_stocks_version', 'tr_aud_card_designs_version'),
                         ('card_designs', 'tr_biu_card_stocks_rules', 'tr_biu_card_designs_rules'))
                     AS t(tbl, old_name, new_name)
            LOOP
                IF EXISTS (SELECT 1
                           FROM pg_trigger
                           WHERE tgrelid = to_regclass(r.tbl)
                             AND tgname = r.old_name) THEN
                    EXECUTE format('ALTER TRIGGER %I ON %I RENAME TO %I', r.old_name, r.tbl, r.new_name);
                END IF;
            END LOOP;

        -- The rules function keeps its trigger through the rename and is
        -- replaced with its new body below. A DROP would meet the trigger.
        IF to_regprocedure('tr_card_stocks_rules()') IS NOT NULL THEN
            ALTER FUNCTION tr_card_stocks_rules() RENAME TO tr_card_designs_rules;
        END IF;
    END
$$;

-- A design card takes its uses with it (custom/attach_attachment_uses_triggers.sql).
DROP TRIGGER IF EXISTS tr_ad_card_stocks_attachment_uses ON card_designs;
CREATE OR REPLACE TRIGGER tr_ad_card_designs_attachment_uses
    AFTER DELETE ON card_designs
    FOR EACH ROW EXECUTE FUNCTION tr_attachment_uses_delete_for_parent('CARD_DESIGN', 'id_card_design');

-- The copy function's parameter is renamed with it, which CREATE OR REPLACE
-- cannot do; no trigger calls it, so the old one is dropped.
DROP FUNCTION IF EXISTS instantiate_deck_stock(integer, integer, uuid);

-- ---- functions/instantiate_deck_design.sql ----
/*
Makes a story's copy of a deck design and answers the new deck's id_deck.
The one copy routine: a new story's copies of its system's set, Add a deck,
Import, and the migration that gave existing stories their system's set.

The copy is a deck of the story's own, with
- the design's settings, its id_deck_design, the design's version as
  deck_design_version, and the settings as source_snapshot;
- a copy of each of the design's card types, remembering its source
  (id_card_type_source) and content (source_snapshot);
- a copy of each of the design's cards, remembering its source
  (id_card_design) and content (source_snapshot), and filed under the copy's
  own card type copied from its design card's type, never the design's;
- a copy of each of the design's hand templates, remembering its source
  (id_hand_template_source) and content (source_snapshot).
Snapshots are built by deck_settings_snapshot, card_type_snapshot,
card_snapshot and hand_template_snapshot (deck_snapshots.sql), so the copy
and Update agree.

The copy starts at version 1: the deck's insert stamps its edited_at with
now(), so the card types, cards and hand templates added to it after leave
the version alone (tr_deck_version.sql).

The design is locked FOR SHARE before it is read, so a copy waits for an edit
of the design in flight, and an edit of the design (which locks the design
FOR UPDATE, or raises its version) waits for the copy: the copy reads one
version of the design whole. Two copies of one design don't wait for each
other. The copy's own rows go in under the new deck, which no one else can see
until the transaction commits.

p_id_user, when given, is recorded as the copy's creator and last updater.
*/
CREATE OR REPLACE FUNCTION instantiate_deck_design(p_id_deck_design integer, p_id_story integer,
                                                   p_id_user uuid DEFAULT NULL)
    RETURNS integer
    LANGUAGE plpgsql
AS
$$
DECLARE
    design  deck_designs;
    copy_id integer;
BEGIN
    SELECT *
    INTO design
    FROM deck_designs
    WHERE id_deck_design = p_id_deck_design
        FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'That deck design no longer exists.';
    END IF;

    INSERT INTO decks (id_story, id_deck_design, deck_design_version, name, description,
                       source_text, source_link, kind, spent_returns_directly, sort_by_tags,
                       sort_tags, sort_column, sort_descending, stat_block_needs,
                       source_snapshot, id_created_by_user, id_updated_by_user)
    VALUES (p_id_story, design.id_deck_design, design.version, design.name, design.description,
            design.source_text, design.source_link, design.kind::text::decks_kind,
            design.spent_returns_directly, design.sort_by_tags, design.sort_tags,
            design.sort_column, design.sort_descending, design.stat_block_needs,
            deck_settings_snapshot(design), p_id_user, p_id_user)
    RETURNING id_deck INTO copy_id;

    INSERT INTO s_card_types (id_deck, type_title, details, tags, id_card_type_source,
                              source_snapshot, id_created_by_user, id_updated_by_user)
    SELECT copy_id,
           t.type_title,
           t.details,
           t.tags,
           t.id_card_type,
           card_type_snapshot(t),
           p_id_user,
           p_id_user
    FROM s_card_types t
    WHERE t.id_deck_design = p_id_deck_design
    ORDER BY t.id_card_type;

    -- The copy's card types, keyed by their sources, are the map from the
    -- design's card type ids to the copy's.
    INSERT INTO deck_cards (id_deck, id_card_design, title, description, kind, tags, id_card_type,
                            copies, counter_max, is_selectable, face_image_url, sort_order, rolls,
                            properties, source_snapshot, id_created_by_user, id_updated_by_user)
    SELECT copy_id,
           cs.id_card_design,
           cs.title,
           cs.description,
           cs.kind::text::deck_cards_kind,
           cs.tags,
           copy_type.id_card_type,
           cs.copies,
           cs.counter_max,
           cs.is_selectable,
           cs.face_image_url,
           cs.sort_order,
           cs.rolls,
           cs.properties,
           card_snapshot(cs),
           p_id_user,
           p_id_user
    FROM card_designs cs
             LEFT JOIN s_card_types copy_type
                       ON copy_type.id_deck = copy_id
                           AND copy_type.id_card_type_source = cs.id_card_type
    WHERE cs.id_deck_design = p_id_deck_design
    ORDER BY cs.id_card_design;

    INSERT INTO hand_templates (id_deck, name, id_hand_type, slots, starting_draw,
                                id_hand_template_source, source_snapshot, id_created_by_user,
                                id_updated_by_user)
    SELECT copy_id,
           ht.name,
           ht.id_hand_type,
           ht.slots,
           ht.starting_draw,
           ht.id_hand_template,
           hand_template_snapshot(ht),
           p_id_user,
           p_id_user
    FROM hand_templates ht
    WHERE ht.id_deck_design = p_id_deck_design
    ORDER BY ht.id_hand_template;

    RETURN copy_id;
END;
$$;

-- ---- functions/tr_card_designs_rules.sql ----
/*
Rules of a deck design's card (a card_designs row) that depend on its design:
a STANDARD design's card has no copies of its own (it reads as one), and its
card type, if it has one, is one of its design's own. A design is never dealt
from, so a SUPPLY design's copies answer to no cards out; a story's copy of
the card does (tr_deck_cards_rules).
*/
CREATE OR REPLACE FUNCTION tr_card_designs_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    design_kind deck_designs_kind;
    type_design integer;
BEGIN
    SELECT kind INTO design_kind FROM deck_designs WHERE id_deck_design = NEW.id_deck_design;

    -- A design that does not exist is left to the foreign key; one deleted
    -- in this statement is taking its cards with it.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF design_kind = 'STANDARD' THEN
        NEW.copies := NULL;
    END IF;

    IF NEW.id_card_type IS NOT NULL THEN
        SELECT id_deck_design INTO type_design FROM s_card_types WHERE id_card_type = NEW.id_card_type;
        IF FOUND AND type_design IS DISTINCT FROM NEW.id_deck_design THEN
            RAISE EXCEPTION 'That card type belongs to another deck.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- ---- functions/tr_deck_version.sql ----
/*
A deck's version and last edited date, for a design (deck_designs) and a
story's deck (decks) alike. Each starts at 1, stamped by the insert that makes
the deck. A save that changes the deck, its cards or its card types raises the
version by one and sets edited_at to now(), once per transaction however many
rows it touches: now() is the transaction's start and the same all through it,
so the first counted change finds edited_at <> now(), raises the version and
stamps edited_at = now(), and every later change in that transaction finds
edited_at = now() and leaves both. A deck made in a transaction is stamped by
its insert, so the cards and card types added to it in that transaction leave
it at 1: a fresh copy (instantiate_deck_design), or a design made together with its
cards, is version 1.

tr_deck_version, BEFORE UPDATE on deck_designs and decks: a change to the
deck's own columns counts, save for its bookkeeping:
- version and edited_at themselves;
- updated_at, activity_log and id_updated_by_user, written with any save;
- id_deck_design, a copy's link to its design, which only the design's
  deletion writes (ON DELETE SET NULL): an administrator deleting a design
  edits no story's deck.
deck_design_version and source_snapshot count like the settings: only Update
writes them, and Update is an edit.

tr_deck_version_contents, on card_designs, deck_cards, s_card_types and
hand_templates (the cards, card types and hand templates of a design or a
story deck): an insert, a delete, or an
update that changes more than bookkeeping raises the version of the deck the
row is in, and of the deck it left when it moves. Bookkeeping here is
updated_at, activity_log and id_updated_by_user, search_text (generated from
the content) and added_in_version (set below); id_card_type_source,
id_hand_template_source and source_snapshot count, as on the deck. It is
attached BEFORE INSERT, so that a design's new card, card type or hand
template reads the version this save gives the design into
added_in_version, and AFTER UPDATE OR DELETE, which see the row as written.
(The function's own comments name card types alone; the file is not wrapped
again for them, since its DROP FUNCTION would meet the triggers on it.)

Nothing on cards or hands counts: dealing, drawing, tapping and discarding
never edit a deck.

Raising a version updates the deck's row and so takes its row lock; these
triggers take no lock of their own first. An edit of a story deck locks its
story FOR SHARE and then the deck FOR UPDATE before touching the deck's cards
or card types (spec Schema 11), the order a deal takes them in (story, deck
FOR SHARE, deck card), so an edit and a deal queue up rather than deadlock. An
edit of a design locks the design FOR UPDATE first, and a copy holds it FOR
SHARE (instantiate_deck_design), so each waits for the other.
*/
CREATE OR REPLACE FUNCTION tr_deck_version() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    not_edits CONSTANT text[] := ARRAY ['version', 'edited_at', 'updated_at', 'activity_log',
        'id_updated_by_user', 'id_deck_design'];
BEGIN
    IF OLD.edited_at <> now()
        AND (to_jsonb(NEW) - not_edits) IS DISTINCT FROM (to_jsonb(OLD) - not_edits) THEN
        NEW.version := OLD.version + 1;
        NEW.edited_at := now();
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION tr_deck_version_contents() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    not_edits CONSTANT text[] := ARRAY ['updated_at', 'activity_log', 'id_updated_by_user',
        'search_text', 'added_in_version'];
    new_row        jsonb;
    old_row        jsonb;
    designs        integer[];
    story_decks    integer[];
    design_version integer;
BEGIN
    IF TG_OP <> 'DELETE' THEN
        new_row := to_jsonb(NEW);
    END IF;
    IF TG_OP <> 'INSERT' THEN
        old_row := to_jsonb(OLD);
    END IF;

    IF TG_OP = 'UPDATE' AND (new_row - not_edits) = (old_row - not_edits) THEN
        RETURN NULL;
    END IF;

    -- The decks the row is in and was in, read by column name: card_designs
    -- has a design's id_deck_design, deck_cards a story deck's id_deck, and an
    -- s_card_types row one of the two.
    designs := array_remove(ARRAY [(new_row ->> 'id_deck_design')::integer,
                                   (old_row ->> 'id_deck_design')::integer], NULL);
    story_decks := array_remove(ARRAY [(new_row ->> 'id_deck')::integer,
                                       (old_row ->> 'id_deck')::integer], NULL);

    IF cardinality(designs) > 0 THEN
        UPDATE deck_designs
        SET version   = version + 1,
            edited_at = now()
        WHERE id_deck_design = ANY (designs)
          AND edited_at <> now();
    END IF;

    IF cardinality(story_decks) > 0 THEN
        UPDATE decks
        SET version   = version + 1,
            edited_at = now()
        WHERE id_deck = ANY (story_decks)
          AND edited_at <> now();
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- A design's card or card type is added in the version this save
        -- gave the design (read after raising it). A story deck's card type
        -- keeps the column's default: the bookkeeping is a design's.
        IF new_row ? 'added_in_version' AND new_row ->> 'id_deck_design' IS NOT NULL THEN
            SELECT version
            INTO design_version
            FROM deck_designs
            WHERE id_deck_design = (new_row ->> 'id_deck_design')::integer;
            -- A design that does not exist is left to the foreign key.
            IF FOUND THEN
                NEW.added_in_version := design_version;
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    RETURN NULL;
END;
$$;

-- ---- functions/tr_s_card_types_rules.sql ----
/*
A card type stays with the deck it was made in: a design's (id_deck_design)
or a story deck's (id_deck). The cards filed under it are that deck's
(tr_card_designs_rules, tr_deck_cards_rules), and moving the type would take
it out from under them. s_card_types_one_owner and the per-deck title
UNIQUEs keep the rest.
*/
CREATE OR REPLACE FUNCTION tr_s_card_types_rules() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
BEGIN
    IF NEW.id_deck_design IS DISTINCT FROM OLD.id_deck_design
        OR NEW.id_deck IS DISTINCT FROM OLD.id_deck THEN
        RAISE EXCEPTION 'A card type stays with its deck.';
    END IF;

    RETURN NEW;
END;
$$;

-- ---- functions/tr_attachment_uses_external_exists.sql ----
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

-- ---- functions/tr_attachment_uses_same_story.sql ----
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
        WHEN 'CARD_DESIGN' THEN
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

-- Nothing of the old names is left in the schema: no table, sequence, index,
-- column, type, enum value, function (by name or body), trigger or
-- constraint, and no _tables row or kind declaration. Only tables' columns
-- are looked at: an index's columns keep the names they had when it was made,
-- which nothing reads.
DO
$$
    DECLARE
        left_over TEXT;
    BEGIN
        SELECT string_agg(what, ', ')
        INTO left_over
        FROM (SELECT 'relation ' || relname AS what
              FROM pg_class
              WHERE relnamespace = current_schema()::regnamespace
                AND relname ILIKE '%stock%'
              UNION ALL
              SELECT 'column ' || attrelid::regclass || '.' || attname
              FROM pg_attribute a
                       JOIN pg_class c ON c.oid = a.attrelid
              WHERE c.relnamespace = current_schema()::regnamespace
                AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                AND a.attnum > 0
                AND NOT a.attisdropped
                AND attname ILIKE '%stock%'
              UNION ALL
              SELECT 'type ' || typname
              FROM pg_type
              WHERE typnamespace = current_schema()::regnamespace
                AND typname ILIKE '%stock%'
              UNION ALL
              SELECT 'enum value ' || enumlabel
              FROM pg_enum e
                       JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typnamespace = current_schema()::regnamespace
                AND enumlabel ILIKE '%stock%'
              UNION ALL
              SELECT 'function ' || proname
              FROM pg_proc
              WHERE pronamespace = current_schema()::regnamespace
                AND (proname ILIKE '%stock%' OR prosrc ILIKE '%stock%')
              UNION ALL
              SELECT 'trigger ' || tgname
              FROM pg_trigger
              WHERE NOT tgisinternal
                AND tgname ILIKE '%stock%'
              UNION ALL
              SELECT 'constraint ' || conname
              FROM pg_constraint
              WHERE connamespace = current_schema()::regnamespace
                AND conname ILIKE '%stock%'
              UNION ALL
              SELECT '_tables row ' || table_name
              FROM _tables
              WHERE table_name ILIKE '%stock%'
                 OR array_to_string(kind_values, ',') ILIKE '%stock%'
                 OR array_to_string(foreign_key_dependencies, ',') ILIKE '%stock%'
                 OR array_to_string(primary_key_dependants, ',') ILIKE '%stock%') found;

        IF left_over IS NOT NULL THEN
            RAISE EXCEPTION 'The rename left old names behind: %', left_over;
        END IF;
    END
$$;

-- migrate:down
