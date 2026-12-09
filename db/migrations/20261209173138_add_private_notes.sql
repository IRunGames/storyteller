-- migrate:up
-- The storyteller's own notes on an element, and on an element's link to one
-- scene: text only the storyteller reads and writes. elements.notes is the
-- players' field, which they write at the table, so what the storyteller
-- keeps from them needs a column of its own.
--
-- Neither column is added to v_scene_elements, which the players' reads are
-- built from, or to the elements search recipe: each is read from its table
-- by the storyteller's own actions and by nothing else.
ALTER TABLE elements ADD COLUMN IF NOT EXISTS private_notes text;
ALTER TABLE scene_elements ADD COLUMN IF NOT EXISTS private_notes text;

-- migrate:down

