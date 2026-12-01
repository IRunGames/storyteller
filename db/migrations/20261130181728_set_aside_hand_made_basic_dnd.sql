-- migrate:up

-- A Basic D&D system made by hand under exactly the name the seeded one takes
-- (Dungeons & Dragons, version Basic, no variant) holds the key
-- systems_name_version_variant_uindex gives -122, so
-- 20261130181729_add_basic_dnd_system could not add -122 alongside it: the
-- production deploy of 2026-12-01 stopped there. This runs first and sets
-- such a system aside under the variant "made by hand", freeing the key.
-- 20261130182034_move_basic_dnd_games_to_seeded_system then moves its
-- stories, template, tags, stat blocks and players onto -122 and deletes it,
-- as it does any hand-made Basic D&D whatever its variant.
--
-- Idempotent: once -122 exists there is nothing to set aside, and a system
-- already set aside no longer matches.
UPDATE systems
SET variant    = 'made by hand',
    updated_at = NOW()
WHERE id_system <> -122
  AND system_name = 'Dungeons & Dragons'
  AND system_version = 'Basic'
  AND variant IS NULL
  AND NOT EXISTS (SELECT 1 FROM systems WHERE id_system = -122);

-- migrate:down
