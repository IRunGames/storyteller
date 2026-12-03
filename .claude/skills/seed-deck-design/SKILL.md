---
name: seed-deck-design
description: Use when adding or changing a seeded deck design in Storyteller (a deck of spells, weapons, armor, items or any cards for a game system) from a Claude Sheet tab, a book table or a list, so that it reaches production by migration; also when the user says "make a deck", "new deck for <system>" or links a sheet of cards.
---

# Seed a deck design

## Overview

A deck design reaches every database, production included, only as seed rows
wrapped in migrations. Five seed files hold a design, and each holds every
seeded design, so each migration made from one carries only the rows it adds
or changes:

| Seed file (db/seeds/) | Rows | Id column |
| --- | --- | --- |
| seed_deck_designs.sql | the design: name, kind, grouping, sort, needs, source | id_deck_design |
| seed_s_card_types.sql | its card types (a category per card) | id_card_type |
| seed_card_designs.sql | its cards | id_card_design |
| seed_hand_templates.sql | the hands it deals into | id_hand_template |
| seed_system_deck_designs.sql | its place in a system's set | (id_system, id_deck_design) |

Read `db/README.md` ("Make a seeding migration") once if you have not.

## 1. Read before asking

1. **The source.** A Claude Sheet is read through the Claude Docs connector:
   `guide(["topic.sheets"])`, then `read` the project by its link for the
   workbook node, `readSheets`, and `readCells` per tab over its
   `filledRange`. A large read is saved to a tool-results file: parse it with
   `python3 -I` into the scratchpad as JSON keyed by row number. A read that
   comes back inline goes into a scratchpad JSON file exactly as returned
   (its `rows` object), and the script asserts its row count against
   `filledRange`. Never retype or tidy rows. Note per tab: its columns, its
   data rows, a category column (its dropdown options are the categories),
   blank rows, and a note or footnote row at the end.
2. **The seeds.** Read the five files above and `seed_s_hand_types.sql` (the
   hand layouts: grid, block, block-vertical, character, select, track,
   current, stack). The next free id in each table is one below its lowest.
3. **The system.** Its id is in `seed_systems.sql` (Basic D&D, -122, was
   seeded by a migration). If the cards will roll a stat, read the system's
   `stat_block_definition` (the latest migration that sets it) for its group
   and stat names: a roll's stat is `group.stat`.
4. **Sibling designs of that system.** Their properties keys, `source_name`
   and `source_link` style, card text layout and card kind are the defaults
   to offer.

## 2. Ask up front

Ask before writing anything, with AskUserQuestion: up to four questions a
call, two calls at most. Each option's first entry is the recommendation, read
off the sheet and the sibling designs; each question names the deck it is
about. For two decks from one sheet, ask what they share once ("both decks").

| Ask about | Choices to offer | Becomes |
| --- | --- | --- |
| Name and kind | Supply (any card picked or dealt any number of times; copies per card or unlimited) or Standard (each card once) | deck_designs.name, kind |
| System set | the system and its place after its designs, or none | system_deck_designs |
| Existing stories | whether the system's stories that already exist get a copy too (a set reaches only stories made after it), or only through Add deck | a copy migration (step 4) |
| Card types | a column whose values become card types, or none | s_card_types, card_designs.id_card_type |
| Grouping and sort | up to three of card_type, kind, property:&lt;key&gt;; then a sort field. Groups run alphabetically by value (a card type by its title), not in the sheet's order: say so when the sheet's order matters (Light before Heavy) | group_by, sort_column |
| Card kind | Static, Spendable (a counter that is spent), Tappable (tapped when used) | card_designs.kind, counter_max |
| Card text | which columns make the text, in what order | card_designs.description |
| Properties and tags | which columns, under which snake_case keys | properties, tags |
| Rolls | which columns are dice, and which stat a Strike reads | rolls, deck_designs.stat_block_needs |
| Hand template | a layout and a name, and its starting draw, or none | hand_templates |
| Notes | where a footnote row goes: the deck's description, or a property | deck_designs.description |

What the sheet settles needs no question. Say it in a question's text instead,
such as "Source: the book page column, as the spells' anyflip links".

## 3. Write the seeds

Generate the SQL from the parsed JSON with a script in the scratchpad, append
it to the seed files, then parse the files back and compare every field and
the counts with the sheet. Fix the script, not the SQL.

- **Ids**: negative, from the next free id; a design's cards contiguous, in
  the sheet's order; `sort_order` is that order.
- **A comment before each INSERT** says what the design or rows are, the
  sheet and tab they came from, what each property key holds, what the card
  text shows and why a choice was made.
- **Properties**: snake_case keys; numbers as numbers, words where the book
  gives words; a key with no value left out, never null; where to read the
  card as `source_name` and `source_link` (and `page`), as its siblings do.
  The preview lists them by name, capitalizing only the first letter
  ("cost_in_gold" is "Cost in gold", "sdc" is "Sdc"), and a web address
  shows as a link icon.
- **Card text**: `E'…'`, lines joined by `\n`, quotes doubled (`''`).
- **Rolls**: `'[{"label": "Damage", "dice": "3d6", "stat": ""}]'::jsonb`,
  dice in lower case. Dice are one group and a number (`2d6+2`): an extra
  die of the same size is folded in (2D4 and +1D4 thrown is a "Damage
  thrown" roll of `3d4`), since `2d4+1d4` does not parse. A roll that adds a
  stat names it as `group.stat` with empty dice to roll the stat's own die
  (`{"label": "Strike", "dice": "", "stat": "attack.strike"}`), and the
  design's `stat_block_needs` names that group, as
  `'[{"idSystem": -90, "group": "attack"}]'::jsonb`.
- **Card types** carry a `details` sentence each.

## 4. One migration per changed seed file

1. Run `just seed <file>` for each changed file, one at a time and at least a
   second apart (the version is the time to the second), in this order, since
   each migration's `_seed_end` checks the foreign keys against rows already
   there: deck_designs, s_card_types, card_designs, hand_templates,
   system_deck_designs. In one command, wait for the clock's second to turn
   between them: `s=$(date -u +%S); while [ "$(date -u +%S)" = "$s" ]; do :;
   done`.
2. Each generated migration holds the whole seed file. Cut it to the rows it
   adds or changes, and say so in a comment: "Only the … rows of
   seed_x.sql: the others went in with &lt;migration&gt; and are left as they
   are." Re-seeding another design resets its version and overwrites edits
   made to it since.
3. Fill the DELETE with exactly the ids that migration inserts:
   `WHERE id_card_design IN (SELECT generate_series(-698, -586))`, and for
   the set, which has no id of its own, `WHERE id_system = -90 AND
   id_deck_design IN (-4, -5)`. Never `id < 0`.
4. **Changing an existing design or its cards**: the seed runs with triggers
   off, and a re-inserted design starts again at version 1. Give the design
   its old version plus one after `_seed_end`, so a story's copy is offered
   the change by Update: see `20261203175559_do_seed_deck_designs.sql` (the
   design) and `20261203174438_do_seed_card_designs.sql` (its cards). A new
   design needs none of this.
5. **Existing stories**, when they are to get the design: a migration of its
   own after the set's (`just new copy_<designs>_into_stories`) that calls
   `instantiate_deck_design` for each story of the system without a copy, in
   the set's order. Copy `20261203192403_copy_palladium_gear_into_stories.sql`;
   count the stories it reaches, locally and in production, first.
6. Before migrating, count what each DELETE hits locally (0 for new ids), and
   check production read-only that the ids are free there: `neonctl
   connection-string production` in a node + pg script, inside
   `BEGIN READ ONLY` … `ROLLBACK`.

## 5. Run and check

- `just migrate`, then count read-only: cards per design and per card type,
  hand templates, and the system set's order.
- Open `/admin/decks/<id>`: the groups read as asked, and a card's Preview
  and its properties (the back) read right.
- Leave the work uncommitted unless the user asks.

## Common mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A seed edited without a migration | No database ever gets it | Every seed change goes through `just seed` |
| A migration left holding the whole seed | Other designs re-seeded: versions reset, edits lost | Cut it to its own rows |
| DELETE by `id < 0` | Other seeds' rows deleted | Name the ids |
| Two `just seed` runs in one second | Two migrations with one version | Run them a second apart |
| Rows typed by hand | Typos and drift from the sheet | Generate them, then compare back |
| A roll on a stat without `stat_block_needs` | The table cannot read the holder's stat | Name the group on the design |
| Migrations in the wrong order | `_seed_end` fails on a missing parent row | Design, card types, cards, hands, set |
| A design added to a set and nothing else | Stories that already exist never get it | Ask, and copy it in with a migration |
