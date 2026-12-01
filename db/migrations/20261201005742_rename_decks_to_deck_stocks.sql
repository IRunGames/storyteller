-- migrate:up
-- Rename decks to deck_stocks: a deck as the application offers it, a deck
-- design, kept by administrators and copied into stories. The stories' own
-- decks get a new decks table (custom/create_decks_table.sql), which is why
-- every decks_-named constraint, index and sequence, and the decks_kind
-- enum, move to deck_stocks_ now: those names are schema-wide, and the new
-- table wants them. The recipe is 20261124221704_rename_cards_to_card_stocks.sql.
--
-- A design belongs to no system and no story, so id_system and id_story go,
-- and their foreign keys, indexes and the owner CHECK with them. A system's
-- decks become its set of designs: system_deck_stocks, made here, gets a row
-- for each deck that had a system before the column goes. System decks and
-- catalog decks alike become designs. A story's own deck would become a
-- design too; none exists anywhere, and none is carried (spec Schema 10).
-- Every design gains a version and the time it was last edited.
--
-- Every step is guarded, so the file can run again with no effect, even
-- after the new decks table exists.

-- The deck triggers (20261124224000_do_custom_attach_deck_triggers.sql) read
-- decks' owner columns and card_stocks.id_deck, which this and the next
-- migrations rename or drop, so any write to cards, hands or card_stocks
-- would fail in them. Their attachments go here, before anything writes; a
-- later migration rewrites the functions for the new shape and attaches
-- them again under the same names, so the drops run only before the rename:
-- a re-run must not take the rewritten triggers away.
DO
$$
    BEGIN
        IF to_regclass('deck_stocks') IS NULL THEN
            DROP TRIGGER IF EXISTS tr_biu_card_stocks_rules ON card_stocks;
            DROP TRIGGER IF EXISTS tr_biu_cards_in_play ON cards;
            DROP TRIGGER IF EXISTS tr_biu_cards_within_copies ON cards;
            DROP TRIGGER IF EXISTS tr_biu_hands_same_story ON hands;
        END IF;
    END
$$;

-- The table, its id, the sequence, every decks_-named constraint and index,
-- the decks_kind enum and the _tables row (_p_rename_table). Columns that
-- reference the id keep their names here: hands.id_deck is pointed at the
-- stories' new decks table by a later migration, and card_stocks.id_deck is
-- renamed by the next one, with its foreign key.
CALL _p_rename_table('decks', 'deck_stocks',
                     p_old_id_column       := 'id_deck',
                     p_new_id_column       := 'id_deck_stock',
                     p_rename_foreign_keys := FALSE);

-- A system's set of designs: every new story of the system gets a copy of
-- each. sort_order is the order the set lists them in.
CREATE TABLE IF NOT EXISTS system_deck_stocks (
    id_system     integer NOT NULL REFERENCES systems (id_system) ON DELETE CASCADE,
    id_deck_stock integer NOT NULL REFERENCES deck_stocks (id_deck_stock) ON DELETE CASCADE,
    sort_order    integer,
    PRIMARY KEY (id_system, id_deck_stock)
);

CALL _p_set_and_update_table_features('system_deck_stocks',
                                      p_timestamps := TRUE,
                                      p_user_ids := TRUE);

-- A system deck joins its system's set before the owner columns go, in the
-- order the app listed a system's decks (by name). Once they are gone there
-- is nothing to carry and the block is a no-op.
DO
$$
    BEGIN
        IF NOT _column_exists('deck_stocks', 'id_system') THEN
            RAISE NOTICE 'deck_stocks has no owner columns left; skipping.';
            RETURN;
        END IF;

        INSERT INTO system_deck_stocks (id_system, id_deck_stock, sort_order)
        SELECT id_system,
               id_deck_stock,
               row_number() OVER (PARTITION BY id_system ORDER BY name, id_deck_stock)
        FROM deck_stocks
        WHERE id_system IS NOT NULL
        ON CONFLICT DO NOTHING;

        -- Dropping a column takes its foreign key and index with it.
        ALTER TABLE deck_stocks
            DROP CONSTRAINT IF EXISTS deck_stocks_one_owner,
            DROP COLUMN IF EXISTS id_system,
            DROP COLUMN IF EXISTS id_story;
    END
$$;

-- The design's version counts its saves from 1; edited_at is when the last
-- one was made. A later migration's trigger keeps both.
ALTER TABLE deck_stocks
    ADD COLUMN IF NOT EXISTS version   integer     NOT NULL DEFAULT 1
        CONSTRAINT deck_stocks_version_positive CHECK (version > 0),
    ADD COLUMN IF NOT EXISTS edited_at timestamptz NOT NULL DEFAULT now();

-- Restate the foreign keys _tables records for deck_stocks.
CALL _p_update_tables();

DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM _tables
                       WHERE table_name = 'deck_stocks'
                         AND kind_values = '{STANDARD,SUPPLY}'
                         AND needs_timestamps
                         AND needs_user_ids) THEN
            RAISE EXCEPTION 'deck_stocks is missing its features or kind in _tables.';
        END IF;
        -- has_user_ids looks for bigint columns and the user ids are uuid,
        -- so the columns themselves are checked.
        IF NOT EXISTS (SELECT 1
                       FROM _tables
                       WHERE table_name = 'system_deck_stocks'
                         AND has_timestamps
                         AND needs_user_ids)
            OR NOT _column_exists('system_deck_stocks', 'id_created_by_user') THEN
            RAISE EXCEPTION 'system_deck_stocks is missing its timestamps or user ids.';
        END IF;
    END
$$;

-- migrate:down
