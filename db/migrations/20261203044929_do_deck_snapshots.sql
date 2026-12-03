-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS deck_snapshots;

    -- ------------------------------------------------------------
/*
What a deck design or a story's deck holds, as jsonb objects keyed by the
content columns' SQL (snake_case) names: what a copy records of its source in
source_snapshot when it is made (instantiate_deck_design) or updated from its
design, and what Update compares. One function per kind, overloaded for a
design's row and a story deck's, so the copy function, the update actions and
the tests all build a snapshot the same way.

- deck_settings_snapshot(deck_designs | decks): name, description,
  source_text, source_link, kind, spent_returns_directly, group_by,
  sort_column, sort_descending, stat_block_needs. A copy made before
  source_text and source_link were added has neither key, which Update reads
  as null, what the design held then. group_by took the place of
  sort_by_tags and sort_tags, and the migration that made it rewrote every
  copy's snapshot to match.
- card_snapshot(card_designs | deck_cards): title, description, kind, tags,
  id_card_type, copies, counter_max, is_selectable, face_image_url,
  sort_order, rolls, properties. id_card_type is the row's own: a design
  card's names one of the design's card types, so a copy's source_snapshot
  holds the design's type id, and a copy's card is compared with it through
  its own type's id_card_type_source.
- card_type_snapshot(s_card_types): type_title, details, tags.
- hand_template_snapshot(hand_templates): name, id_hand_type, slots,
  starting_draw. id_hand_type is a seeded s_hand_types id, the same in a
  design and its copies, so it compares as it is.

A kind reads as its label, so a design's snapshot and its copy's compare equal
though their enums differ (deck_designs_kind / decks_kind, card_designs_kind /
deck_cards_kind).

The file is named for the group: there is no deck_snapshots function, so
the DROP FUNCTION that `just function` writes drops nothing, each function is
created or replaced on its own, and the migration can run again.
*/
CREATE OR REPLACE FUNCTION deck_settings_snapshot(deck deck_designs) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'name', deck.name,
               'description', deck.description,
               'source_text', deck.source_text,
               'source_link', deck.source_link,
               'kind', deck.kind,
               'spent_returns_directly', deck.spent_returns_directly,
               'group_by', deck.group_by,
               'sort_column', deck.sort_column,
               'sort_descending', deck.sort_descending,
               'stat_block_needs', deck.stat_block_needs)
$$;

CREATE OR REPLACE FUNCTION deck_settings_snapshot(deck decks) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'name', deck.name,
               'description', deck.description,
               'source_text', deck.source_text,
               'source_link', deck.source_link,
               'kind', deck.kind,
               'spent_returns_directly', deck.spent_returns_directly,
               'group_by', deck.group_by,
               'sort_column', deck.sort_column,
               'sort_descending', deck.sort_descending,
               'stat_block_needs', deck.stat_block_needs)
$$;

CREATE OR REPLACE FUNCTION card_snapshot(card card_designs) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'title', card.title,
               'description', card.description,
               'kind', card.kind,
               'tags', card.tags,
               'id_card_type', card.id_card_type,
               'copies', card.copies,
               'counter_max', card.counter_max,
               'is_selectable', card.is_selectable,
               'face_image_url', card.face_image_url,
               'sort_order', card.sort_order,
               'rolls', card.rolls,
               'properties', card.properties)
$$;

CREATE OR REPLACE FUNCTION card_snapshot(card deck_cards) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'title', card.title,
               'description', card.description,
               'kind', card.kind,
               'tags', card.tags,
               'id_card_type', card.id_card_type,
               'copies', card.copies,
               'counter_max', card.counter_max,
               'is_selectable', card.is_selectable,
               'face_image_url', card.face_image_url,
               'sort_order', card.sort_order,
               'rolls', card.rolls,
               'properties', card.properties)
$$;

CREATE OR REPLACE FUNCTION card_type_snapshot(card_type s_card_types) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'type_title', card_type.type_title,
               'details', card_type.details,
               'tags', card_type.tags)
$$;

CREATE OR REPLACE FUNCTION hand_template_snapshot(template hand_templates) RETURNS jsonb
    LANGUAGE sql
    STABLE
AS
$$
SELECT jsonb_build_object(
               'name', template.name,
               'id_hand_type', template.id_hand_type,
               'slots', template.slots,
               'starting_draw', template.starting_draw)
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

