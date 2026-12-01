-- migrate:up
-- A story's decks are its own copies now, so a story that changes system
-- keeps them, their dealt cards and its hands: nothing is returned. The
-- trigger that returned the old system's decks' cards
-- (20261124223959_do_tr_stories_system_changed.sql, attached by
-- 20261124224000_do_custom_attach_deck_triggers.sql) goes, and its function
-- with it. Both drops are IF EXISTS, so a re-run changes nothing.
DROP TRIGGER IF EXISTS tr_au_stories_system_changed ON stories;

DROP FUNCTION IF EXISTS tr_stories_system_changed();

-- migrate:down
