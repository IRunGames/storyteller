-- migrate:up transaction:false

-- elements.kind AUDIO: the sixth element kind, a sound the storyteller plays
-- from the run screen. elements_kind is a real enum type, built by
-- _p_update_tables_kinds() from _tables.kind_values, so the value is added to
-- both: the type, and the declaration the procedure would rebuild it from.
--
-- An enum value cannot be used in the transaction that adds it, so this
-- migration runs outside one and the columns and checks that name AUDIO are in
-- the migration that follows.
ALTER TYPE elements_kind ADD VALUE IF NOT EXISTS 'AUDIO';

UPDATE _tables
SET kind_values = ARRAY['PERSON', 'PLACE', 'THING', 'OTHER', 'EPHEMERA', 'AUDIO']
WHERE table_name = 'elements'
  AND NOT ('AUDIO' = ANY (kind_values));

-- migrate:down
