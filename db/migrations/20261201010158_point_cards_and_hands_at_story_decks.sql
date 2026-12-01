-- migrate:up
-- Dealing draws from a story's own decks. A dealt card (cards) is a copy of
-- a deck card: cards.id_card_stock becomes id_deck_card, a foreign key to
-- deck_cards that takes the card with its deck card. id_story stays. A deck
-- card belongs to one story, so its cards out are counted by the deck card
-- alone: the (id_card_stock, id_story) index goes, and the foreign key's
-- index carries the count.
--
-- A hand's home deck (hands.id_deck) is one of its story's decks: its
-- foreign key, which followed decks to deck_stocks in the rename, points at
-- the new decks table, still ON DELETE SET NULL.
--
-- Both tables are empty here and in production (spec Schema 10), so the new
-- foreign keys hold at once; a row that did not would stop the migration.
-- Every step is guarded, so the file can run again with no effect.

DO
$$
    BEGIN
        IF _column_exists('cards', 'id_card_stock') THEN
            DROP INDEX IF EXISTS cards_stock_story;
            ALTER TABLE cards
                DROP CONSTRAINT IF EXISTS cards_id_card_stock_fkey;
            ALTER TABLE cards
                RENAME COLUMN id_card_stock TO id_deck_card;
        END IF;

        -- Not-null constraints keep the names of the columns they were
        -- created on.
        IF EXISTS (SELECT 1
                   FROM pg_constraint
                   WHERE conrelid = 'cards'::regclass
                     AND conname = 'cards_id_card_stock_not_null') THEN
            ALTER TABLE cards
                RENAME CONSTRAINT cards_id_card_stock_not_null TO cards_id_deck_card_not_null;
        END IF;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 'cards'::regclass
                         AND conname = 'cards_id_deck_card_fkey') THEN
            ALTER TABLE cards
                ADD CONSTRAINT cards_id_deck_card_fkey
                    FOREIGN KEY (id_deck_card) REFERENCES deck_cards (id_deck_card) ON DELETE CASCADE;
        END IF;

        IF EXISTS (SELECT 1
                   FROM pg_constraint
                   WHERE conrelid = 'hands'::regclass
                     AND conname = 'hands_id_deck_fkey'
                     AND confrelid <> 'decks'::regclass) THEN
            ALTER TABLE hands
                DROP CONSTRAINT hands_id_deck_fkey;
        END IF;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 'hands'::regclass
                         AND conname = 'hands_id_deck_fkey') THEN
            ALTER TABLE hands
                ADD CONSTRAINT hands_id_deck_fkey
                    FOREIGN KEY (id_deck) REFERENCES decks (id_deck) ON DELETE SET NULL;
        END IF;
    END
$$;

-- The foreign key's index followed the column; _p_update_fk_indexes knows it
-- by its idx_fk_<table>_<column> name.
ALTER INDEX IF EXISTS idx_fk_cards_id_card_stock
    RENAME TO idx_fk_cards_id_deck_card;
CREATE INDEX IF NOT EXISTS idx_fk_cards_id_deck_card ON cards (id_deck_card);

-- Restate the foreign keys _tables records for cards and hands.
CALL _p_update_tables();

-- migrate:down
