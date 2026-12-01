-- migrate:up
-- Card types belong to a deck, not a system: a design's own (id_deck_stock)
-- or a story deck's own (id_deck), exactly one of them, and a title once per
-- deck. A copy of a design gets copies of the design's types.
--
-- The types there are now move to designs before id_system goes (spec
-- Schema 4):
--   * a type goes to the design whose cards carry it (Basic D&D's three
--     spell types go to Basic D&D Spells, the only card types anywhere);
--   * a type carried by cards of several designs is copied for each design
--     after the first, and that design's cards take the copy;
--   * a type no card carries is copied to each design of its system's set,
--     and dropped when the set is empty.
-- Story decks hold no cards yet (decks is new), so no type goes to one.
--
-- added_in_version is the version of a design a type was added in, as on
-- card_stocks. id_card_type_source and source_snapshot are a story deck's
-- type's source: the design type it was copied from (not a foreign key, like
-- deck_cards.id_card_stock) and what it looked like then. All three are for
-- Update; the copy function and the version trigger fill them.
--
-- Every step is guarded, so the file can run again with no effect.

ALTER TABLE s_card_types
    ADD COLUMN IF NOT EXISTS id_deck_stock       integer
        CONSTRAINT s_card_types_id_deck_stock_fkey
            REFERENCES deck_stocks (id_deck_stock) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS id_deck             integer
        CONSTRAINT s_card_types_id_deck_fkey
            REFERENCES decks (id_deck) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS added_in_version    integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS id_card_type_source integer,
    ADD COLUMN IF NOT EXISTS source_snapshot     jsonb;

DO
$$
    DECLARE
        t        RECORD;
        carriers integer[];
        copy_id  integer;
    BEGIN
        IF NOT _column_exists('s_card_types', 'id_system') THEN
            RAISE NOTICE 's_card_types has no id_system left; nothing to move.';
            RETURN;
        END IF;

        -- A copy keeps its system and title until the column goes, so the
        -- system's UNIQUE on the title goes first.
        ALTER TABLE s_card_types
            DROP CONSTRAINT IF EXISTS s_card_types_id_system_type_title_key;

        FOR t IN
            SELECT id_card_type, id_system, type_title, details, tags
            FROM s_card_types
            WHERE id_deck_stock IS NULL
              AND id_deck IS NULL
            ORDER BY id_card_type
            LOOP
                SELECT array_agg(DISTINCT cs.id_deck_stock ORDER BY cs.id_deck_stock)
                INTO carriers
                FROM card_stocks cs
                WHERE cs.id_card_type = t.id_card_type;

                IF carriers IS NULL THEN
                    SELECT array_agg(sds.id_deck_stock
                                     ORDER BY sds.sort_order NULLS LAST, sds.id_deck_stock)
                    INTO carriers
                    FROM system_deck_stocks sds
                    WHERE sds.id_system = t.id_system;
                END IF;

                IF carriers IS NULL THEN
                    RAISE NOTICE 'Card type % (%) has no design to go to; dropping it.',
                        t.id_card_type, t.type_title;
                    DELETE FROM s_card_types WHERE id_card_type = t.id_card_type;
                    CONTINUE;
                END IF;

                UPDATE s_card_types
                SET id_deck_stock = carriers[1]
                WHERE id_card_type = t.id_card_type;

                FOR i IN 2 .. cardinality(carriers)
                    LOOP
                        INSERT INTO s_card_types (id_system, id_deck_stock, type_title, details, tags)
                        VALUES (t.id_system, carriers[i], t.type_title, t.details, t.tags)
                        RETURNING id_card_type INTO copy_id;

                        UPDATE card_stocks
                        SET id_card_type = copy_id
                        WHERE id_card_type = t.id_card_type
                          AND id_deck_stock = carriers[i];
                    END LOOP;
            END LOOP;

        -- Dropping the column takes its foreign key and index with it.
        ALTER TABLE s_card_types
            DROP COLUMN id_system;
    END
$$;

DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 's_card_types'::regclass
                         AND conname = 's_card_types_one_owner') THEN
            ALTER TABLE s_card_types
                ADD CONSTRAINT s_card_types_one_owner
                    CHECK (num_nonnulls(id_deck_stock, id_deck) = 1);
        END IF;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 's_card_types'::regclass
                         AND conname = 's_card_types_id_deck_stock_type_title_key') THEN
            ALTER TABLE s_card_types
                ADD CONSTRAINT s_card_types_id_deck_stock_type_title_key
                    UNIQUE (id_deck_stock, type_title);
        END IF;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 's_card_types'::regclass
                         AND conname = 's_card_types_id_deck_type_title_key') THEN
            ALTER TABLE s_card_types
                ADD CONSTRAINT s_card_types_id_deck_type_title_key
                    UNIQUE (id_deck, type_title);
        END IF;
    END
$$;

-- Restate the foreign keys _tables records, then index the two new ones.
CALL _p_update_tables();
CALL _p_update_fk_indexes();

-- Every card stock's type is now one of its own design's.
DO
$$
    BEGIN
        IF EXISTS (SELECT 1
                   FROM card_stocks cs
                            JOIN s_card_types t ON t.id_card_type = cs.id_card_type
                   WHERE t.id_deck_stock IS DISTINCT FROM cs.id_deck_stock) THEN
            RAISE EXCEPTION 'A card stock is left with a card type of another design.';
        END IF;
    END
$$;

-- migrate:down
