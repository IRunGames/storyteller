-- migrate:up

-- Basic Dungeons & Dragons (the Rules Cyclopedia edition) as a seeded
-- system, -122, so the seeded Basic D&D Spells deck and its card types
-- (seeds/seed_s_card_types.sql, seed_decks.sql, seed_card_stocks.sql) have
-- a system in every database, a fresh build included. The row is listed in
-- seeds/seed_systems.sql with the rest; it is inserted here rather than by
-- re-running that seed, which deletes and re-inserts every seeded system and
-- would take their stat block templates with them.
--
-- The template is the one built in the administrators' editor on the
-- system first made by hand for these games: attack (weapon and damage, one
-- per weapon) and stats (hit dice, hit points rolled from them, armor
-- class), with hit points as the health indicator.
--
-- Idempotent: the insert skips a row already there, and the template is set
-- only while the row still holds the empty default, so a template edited
-- since is left as it is (as 20261105212651_set_palladium_stat_block_definition
-- does for -90).
INSERT INTO systems (id_system, system_name, system_version, variant)
VALUES (-122, 'Dungeons & Dragons', 'Basic', NULL)
ON CONFLICT (id_system) DO NOTHING;

UPDATE systems
SET stat_block_definition = '{
  "groups": [
    {
      "name": "attack",
      "label": "",
      "stats": [
        {
          "name": "weapon",
          "rack": [],
          "roll": "",
          "type": "display",
          "label": "",
          "format": "",
          "global": false,
          "static": false,
          "sticky": false,
          "upDown": false,
          "visible": true,
          "leftRight": false,
          "computedAs": "",
          "description": "name of the attack",
          "initialFrom": "",
          "initialRoll": ""
        },
        {
          "name": "damage",
          "rack": [],
          "roll": "",
          "type": "dice",
          "label": "",
          "format": "",
          "global": false,
          "static": false,
          "sticky": false,
          "upDown": false,
          "visible": true,
          "leftRight": false,
          "computedAs": "",
          "description": "amount of damage delivered",
          "initialFrom": "",
          "initialRoll": ""
        }
      ],
      "keyedBy": "weapon",
      "rollAll": true,
      "canHaveMultiples": true
    },
    {
      "name": "stats",
      "label": "",
      "stats": [
        {
          "name": "hd",
          "rack": [],
          "roll": "",
          "type": "dice",
          "label": "",
          "format": "",
          "global": false,
          "static": false,
          "sticky": true,
          "upDown": false,
          "visible": true,
          "leftRight": false,
          "computedAs": "",
          "description": "Hit Dice",
          "initialFrom": "",
          "initialRoll": ""
        },
        {
          "name": "hp",
          "rack": [],
          "roll": "",
          "type": "pool",
          "label": "hp",
          "format": "number",
          "global": false,
          "static": false,
          "sticky": true,
          "upDown": false,
          "visible": true,
          "leftRight": false,
          "computedAs": "",
          "description": "Hit Points",
          "initialFrom": "stats.hd",
          "initialRoll": ""
        },
        {
          "name": "ac",
          "rack": [],
          "roll": "",
          "type": "display",
          "label": "",
          "format": "number",
          "global": false,
          "static": true,
          "sticky": false,
          "upDown": false,
          "visible": true,
          "leftRight": false,
          "computedAs": "",
          "description": "Armor Class",
          "initialFrom": "",
          "initialRoll": ""
        }
      ],
      "keyedBy": "",
      "rollAll": false,
      "canHaveMultiples": false
    }
  ],
  "updatedAt": "2026-11-23T18:10:47.373Z",
  "healthIndicator": "stats.hp"
}'::jsonb,
    updated_at = NOW()
WHERE id_system = -122
  AND stat_block_definition = '{"groups": []}'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM systems WHERE id_system = -122) THEN
        RAISE EXCEPTION 'System -122 (Dungeons & Dragons Basic) is missing after the insert.';
    END IF;
END $$;

-- migrate:down
