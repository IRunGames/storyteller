-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS instantiate_deck_stock;

    -- ------------------------------------------------------------
/*
Makes a story's copy of a deck design and answers the new deck's id_deck.
The one copy routine: a new story's copies of its system's set, Add a deck,
Import, and the migration that gave existing stories their system's set.

The copy is a deck of the story's own, with
- the design's settings, its id_deck_stock, the design's version as
  deck_stock_version, and the settings as source_snapshot;
- a copy of each of the design's card types, remembering its source
  (id_card_type_source) and content (source_snapshot);
- a copy of each of the design's cards, remembering its source
  (id_card_stock) and content (source_snapshot), and filed under the copy's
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
CREATE OR REPLACE FUNCTION instantiate_deck_stock(p_id_deck_stock integer, p_id_story integer,
                                             p_id_user uuid DEFAULT NULL)
    RETURNS integer
    LANGUAGE plpgsql
AS
$$
DECLARE
    design  deck_stocks;
    copy_id integer;
BEGIN
    SELECT *
    INTO design
    FROM deck_stocks
    WHERE id_deck_stock = p_id_deck_stock
        FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'That deck design no longer exists.';
    END IF;

    INSERT INTO decks (id_story, id_deck_stock, deck_stock_version, name, description,
                       source_text, source_link, kind, spent_returns_directly, sort_by_tags,
                       sort_tags, sort_column, sort_descending, stat_block_needs,
                       source_snapshot, id_created_by_user, id_updated_by_user)
    VALUES (p_id_story, design.id_deck_stock, design.version, design.name, design.description,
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
    WHERE t.id_deck_stock = p_id_deck_stock
    ORDER BY t.id_card_type;

    -- The copy's card types, keyed by their sources, are the map from the
    -- design's card type ids to the copy's.
    INSERT INTO deck_cards (id_deck, id_card_stock, title, description, kind, tags, id_card_type,
                            copies, counter_max, is_selectable, face_image_url, sort_order, rolls,
                            properties, source_snapshot, id_created_by_user, id_updated_by_user)
    SELECT copy_id,
           cs.id_card_stock,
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
    FROM card_stocks cs
             LEFT JOIN s_card_types copy_type
                       ON copy_type.id_deck = copy_id
                           AND copy_type.id_card_type_source = cs.id_card_type
    WHERE cs.id_deck_stock = p_id_deck_stock
    ORDER BY cs.id_card_stock;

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
    WHERE ht.id_deck_stock = p_id_deck_stock
    ORDER BY ht.id_hand_template;

    RETURN copy_id;
END;
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

