-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS tr_deck_version;

    -- ------------------------------------------------------------
/*
A deck's version and last edited date, for a design (deck_stocks) and a
story's deck (decks) alike. Each starts at 1, stamped by the insert that makes
the deck. A save that changes the deck, its cards or its card types raises the
version by one and sets edited_at to now(), once per transaction however many
rows it touches: now() is the transaction's start and the same all through it,
so the first counted change finds edited_at <> now(), raises the version and
stamps edited_at = now(), and every later change in that transaction finds
edited_at = now() and leaves both. A deck made in a transaction is stamped by
its insert, so the cards and card types added to it in that transaction leave
it at 1: a fresh copy (instantiate_deck_stock), or a design made together with its
cards, is version 1.

tr_deck_version, BEFORE UPDATE on deck_stocks and decks: a change to the
deck's own columns counts, save for its bookkeeping:
- version and edited_at themselves;
- updated_at, activity_log and id_updated_by_user, written with any save;
- id_deck_stock, a copy's link to its design, which only the design's
  deletion writes (ON DELETE SET NULL): an administrator deleting a design
  edits no story's deck.
deck_stock_version and source_snapshot count like the settings: only Update
writes them, and Update is an edit.

tr_deck_version_contents, on card_stocks, deck_cards and s_card_types (the
cards and card types of a design or a story deck): an insert, a delete, or an
update that changes more than bookkeeping raises the version of the deck the
row is in, and of the deck it left when it moves. Bookkeeping here is
updated_at, activity_log and id_updated_by_user, search_text (generated from
the content) and added_in_version (set below); id_card_type_source and
source_snapshot count, as on the deck. It is attached BEFORE INSERT, so that a
design's new card or card type reads the version this save gives the design
into added_in_version, and AFTER UPDATE OR DELETE, which see the row as
written.

Nothing on cards or hands counts: dealing, drawing, tapping and discarding
never edit a deck.

Raising a version updates the deck's row and so takes its row lock; these
triggers take no lock of their own first. An edit of a story deck locks its
story FOR SHARE and then the deck FOR UPDATE before touching the deck's cards
or card types (spec Schema 11), the order a deal takes them in (story, deck
FOR SHARE, deck card), so an edit and a deal queue up rather than deadlock. An
edit of a design locks the design FOR UPDATE first, and a copy holds it FOR
SHARE (instantiate_deck_stock), so each waits for the other.
*/
CREATE OR REPLACE FUNCTION tr_deck_version() RETURNS trigger
    LANGUAGE plpgsql
AS
$$
DECLARE
    not_edits CONSTANT text[] := ARRAY ['version', 'edited_at', 'updated_at', 'activity_log',
        'id_updated_by_user', 'id_deck_stock'];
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

    -- The decks the row is in and was in, read by column name: card_stocks
    -- has a design's id_deck_stock, deck_cards a story deck's id_deck, and an
    -- s_card_types row one of the two.
    designs := array_remove(ARRAY [(new_row ->> 'id_deck_stock')::integer,
                                   (old_row ->> 'id_deck_stock')::integer], NULL);
    story_decks := array_remove(ARRAY [(new_row ->> 'id_deck')::integer,
                                       (old_row ->> 'id_deck')::integer], NULL);

    IF cardinality(designs) > 0 THEN
        UPDATE deck_stocks
        SET version   = version + 1,
            edited_at = now()
        WHERE id_deck_stock = ANY (designs)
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
        IF new_row ? 'added_in_version' AND new_row ->> 'id_deck_stock' IS NOT NULL THEN
            SELECT version
            INTO design_version
            FROM deck_stocks
            WHERE id_deck_stock = (new_row ->> 'id_deck_stock')::integer;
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
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

