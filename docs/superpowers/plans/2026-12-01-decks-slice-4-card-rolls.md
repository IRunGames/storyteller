# Decks, slice 4 — card rolls — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task goes to one implementer who sees that task alone, so every task names its files, what it consumes and produces, and its exact commands; read Global Constraints with it.

**Goal:** Let a deck name the stat blocks it needs, and give its cards rolls (dice, a stat picked from those stat blocks, or both). At the table a die per roll on a hand's cards rolls the card's dice plus the holder's stat, said in the chat like a stat roll.

**Architecture:** A new deck setting, `stat_block_needs` (a jsonb list of `{ idSystem, group }`), sits on deck designs and story decks. It is carried into copies, held in the settings snapshot (so Update and Take everything compare and take it), and counted by the version trigger. `rolls jsonb` already stands on `card_stocks` and `deck_cards` and already travels and compares; the app starts reading and writing it. A pure `lib/card-rolls.ts` holds the roll and need shapes and their checks, how a roll reads the holder's stat block at the table, and `cardRollNotation`. The stat-roll helpers `target()` and `sayRoll()` move from `components/stat-blocks/actions.ts` into `src/db/stat-rolls.ts`. A new `sa_rollCard` (`components/hands/roll-actions.ts`) works out the holder, its live stats, the words and whether the line goes to the chat, on the server. Two editors come with it. The deck form gets a needs picker: for a design, a system and then one of its template's stat blocks; for a story's deck, the story's template's stat blocks. The card dialog gets a rolls editor whose stat is picked from the deck's needs. The hands get the dice and a "Needs: …" note.

**Tech Stack:** Postgres + dbmate (`just` recipes), Drizzle, Next.js server actions, zod, react-hook-form (`useFieldArray`, `Controller`), Chakra UI v3 + lucide-react (`Dices`), `node:test` + `expect` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` — Domain "Card roll", App "Card rolls (`sa_rollCard` …)", Calls "Card roll notation rules" and "Card rolls are posted like stat rolls". Two later sources revise it:

- `docs/superpowers/specs/2026-11-30-deck-designs-and-story-copies-design.md`: stats are named by stat block and stat name, and resolved against the story's template at the table.
- The user's decisions of 2026-12-01, recorded in this plan's Calls 1–10: a deck names the stat blocks it needs; a roll picks its stat from them; a holder without one rolls the dice alone; the chat line names the card; a roll from the library goes to the chat.

Vocabulary: `GLOSSARY.md` ("Stat block", "Template", "Story template", "Decks and hands"); model: `docs/adr/0003-dealt-cards-are-rows-the-deck-is-worked-out.md`.

## Global Constraints

- Read `CLAUDE.md`, `apps/web/docs/standards.md`, `db/README.md` and `GLOSSARY.md` ("Stat block", "Decks and hands") first.
- Work in `/Users/gandalf/Dev/irun/storyteller`, in the working tree as it stands. Commands run from `/Users/gandalf/Dev/irun/storyteller/apps/web` unless they say otherwise.
- **Run this plan after slice 3** (`plans/2026-11-30-decks-slice-3-active-cards-and-slots.md`, being built in this tree on 2026-12-01). It builds on what slice 3 leaves:
  - `HandCardView`'s `extra`, and `LayoutProps.renderCard(card, deck, extra?)`;
  - the Select, Track, Current effects and Equipment layouts;
  - `HandCard.isSelected` and `HandCard.slot`.
- **No commits.** The user reviews every change before anything is committed.
  - Never run `git add`, `git commit`, `git push`, `git stash`, `git reset` or `git checkout`. Each task ends by leaving its changes uncommitted for review.
  - The tree also holds others' uncommitted work, which may grow while the plan runs. On 2026-12-01 that is:
    - the user's sign-in, password reset, profile and auth files (`app/(auth)/`, `app/(public)/reset-password/`, `components/auth/`, `components/profile/`, `lib/auth*`, `lib/profile*`, `proxy.ts`);
    - the story page files in `app/(app)/(nav)/stories/[id]/`;
    - `docs/adr/0003-…`;
    - slice 3's work.
  - Touch no file this plan does not name. If a full-suite failure is in someone else's file, report it rather than fix it.
  - Show a test red by running it before the code exists; never stash code to fake a red run.
- **Settled, not to reopen:** hand types get no tags; a new card skipped in Update stays dropped; there is no "reset to the design" button.
- **Migrations (Task 1 only)** follow `db/README.md`:
  - forward only and idempotent, with the `-- migrate:down` header kept and nothing under it;
  - `just new <name>` for a one-time change, `just function <file>` for a function in `db/functions/`;
  - each migration gets its own version (two made in the same second collide);
  - naming: domain functions plain snake_case, helpers `_…`, triggers `tr_…`, procedures `_p_…`, never `f_`;
  - `just migrate` on the local database only, never the production database;
  - prove each one idempotent by running its up section a second time (`just psql`).
- Tests, from `apps/web`: `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test <files>`.
  - Database test files (`describeWithDb`) need `apps/web/.env.local`'s `DATABASE_URL` and run one at a time: add `--test-concurrency=1` when passing more than one.
  - A path containing `[id]` is passed as a quoted glob (`'src/app/**/stories/*/x.test.tsx'`).
  - Full suite: `npm test`. Type check: `npx tsc --noEmit -p .`. Lint: `npx eslint <files>`.
- Every action:
  - is `"use server"`, is named `sa_*`, and has **`const user = await requireAccount();` as its first statement** (`test/guest-gate.test.ts`);
  - checks its input with zod `safeParse`, and refuses with `{ ok: false, error }`, or `{ ok: false, errors }` for a form;
  - never calls another `sa_` action; what two share lives in `src/db/` or `src/lib/`;
  - reads a database refusal from the Drizzle error's cause, never by matching the wrapper's text.
- Client components import nothing from `@/db/` nor `@/lib/dice` (`test/architecture.test.ts`); types come from `lib/` or an actions module's re-export. `lib/card-rolls.ts` stays browser-safe.
- Rolls are made on the server with `rollDice` (`lib/dice.ts`), as `sa_rollStat` makes them.
- UI:
  - Chakra UI v3 and lucide icons; `IconButtonWithTooltip` for icon buttons, `WithTooltip` for any other trigger with a tooltip.
  - Field errors inline (`Field.ErrorText`); a refusal with no field inline in a `FormError`.
  - A roll the chat did not get is toasted as `sa_rollStat`'s is (`stat-block-view.tsx:261-285`).
  - Every per-card control sits inside the card's `role="group" aria-label={card.title}`.
- On-screen words:
  - Deck form: section "Stat blocks needed"; selects "System" (designs only) and "Stat block"; button "Add stat block"; per need an icon button "Remove <need label>".
  - A need's label: "<system label> · <stat block name>" ("Dungeons & Dragons (Basic) · stats"), or "A deleted system · stats" when its system is gone.
  - Card dialog: section "Rolls" with "Add roll"; per row "Roll N label", "Roll N dice", the select "Roll N stat" (first option "None") and the icon button "Remove roll N".
  - Hand card: a button "Roll <label>" with the tooltip "Rolls <formula>"; where the hand has no dice, a line "<label>: <formula>".
  - Hand: the note "Needs: <stat block names>".
- Refusals, word for word:
  - Rolls: "Name the roll.", "Keep the label under 60 characters.", "Write dice like 2d6 or 1d8+1, or leave them blank.", "Give the roll dice, a stat, or both.", "Keep a card to 10 rolls.", "Pick a stat of a stat block this deck needs, or none.", "<Stat label> has no die of its own, so give the roll dice."
  - Needs: "This deck already needs a stat block named <name>.", "Keep a deck to 10 stat blocks."
  - Table: "There is nothing to roll." (`NOTHING_TO_ROLL`, exists), "There is nothing to roll: no <stat label>.", "That card is not yours to roll.", "That card is not in a hand."

## Calls made in this plan (check these)

1. **Stored shape of a deck's needs.** `stat_block_needs jsonb NOT NULL DEFAULT '[]'` on `deck_stocks` and `decks`, with a CHECK that it is an array, holding `[{ "idSystem": -122, "group": "stats" }]`.
   - **A column, not a table:** a need is a deck setting, saved with the deck form as `sort_tags` is. One column joins `deck_settings_snapshot` directly, so Update compares and takes it with the other settings, and copying and the version trigger need one line each. A join table would need its own snapshot, comparison items, copy step and version branch. A foreign key would buy little, since the table matches a need by name.
   - **`{ idSystem, group }`, not the name alone:** a design has no system of its own. `idSystem` tells the roll editor which template's stats to offer and gives the need its label. A copy keeps the design's shape, so the snapshots compare equal.
   - **camelCase keys**, as the app's other jsonb (`stat_blocks`, templates) has them.
2. **One need per stat block name, at most 10 in a deck.** The table matches by name, so two systems' "stats" would read the same block. Needs are not checked against any template when saved, since templates change and a copy keeps its design's needs from another system; only the shape and the names are checked.
3. **Four migrations, one task:**
   - the column on both tables;
   - `deck_settings_snapshot` (both overloads) gains `stat_block_needs`;
   - `instantiate_deck_stock` copies the column;
   - a fill that gives every copy's existing settings snapshot `"stat_block_needs": []`.

   Without the fill, every existing copy would read as "settings changed in the design" once the snapshot grows a key. The fill runs with `tr_bu_decks_version` disabled around it, since completing bookkeeping is no edit and a copy's version must not move.

   The version trigger counts the new column by itself: it compares whole rows less bookkeeping (`tr_deck_version.sql`). The Apply SQL in `update-actions.ts` takes it with the settings.
4. **A roll is stored as `{ label, dice, stat }`**, with `stat` being `"group.stat"` or `""` (the way a template names its health indicator), filled from a select, never typed.
   - Dice are one dice group plus an optional modifier, as `normalizeDice` reads them: "2d6", "d8" → "1d8", "1d6 + 1" → "1d6+1". "1d6+1d4", "d%" and "4dF" are refused.
   - Labels are 1–60 characters; a card has at most 10 rolls.
   - Stored rolls and needs are read leniently: a missing `dice` or `stat` reads as blank, and an entry that can't be read is dropped from the read.
5. **A roll's Stat select** has one option group per need of the deck, labelled with the need's label. Each group lists that stat block's stats that can add dice or a number:
   - dice: a Dice stat, or a Rack holding a die;
   - a number: a Pool, a Stack, a Display held to a number, a Computed stat, or a Rack of numbers.

   The stats come from the template the deck reads:
   - a design reads the need's system's own template;
   - a story's deck reads the story's template (its own copy, else its system's), by the need's name. A need the story's template lacks shows a disabled "No stats to pick".

   Blank dice with a number stat that has no die of its own is refused, for both owners.
6. **Removing a stat block a roll reads is allowed.** The rolls that read it keep their stat.
   - At the table the stat counts as missing: the roll uses its own dice and says "(no …)".
   - The card dialog shows such a stat as "<group.stat> (no longer offered)" and won't save the card until it gets another stat or none.
   - The deck form's helper says so.
   - Update can drop a need while the storyteller skips cards that read it; the outcome is the same, with no new refusal.
7. **At the table, a roll reads its stat only through its deck's needs** (a stat outside them counts as missing), from the holder's stat block of that name in the story's template:
   - a scene copy's hand reads that copy's live stats;
   - an element's hand reads the copy whose pill opened the panel, else the element's own;
   - a repeating stat block gives its default (first) row.

   What counts:
   - A number stat with no value adds 0, as a stat's own die does.
   - These count as missing: a Dice stat with no dice, a text Display, a Computed stat that is not a number, and a Rack entry that is neither a die nor a number.
   - The holder lacks a stat block when its block doesn't carry it, or when it repeats and has no row.
   - "(no X)" uses the template's label for the stat, else its name.
8. **Notation.**
   - Card dice + a number fold the number into the modifier: "1d6+1" + 3 → "1d6+4".
   - Blank card dice + a number roll exactly what that stat's die rolls at the table: "1d20+3", as `notationFor` does.
   - Card dice + dice join with "+": "2d6+1d8".
9. **"Needs: …" on a hand** lists the needs of the hand's decks (home deck and card decks) that the holder doesn't carry, by name, in order. The holder is found as a roll finds it (`sa_heldStatBlocks`), once when a hands section loads. The note shows on the element edit page too, where it tells the storyteller what to add to the element.
10. **Whether the line goes to the chat matches the panel's stat dice** (checked in `run-element-panel.tsx` and `run-scene-section.tsx`):
    - A scene copy that is INVISIBLE keeps the roll to the storyteller (`RunSceneSection`'s `rollAs.quiet`).
    - No session being played keeps it to the storyteller (`sa_rollStat` → `currentScene` null).
    - An element opened from the library, with no copy, goes to the chat under the element's name, as its stat dice there do (`rollAs={{ title: label, quiet: false }}`). By the user's decision, this one case reverses the spec.

    The chat line names the card: "9 for Goblin 1: Fireball, Damage", with " (no Strength)" when the holder lacks the stat.
11. **The dice show in the run panel's three hands sections** ("In this scene", "Always", "Hands"). On the element edit page a card lists its rolls as text without dice, as that page's stat blocks have no dice.
12. **A complete scene's hands still roll**, since a roll changes nothing, as that copy's stat dice do.
13. **The link passed with an element's hand.** Its `idSceneElement` must be a link of that element in the story, else the roll is refused. A scene copy's hand always reads its own link and ignores the one passed.
14. **Where the code goes.** `sa_rollCard` and `sa_heldStatBlocks` get their own `components/hands/roll-actions.ts`: rolling is its own concern, and `hands/actions.ts` is long. `cardRollNotation` goes in `lib/card-rolls.ts`, not `lib/decks.ts` (the card order) as the spec put it.

## Review Focus

1. **A copy of a design whose needs name another system's stat block**, played in a story whose template has a stat block of that name, or none. Expected: rolls read the story's block of that name; with none, the card's dice alone with "(no …)", and the hand says "Needs: stats". (Task 8 tests 6 and 9, Task 11 note test.)
2. **A stat block removed from a deck's needs while rolls still read it.** Expected: the table counts the stat missing; the card dialog shows it as no longer offered and won't save it unchanged. (Task 3 test, Task 8 test 5, Task 10 test.)
3. **Existing copies after the migration.** Expected: Update offers nothing new for their settings, and their version stays. (Task 1 fill test, Task 6 test.)
4. **An element's hand rolled from a pill's panel, and from the library.** Expected:
   - from the pill: that copy's live stats and its pill's words, kept to the storyteller when the copy is invisible;
   - from the library: the element's own stats, said in the chat while a session is played.

   (Task 8 tests 1, 2 and 7.)
5. **A design's needs or rolls changed after stories copied it.** Expected: Update offers the settings or the card as changed, in words; Apply takes them whole; Take everything puts them back. (Task 6 tests.)

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `db/migrations/*` (four new), `db/functions/deck_snapshots.sql`, `db/functions/instantiate_deck_stock.sql`, `apps/web/src/db/schema.ts`, `src/db/deck-copies.test.ts`, `src/db/decks-schema.test.ts` | Task 1 |
| `apps/web/src/lib/card-rolls.ts` (+ `card-rolls.test.ts`) | Tasks 2–3 |
| `apps/web/src/lib/deck-schemas.ts` (+ test), `src/db/decks.ts`, `src/db/hands.ts`, `src/lib/hands.ts`, `components/decks/actions.ts` (+ test), `components/decks/deck-form.tsx`, `components/decks/card-dialog.tsx` | Tasks 4–5 |
| `apps/web/src/lib/deck-update.ts` (+ test), `src/lib/deck-update-words.ts` (+ test), `components/decks/update-actions.ts` (+ test) | Task 6 |
| `apps/web/src/db/stat-rolls.ts` (+ test), `components/stat-blocks/actions.ts`, `src/lib/scene-elements.ts` (+ test) | Task 7 |
| `apps/web/src/components/hands/roll-actions.ts` (+ test), `src/lib/messages.ts`, `components/hands/actions.ts` | Task 8 |
| `apps/web/src/components/decks/stat-block-needs-field.tsx`, `deck-form.tsx`, `deck-editor.test.tsx` | Task 9 |
| `apps/web/src/components/decks/card-rolls-field.tsx`, `card-dialog.tsx` (+ `card-dialog.test.tsx`), `deck-editor.test.tsx` | Task 10 |
| `apps/web/src/components/hands/card-roll-dice.tsx` (+ test), `hand-card.tsx`, `hand-view.tsx` (+ test), `hands-section.tsx` (+ test), `components/run/run-hand-sections.ts` (+ test), `run-element-panel.tsx`, `GLOSSARY.md` | Task 11 |

---

### Task 1: The stat blocks a deck needs, in the database

**Files:**
- Create: four migrations, in this order, each with its own version:
  1. `just new add_deck_stat_block_needs`;
  2. `just function deck_snapshots`;
  3. `just function instantiate_deck_stock`;
  4. `just new fill_stat_block_needs_in_copy_snapshots`.
- Modify: `db/functions/deck_snapshots.sql`, `db/functions/instantiate_deck_stock.sql`, `apps/web/src/db/schema.ts`
- Test: `apps/web/src/db/deck-copies.test.ts`, `apps/web/src/db/decks-schema.test.ts`

**Interfaces:**
- Produces:
  - **Migration 1:** `deck_stocks.stat_block_needs` and `decks.stat_block_needs`, `jsonb NOT NULL DEFAULT '[]'::jsonb`. CHECKs `deck_stocks_stat_block_needs_array` and `decks_stat_block_needs_array` (`jsonb_typeof(stat_block_needs) = 'array'`). Copy `db/migrations/20261130172229_add_card_stocks_properties.sql`: `ADD COLUMN IF NOT EXISTS`, then each constraint in a `DO` block that checks `pg_constraint` first.
  - **Migration 2:** both `deck_settings_snapshot` overloads add `'stat_block_needs', deck.stat_block_needs` after `sort_descending`. The file's docblock lists it.
  - **Migration 3:** `instantiate_deck_stock`'s `INSERT INTO decks` carries `stat_block_needs` from the design.
  - **Migration 4**, with a comment saying why (Call 3):
    - `ALTER TABLE decks DISABLE TRIGGER tr_bu_decks_version;`
    - `UPDATE decks SET source_snapshot = source_snapshot || '{"stat_block_needs": []}'::jsonb WHERE source_snapshot IS NOT NULL AND NOT source_snapshot ? 'stat_block_needs';`
    - `ENABLE TRIGGER`.
  - **Drizzle:** `deckStocks.statBlockNeeds` and `decks.statBlockNeeds`, `jsonb("stat_block_needs").notNull().default(sql\`'[]'::jsonb\`)`. Untyped like `rolls`: reads go through `readStatBlockNeeds` (Task 2).

- [ ] **Step 1: Write the failing tests.**
  - `deck-copies.test.ts`:
    - `SETTINGS_KEYS` gains `"stat_block_needs"`, which `snapshots are keyed by the content columns' SQL names` checks.
    - In `a copy carries every setting and card column…`, the design gets `stat_block_needs [{ idSystem: <a system the test makes>, group: "stats" }]`; the copy's column and its settings snapshot hold it.
    - New: `changing the stat blocks a design or a story deck needs is one edit` (version +1).
    - New: `the snapshot fill gives copies made before needs an empty list, once, and leaves their version`:
      1. In `rolledBack`, take the key out of one copy's snapshot.
      2. Read migration 4's up section as `copySetsMigration()` reads its file, and run it twice.
      3. Expect: the snapshot holds `stat_block_needs: []`; the version is what it was before the fill; a copy whose snapshot already had needs is unchanged; and `tr_bu_decks_version` is enabled again (`pg_trigger.tgenabled = 'O'`).
  - `decks-schema.test.ts`: both columns default to `[]`, and the CHECK refuses `'{}'` on each table.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test --test-concurrency=1 src/db/deck-copies.test.ts src/db/decks-schema.test.ts` — FAIL.
- [ ] **Step 3: Write the migrations and the Drizzle columns.** Run `just migrate` from the repo root, then run each up section a second time with `just psql` and see it change nothing.
- [ ] **Step 4: Run** the same tests and `src/components/decks/update-actions.test.ts` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 2: Roll and need shapes and their checks

**Files:**
- Create: `apps/web/src/lib/card-rolls.ts`, `apps/web/src/lib/card-rolls.test.ts`

**Interfaces:**
- Produces, in `lib/card-rolls.ts`. It is browser-safe and imports `normalizeDice` from `./roll`, the stat helpers from `./stat-blocks`, `idSchema`, and `FormErrors` as a type.
- Limits: `MAX_CARD_ROLLS = 10`; `MAX_STAT_BLOCK_NEEDS = 10`.
- Rolls:
  - `type CardRoll = { label: string; dice: string; stat: string }`. `dice` is normalized or `""`; `stat` is `"group.stat"` or `""`.
  - `cardRollSchema`:
    - `label`: trimmed, 1–60 ("Name the roll." / "Keep the label under 60 characters.");
    - `dice`: trimmed, then `""` or `normalizeDice(text)` (else "Write dice like 2d6 or 1d8+1, or leave them blank.");
    - `stat`: `""` or `/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/`;
    - both blank → "Give the roll dice, a stat, or both." on path `["dice"]`.
  - `cardRollsSchema = z.array(cardRollSchema).max(MAX_CARD_ROLLS, "Keep a card to 10 rolls.")`.
  - `readCardRolls(raw: unknown): CardRoll[]`, lenient.
  - `rollFormula(roll: Pick<CardRoll, "dice" | "stat">): string`: the non-blank parts joined by `" + "`.
- Needs:
  - `type StatBlockNeed = { idSystem: number; group: string }`; `type ShownNeed = StatBlockNeed & { label: string }`.
  - `statBlockNeedSchema = z.object({ idSystem: idSchema, group: <the template identifier rule> })`. It strips any other key, a `label` included.
  - `statBlockNeedsSchema`: an array of at most `MAX_STAT_BLOCK_NEEDS` ("Keep a deck to 10 stat blocks."). A repeated `group` gets "This deck already needs a stat block named <group>." on `[index, "group"]` of the repeat.
  - `readStatBlockNeeds(raw: unknown): StatBlockNeed[]`, lenient.
  - `needLabel(systemLabel: string | null, group: string): string`: `` `${systemLabel ?? "A deleted system"} · ${group}` ``.
- Stats a roll may pick:
  - `type RollStatChoice = { ref: string; statLabel: string; yields: "dice" | "number"; die: string }`. `ref` is `"group.stat"`; `statLabel` is `statLabel(stat)`; `die` is a number stat's own roll, `""` for none and for dice.
  - `groupRollStats(definition: StatBlockDefinition, group: string): RollStatChoice[] | null`: the stats of that stat block that add dice or a number (Call 5), in template order.
    - A Rack adds dice when any entry reads as dice, else a number when any entry is a number, else it is left out.
    - A text Display is left out.
    - `null` when the template has no such stat block.
  - `type NeedStats = ShownNeed & { stats: RollStatChoice[] | null }`.
  - `rollProblems(rolls: CardRoll[], needs: Pick<NeedStats, "group" | "stats">[]): FormErrors`:
    - a roll whose stat's group is not among `needs` → `{ "rolls.<i>.stat": "Pick a stat of a stat block this deck needs, or none." }`;
    - a roll with blank dice whose stat is a choice yielding a number with `die ""` → `{ "rolls.<i>.dice": "<statLabel> has no die of its own, so give the roll dice." }`;
    - a stat not among its need's choices is not a problem (the template may have changed).

- [ ] **Step 1: Write the failing tests.** The test template:
  - a plain stat block `stats`:
    - `str`: Display, format "number", label "Strength", roll "1d20";
    - `ac`: Display, "number", label "AC", roll "";
    - `hd`: Dice;
    - `notes`: Display, format "";
    - `hp`: Pool, "number";
    - `mod`: Computed, `stats.str - 10`;
    - `die`: Rack `["d4", "d8", 3]`;
    - `words`: Rack `["low", "high"]`;
  - a repeating `attack` keyed by `weapon` (`weapon` Display text; `damage` Dice).

  Cases:
  - `cardRollSchema`:
    - `{ label: " Damage ", dice: "2D6", stat: "stats.str" }` → `{ label: "Damage", dice: "2d6", stat: "stats.str" }`;
    - `"d8"` → `"1d8"`; `"1d6 + 1"` → `"1d6+1"`;
    - a blank label, `"2d"`, `"1d6+1d4"` and stat `"str"` are refused, each on its field;
    - both blank → the dice message on `["dice"]`;
    - 11 rolls → "Keep a card to 10 rolls.".
  - `readCardRolls`:
    - `null` → `[]`;
    - `[{ label: "Heal", dice: "1d6+1" }]` → `[{ label: "Heal", dice: "1d6+1", stat: "" }]`;
    - entries with no label, strings and `null` are dropped.
  - `rollFormula`: `"2d6 + stats.str"`, `"stats.hd"`, `"1d6+1"`.
  - `statBlockNeedsSchema`:
    - `{ idSystem: 3, group: "stats", label: "x" }` is kept as `{ idSystem: 3, group: "stats" }`;
    - group `"Stats"` is refused;
    - `[stats@3, stats@4]` → "This deck already needs a stat block named stats." on `[1, "group"]`;
    - 11 needs are refused.
  - `readStatBlockNeeds`: `[{ idSystem: 3, group: "stats" }, { group: "x" }, "y"]` → the first alone.
  - `needLabel`: `("Dungeons & Dragons (Basic)", "stats")` → "Dungeons & Dragons (Basic) · stats"; `(null, "stats")` → "A deleted system · stats".
  - `groupRollStats(template, "stats")` → refs in order:
    - `stats.str` (number, "1d20", "Strength");
    - `stats.ac` (number, "");
    - `stats.hd` (dice);
    - `stats.hp` (number);
    - `stats.mod` (number, "");
    - `stats.die` (dice);
    - `notes` and `words` absent.

    `"attack"` → `[attack.damage]`; `"magic"` → `null`.
  - `rollProblems`, with needs `stats` and `attack` and their choices:
    - blank dice + `stats.ac` → the AC message on `rolls.0.dice`;
    - blank + `stats.str`, blank + `stats.hd`, and `"1d4"` + `stats.ac` → `{}`;
    - a third roll naming `magic.bolt` → its message on `rolls.2.stat`;
    - a stat its need has no choice for (`stats.gone`) → `{}`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/card-rolls.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 3: How a roll reads the holder's stats, and its notation

**Files:**
- Modify: `apps/web/src/lib/card-rolls.ts`, `apps/web/src/lib/card-rolls.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `type RollStat = { kind: "none" } | { kind: "number"; label: string; value: number; die: string } | { kind: "dice"; label: string; dice: string } | { kind: "missing"; label: string }`.
  - `rollStatFrom(roll: CardRoll, needs: string[], definition: StatBlockDefinition | null, block: StatBlock | undefined): RollStat`, following Call 7.
    - `needs` is the names of the deck's needs.
    - `block` is the holder's stored block of the template's system, evaluated with `evaluateStatBlock(definition, tidyStatBlock(definition, block))`.
    - `label` is the template stat's `statLabel`, else the name after the dot.
  - `cardRollNotation(roll: CardRoll, stat: RollStat): string`, following Call 8; `""` when there is nothing to roll. Card dice that don't read as dice count as blank.
  - `cardRollLabel(title: string, cardTitle: string, roll: CardRoll, stat: RollStat): string`: `` `for ${title}: ${cardTitle}, ${roll.label}` `` plus `` ` (no ${stat.label})` `` when missing.
  - `nothingToRoll(stat: RollStat): string`: missing → `` `There is nothing to roll: no ${stat.label}.` ``; else `NOTHING_TO_ROLL`.
  - `missingNeeds(decks: { statBlockNeeds: StatBlockNeed[] }[], carried: string[]): string[]`: the need names of all the decks that `carried` lacks, each once, in order.
  - `type RollFrom = { idSceneElement?: number }`; `rollFromSchema = z.object({ idSceneElement: idSchema.optional() })`.

- [ ] **Step 1: Write the failing tests.** The block:
  - `stats`: `{ str: 3, ac: 5, hd: "2d8", notes: "brave", hp: { value: 7, max: 9 }, die: "d8" }`;
  - `attack`: rows Sword (`damage` "1d8"), then Bow ("1d6").

  Needs are `["stats", "attack"]` unless a case says otherwise.
  - `rollStatFrom` finds:
    - stat `""` → none;
    - `stats.str` → number 3, die "1d20", label "Strength";
    - `stats.ac` → number 5, die "";
    - `stats.hd` → dice "2d8";
    - `stats.mod` → number −7;
    - `stats.die` → dice "1d8", and with `die: 3` → number 3, die "";
    - `attack.damage` → dice "1d8" (the first row);
    - `stats.hp` with nothing stored but the block carried → number 0.
  - `rollStatFrom` gives missing for:
    - `stats.notes` ("notes");
    - `attack.damage` when `attack` is `[]`;
    - `stats.str` when the block lacks `stats` (label "Strength");
    - `stats.hd` with no dice stored;
    - `stats.luck` ("luck");
    - `stats.str` with needs `["attack"]` (label "Strength");
    - anything with `definition` null.
  - `cardRollNotation`:
    - `2d6` + none → "2d6";
    - `2d6` + number 3 → "2d6+3", −1 → "2d6-1", 0 → "2d6";
    - `1d6+1` + 3 → "1d6+4", −1 → "1d6";
    - blank + number 3 with die "1d20" → "1d20+3", 0 → "1d20", −2 → "1d20-2";
    - blank + number with die "" → "";
    - `2d6` + dice "1d8" → "2d6+1d8"; blank + dice "1d8" → "1d8";
    - `2d6` + missing → "2d6"; blank + missing → "";
    - dice "junk" + none → "".
  - `cardRollLabel("Goblin 1", "Fireball", damage, number)` → "for Goblin 1: Fireball, Damage"; with missing "Strength" → "… Damage (no Strength)".
  - `nothingToRoll`: missing "hd" → "There is nothing to roll: no hd."; number → "There is nothing to roll.".
  - `missingNeeds`:
    - decks needing `[stats, attack]` and `[attack, magic]` with `["stats"]` carried → `["attack", "magic"]`;
    - all carried → `[]`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/card-rolls.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 4: Decks read and save the stat blocks they need

**Files:**
- Modify:
  - `apps/web/src/lib/deck-schemas.ts`: `deckFieldsSchema.statBlockNeeds = statBlockNeedsSchema`;
  - `apps/web/src/db/decks.ts`;
  - `apps/web/src/lib/hands.ts` and `apps/web/src/db/hands.ts`: `HandDeck.statBlockNeeds`;
  - `apps/web/src/components/decks/actions.ts`;
  - `apps/web/src/components/decks/deck-form.tsx`: only `defaultValues.statBlockNeeds = deck?.statBlockNeeds ?? []`; the picker comes in Task 9.
- Test: `apps/web/src/components/decks/actions.test.ts`, `apps/web/src/db/hands.test.ts`, `apps/web/src/lib/deck-schemas.test.ts`.
- Fixtures that build a `Deck` or a `HandDeck` gain `statBlockNeeds: []`, as the type checker finds them: `deck-editor.test.tsx`, `deck-card.test.tsx`, `system-decks-section.test.tsx`, `add-deck-dialog.test.tsx`, `'src/app/**/systems/*/system-decks-card.test.tsx'`, and the hands tests.

**Interfaces:**
- Consumes: Task 2 (`StatBlockNeed`, `ShownNeed`, `statBlockNeedsSchema`, `readStatBlockNeeds`, `needLabel`); `statBlockSystems`, `storyTemplate` (`db/stat-block-systems.ts`); `systemLabel` (`lib/stories.ts`).
- Produces:
  - `Deck.statBlockNeeds: ShownNeed[]`. `readDecks` reads the column and labels each need with `needLabel`, finding the needs' systems in one query.
  - `HandDeck.statBlockNeeds: StatBlockNeed[]`, filled by `toHandDeck`.
  - `sa_saveDeck` writes `statBlockNeeds`, which now comes with `DeckFields`.
  - `type StatBlockChoice = { idSystem: number; systemLabel: string; groups: { name: string; label: string }[] }`.
  - `sa_listStatBlockChoices(owner: DeckOwner): Promise<StatBlockChoice[] | null>`:
    - for the designs (only an administrator, via `canEditDecksOf`): every system with stats (`statBlockSystems(null)`);
    - for a story (only its storyteller): the story's template alone, as one entry for the story's system, `[]` when it has none;
    - null for anyone else;
    - a group's `label` is `group.label || group.name`.

- [ ] **Step 1: Write the failing tests.**
  - `decks/actions.test.ts`. Give the fixture system `SYSTEM_NAME` a template on insert:
    - `stats` (plain): `str` Display "number", label "Strength", roll "1d20"; `ac` Display "number", label "AC", roll ""; `hd` Dice;
    - `attack` (repeating): `weapon`; `damage` Dice.

    Add `statBlockNeeds: []` to `deckFields`. Then:
    - `a deck keeps the stat blocks it needs, labelled, and changing them is one save`:
      - a design saved with `[{ idSystem, group: "stats" }]` reads back labelled `needLabel(<the system's label>, "stats")`;
      - a story deck likewise;
      - the version goes up by 1;
      - a need whose system the test deletes reads "A deleted system · stats".
    - `a deck refuses a stat block it already needs` → `errors["statBlockNeeds.1.group"]` "This deck already needs a stat block named stats.".
    - `lists the stat blocks a design may need for administrators, and a story's for its storyteller`:
      - the admin's design list includes the fixture system with groups `stats` and `attack`;
      - `{ idStory }` → one entry, the fixture system;
      - a storyteller asking for the designs, and the other storyteller asking for the story → null.
    - `a copy carries its design's needs` (through `sa_addDeck`).
  - `db/hands.test.ts`: a hand's `decks` carry their `statBlockNeeds`.
  - `deck-schemas.test.ts`: `deckFieldsSchema` takes and checks `statBlockNeeds`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test --test-concurrency=1 src/components/decks/actions.test.ts src/db/hands.test.ts src/lib/deck-schemas.test.ts` — FAIL.
- [ ] **Step 3: Implement,** then fix the fixtures.
- [ ] **Step 4: Run** those files, then `src/components/decks/*.test.tsx src/components/hands/*.test.tsx` and `npx tsc --noEmit -p .` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 5: Cards read and save their rolls

**Files:**
- Modify:
  - `apps/web/src/lib/deck-schemas.ts`: `cardFieldsSchema.rolls = cardRollsSchema`; `cardFormSchema.rolls = fields.rolls`;
  - `apps/web/src/db/decks.ts`;
  - `apps/web/src/components/decks/actions.ts`;
  - `apps/web/src/components/decks/card-dialog.tsx`: only `defaultValues.rolls = card?.rolls ?? []`; the editor comes in Task 10.
- Test: `apps/web/src/components/decks/actions.test.ts`, `apps/web/src/db/hands.test.ts`, `apps/web/src/lib/deck-schemas.test.ts`.
- Fixtures that build a `DeckCardData` or `HandCard` gain `rolls: []`: `card-face.test.tsx`, `deck-editor.test.tsx`, the hands tests, `deck-schemas.test.ts`, `decks-schema.test.ts`, `deck-copies.test.ts`.

**Interfaces:**
- Consumes: Task 2 (`CardRoll`, `readCardRolls`, `cardRollsSchema`, `groupRollStats`, `rollProblems`, `NeedStats`); Task 4 (`Deck.statBlockNeeds`).
- Produces:
  - `DeckCardData.rolls: CardRoll[]`, so `HandCard` has them too. `DeckCardRow` takes `rolls: unknown`; `deckCardColumns` selects them; `toDeckCardData` reads them with `readCardRolls`.
  - `readNeedStats(owner: DeckOwner, idDeck: number): Promise<NeedStats[]>` in `db/decks.ts`: the deck's needs, labelled, each with `groupRollStats` from the template Call 5 names. A design uses the need's system from `statBlockSystems(null)`; a story's deck uses `storyTemplate(idStory)`. `stats: null` when that template lacks the stat block, or there is none.
  - `sa_saveCard` writes `rolls`, after refusing on `rollProblems(rolls, await readNeedStats(owner, idDeck))`.
  - `sa_listRollStats(owner: DeckOwner, idDeck: number): Promise<NeedStats[] | null>`: for whoever may edit the deck (`editableDeck`), else null.

- [ ] **Step 1: Write the failing tests.**
  - `decks/actions.test.ts`, with `rolls: []` added to `cardFields`:
    - `a card keeps its rolls, tidied, and changing them alone is one save`: a design needing `stats` and a story deck needing `stats` each save `[{ label: " Damage ", dice: "2D6", stat: "stats.str" }]`. Each reads back as `{ label: "Damage", dice: "2d6", stat: "stats.str" }`, and the story deck's version goes up by 1 when only its rolls change.
    - `a roll's stat must be of a stat block the deck needs`: `errors["rolls.0.stat"]` for `attack.damage` on a deck needing only `stats`.
    - `blank dice with a stat that has no die is refused, for a design and a story deck alike`: `errors["rolls.0.dice"]` "AC has no die of its own, so give the roll dice."; blank + `stats.str` and blank + `stats.hd` save.
    - `a roll with neither dice nor stat is refused on its dice`.
    - `lists each need's stats for the deck's editor`:
      - a design needing `stats` and `attack` → refs `stats.str`, `stats.ac`, `stats.hd`, then `attack.damage`;
      - a story deck whose story has its own template copy holding only `stats.hd` → `stats` gives `[stats.hd]` and `attack` gives `stats: null`;
      - another storyteller → null.
  - `db/hands.test.ts`: a dealt card carries its deck card's `rolls`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test --test-concurrency=1 src/components/decks/actions.test.ts src/db/hands.test.ts src/lib/deck-schemas.test.ts` — FAIL.
- [ ] **Step 3: Implement,** then fix the fixtures.
- [ ] **Step 4: Run** those files, then `src/components/decks/*.test.tsx src/components/hands/*.test.tsx`, then `src/db/decks-schema.test.ts src/db/deck-copies.test.ts` (with `--test-concurrency=1`), and `npx tsc --noEmit -p .` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 6: Needs and rolls through Update and Take everything

**Files:**
- Modify: `apps/web/src/lib/deck-update.ts`, `apps/web/src/lib/deck-update-words.ts`, `apps/web/src/components/decks/update-actions.ts`
- Test: `apps/web/src/lib/deck-update.test.ts`, `apps/web/src/lib/deck-update-words.test.ts`, `apps/web/src/components/decks/update-actions.test.ts`

**Interfaces:**
- Consumes: `readCardRolls`, `rollFormula`, `readStatBlockNeeds` (Task 2); the column and the snapshot (Task 1).
- Produces:
  - `SETTINGS_FIELDS` gains `"stat_block_needs"`, last.
  - The settings `UPDATE decks … FROM deck_stocks` in `update-actions.ts` sets `stat_block_needs = ds.stat_block_needs`.
  - `fieldLabel("settings", "stat_block_needs")` → "Stat blocks needed".
  - `fieldValue("stat_block_needs", v)` → the names joined by ", "; "None" when empty.
  - `fieldValue("rolls", v)` → `` `${label}: ${rollFormula(roll)}` `` joined by "; "; "None" when empty.
  - Already in place, pinned here: copies carry rolls (`deck-copies.test.ts` "a copy carries every setting and card column…"); `card_snapshot` and `CARD_FIELDS` compare rolls; Apply and Take everything write them (`update-actions.ts:354,370-374`).

- [ ] **Step 1: Write the tests.**
  - `deck-update-words.test.ts`:
    - the label above;
    - `fieldValue("stat_block_needs", [{ idSystem: 3, group: "stats" }, { idSystem: 3, group: "attack" }])` → "stats, attack";
    - `fieldValue("rolls", [{ label: "Heal", dice: "1d6+1", stat: "" }, { label: "Damage", dice: "2d6", stat: "stats.str" }])` → "Heal: 1d6+1; Damage: 2d6 + stats.str";
    - `[]` → "None" for both.
  - `deck-update.test.ts`:
    - a design adding a need offers `settings` ticked, with a `stat_block_needs` field;
    - a design changing a card's rolls offers that card with a `rolls` field;
    - when the copy's storyteller changed it too → `changedByYou`, unticked.
  - `update-actions.test.ts` (add `rolls` to the `copyCards` select):
    - `takes a design's needs and a card's rolls, and Take everything gives them back`:
      1. Copy a design.
      2. In one `editDesign` save, give the design a need and a card a roll.
      3. `sa_getDeckUpdate` offers the settings (`stat_block_needs`) and the card (`rolls`).
      4. Applying both leaves the copy with the design's needs and rolls.
      5. The storyteller changes both on the copy; `sa_replaceDeckFromDesign` puts the design's back.
    - `a copy made before needs existed reads its settings as unchanged`: simulate a copy whose snapshot lacks the key, then complete it as Task 1's fill does. `sa_getDeckUpdate` offers no `settings` item.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/deck-update-words.test.ts src/lib/deck-update.test.ts src/components/decks/update-actions.test.ts`. Expected: FAIL on the words, the needs field and the Apply of needs. The rolls comparison cases may pass already, which pins them.
- [ ] **Step 3: Implement,** and update `fieldValue`'s docblock, which says rolls are "shown as stored".
- [ ] **Step 4: Run** those files and `src/components/decks/update-deck-dialog.test.tsx` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 7: Lift the stat-roll helpers into `db/stat-rolls.ts`

**Files:**
- Create: `apps/web/src/db/stat-rolls.ts`, `apps/web/src/db/stat-rolls.test.ts`
- Modify: `apps/web/src/components/stat-blocks/actions.ts`, `apps/web/src/lib/scene-elements.ts`, `apps/web/src/lib/scene-elements.test.ts`

**Interfaces:**
- Produces, in `db/stat-rolls.ts`. These move from `stat-blocks/actions.ts` with their docblocks and unchanged behaviour:
  - `type StatBlockHolder` and `type RollAs`. The actions module re-exports both (`export type { RollAs, StatBlockHolder } from "@/db/stat-rolls"`), so no importer changes.
  - `holderSchema`; `type LoadedHolder` (was `Loaded`); `loadHolder(holder: StatBlockHolder): Promise<LoadedHolder | null>`; `NO_STATS`.
  - `statBlockTarget(userId: string, holder: StatBlockHolder, idSystem: number): Promise<{ ok: true; holder: StatBlockHolder; found: LoadedHolder; system: StatBlockSystem } | { ok: false; error: string }>`, which was `target()`.
  - `sayRoll(idStory: number, current: CurrentScene, userId: string, roll: Roll): Promise<void>`.
- New in `db/stat-rolls.ts`: `holderRollAs(holder: StatBlockHolder): Promise<RollAs | null>`. The caller has already checked ownership.
  - a scene element → `{ title: rollTitle(fields, link.elementShowing), quiet: link.status === SCENE_ELEMENT_HIDDEN }`;
  - an element → `{ title: element.name, quiet: false }` (Call 10);
  - null when the holder is not in `holder.idStory`.
- Produces, in `lib/scene-elements.ts`: `rollTitle(fields: ElementFields, showing: unknown): string` = `pillText(fields, isElementShowing(showing) ? showing : "name").label`. `linkTitle` in `stat-blocks/actions.ts` calls it.

- [ ] **Step 1: Write the failing tests.**
  - `scene-elements.test.ts`, `rollTitle`: the label for `"label"`; the name when that label is empty; the title for `"title"`; the name for an unknown showing.
  - `db/stat-rolls.test.ts` (`describeWithDb`). Fixtures: a story of the test user with an element "Fixture Roll Words" and a scene with a link labelled "Goblin 1" showing `"label"`; another storyteller's story with an element. `holderRollAs`:
    - the element → `{ title: "Fixture Roll Words", quiet: false }`;
    - the link → `{ title: "Goblin 1", quiet: false }`, and `quiet: true` once the link is `INVISIBLE`;
    - the other story's element, or the link asked for under the other story's id → null.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/scene-elements.test.ts src/db/stat-rolls.test.ts` — FAIL.
- [ ] **Step 3: Implement.** Move the code; `stat-blocks/actions.ts` imports what it used from `@/db/stat-rolls` and keeps only the re-export.
- [ ] **Step 4: Run** (with `--test-concurrency=1`) those two files, then `src/components/stat-blocks/actions.test.ts`, `'src/app/**/run/run-stats-pane.test.tsx'`, `src/test/guest-gate.test.ts` and `src/test/architecture.test.ts`, then `npx tsc --noEmit -p .` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 8: `sa_rollCard` and `sa_heldStatBlocks`

**Files:**
- Create: `apps/web/src/components/hands/roll-actions.ts`, `apps/web/src/components/hands/roll-actions.test.ts`
- Modify: `apps/web/src/lib/messages.ts`: `CARD_NOT_IN_A_HAND = "That card is not in a hand."`, moved from `NOT_IN_A_HAND` in `components/hands/actions.ts`, which then imports it.

**Interfaces:**
- Consumes:
  - Task 3: `rollStatFrom`, `cardRollNotation`, `cardRollLabel`, `nothingToRoll`, `rollFromSchema`, `RollFrom`, `MAX_CARD_ROLLS`;
  - Task 2: `readCardRolls`, `readStatBlockNeeds`;
  - Task 7: `statBlockTarget`, `sayRoll`, `holderRollAs`;
  - `ownedCard`, `ownedHand`, `ownedSceneElement`, `handOwnerAccess` (`db/story-access.ts`); `storyTemplate`; `hasStats`, `systemKey`, `carriedGroups`; `currentScene`; `rollDice`.
- Produces private helpers:
  - `rollHolder(userId, idStory, owner: HandOwner, from: RollFrom): Promise<StatBlockHolder | null>`, per Calls 7 and 13. An element's `from.idSceneElement` must pass `ownedSceneElement(…, { allowLocked: true, idStory })`, with `link.idElement` equal to the hand's element.
  - `holderTemplate(userId, holder)`:
    - with no `storyTemplate(idStory)`, or one without stats → `{ definition: null, block: undefined }`;
    - otherwise `statBlockTarget(userId, holder, template.idSystem)` → `{ definition: checked.system.definition, block: checked.found.blocks[systemKey(idSystem)] }`.
- Produces `type RollCardResult = { ok: true; roll: Roll; posted: boolean } | { ok: false; error: string }`.
- Produces `sa_rollCard(idCard: number, rollIndex: number, from: RollFrom = {}): Promise<RollCardResult>`:
  1. Bad input, or a card not the caller's (`ownedCard`) → "That card is not yours to roll."; a card in the discard pile → `CARD_NOT_IN_A_HAND`. `canEdit` is not asked (Call 12).
  2. Read the card's deck card title and rolls, and its deck's `stat_block_needs`. No roll at `rollIndex` → `NOTHING_TO_ROLL`.
  3. `rollHolder` (a refusal → "That card is not yours to roll."), then `holderTemplate`, then `stat = rollStatFrom(roll, needs.map(n => n.group), definition, block)`.
  4. `notation = cardRollNotation(roll, stat)`; `""` → `nothingToRoll(stat)`. Then `as = holderRollAs(holder)`, and `rollDice(notation, cardRollLabel(as.title, cardTitle, roll, stat))`.
  5. `as.quiet` or no `currentScene` → `{ ok: true, roll, posted: false }`; else `sayRoll` → `posted: true`.
- Produces `sa_heldStatBlocks(owner: HandOwner, from: RollFrom = {}): Promise<string[] | null>`: the names of the story template's stat blocks the holder carries (`carriedGroups`), `[]` with no template. Null when the owner is not the caller's (`handOwnerAccess`) or the link is refused.

- [ ] **Step 1: Write the failing database tests** (`describeWithDb`). Make the fixtures as `hands/actions.test.ts:66-140` makes its own; put decks, deck cards, hands and cards straight into their tables.
  - The system's template:
    - `stats`: `str` (label "Strength", roll "1d20"), `ac` (label "AC"), `hd` (Dice);
    - `attack`: keyed by `weapon`, with `damage` (Dice).
  - My story and another storyteller's story.
  - Element "Fixture Roller": `stats` `{ str: 3, ac: 5, hd: "2d8" }`; `attack` rows Sword ("1d8"), then Bow ("1d6").
  - Element "Fixture Bystander".
  - An open scene with links of the Roller "Goblin 1" (`stats` `{ str: 5 }`) and "Goblin 2" (`stats` `{ str: 7 }`), both showing `"label"`, and a link of the Bystander.
  - A complete scene with a link of the Roller, and a link in the other story.
  - A deck of my story needing `[{ idSystem, group: "stats" }, { idSystem, group: "attack" }]`, with a deck card "Fireball" whose rolls are:
    - 0 Damage: `2d6` + `stats.str`;
    - 1 Hit dice: `` + `stats.hd`;
    - 2 Strike: `1d4` + `attack.damage`;
    - 3 Guard: `` + `stats.ac`;
    - 4 Luck: `1d6` + `stats.luck`;
    - 5 Check: `` + `stats.str`.
  - Hands on the element, on Goblin 1 and on the complete scene's link, each holding a dealt Fireball; one Fireball in the discard pile.

  Tests:
  1. `rolls an element's card with the element's own stats, under its name`: roll 0 → notation "2d6+3", label "for Fixture Roller: Fireball, Damage", `posted: false` (no session).
  2. `opened from a pill, an element's card reads that copy's live stats and speaks as its pill`: roll 0 with `{ idSceneElement: goblin1 }` → "2d6+5", "for Goblin 1: Fireball, Damage"; from Goblin 2 → "2d6+7".
  3. `a scene copy's card always reads its own copy`: Goblin 1's card, roll 0 → "2d6+5", even with `{ idSceneElement: goblin2 }`.
  4. `adds a Dice stat's dice, and a repeating stat block's from its default row`: the element's card, roll 1 → "2d8", roll 2 → "1d4+1d8", roll 5 → "1d20+3".
  5. `rolls the card's dice alone for a stat the holder lacks or the deck no longer needs, and refuses when nothing is left`:
     - Goblin 1's roll 2 → "1d4", label ending ", Strike (no damage)";
     - the element's roll 4 → "1d6", ", Luck (no luck)";
     - with the deck's needs set to `stats` alone, the element's roll 2 → "1d4", "(no damage)";
     - Goblin 1's roll 1 → "There is nothing to roll: no hd.";
     - the element's roll 3 → "There is nothing to roll.".
  6. `reads the story's own copy of its template in the system's place`: with `stories.statBlockDefinition` set to the template with `str` rolling "1d12", the element's roll 5 → "1d12+3". With that copy holding no `attack`, the element's roll 2 → "1d4", "(no damage)". Set it back after.
  7. `says the roll in the chat while a session is played, unless the copy is invisible`. Copy the session setup and teardown of `src/components/stat-blocks/actions.test.ts:657-724`.
     - Goblin 1's card, roll 0 → `posted: true`, one chat line matching `/^\d+ for Goblin 1: Fireball, Damage$/`.
     - The element's card from the library → `posted: true`, a line "… for Fixture Roller: Fireball, Damage".
     - Goblin 1 set `INVISIBLE` → `posted: false`, no new line.
  8. `refuses what is not the caller's to roll; a complete scene's card still rolls`:
     - the other storyteller → "That card is not yours to roll.";
     - the discard-pile card → "That card is not in a hand.";
     - roll index 6 → "There is nothing to roll.";
     - `{ idSceneElement }` of the other story's link, or of the Bystander's link → "That card is not yours to roll.";
     - the complete scene's card, roll 0 → `ok: true`.
  9. `says which stat blocks a holder carries`, through `sa_heldStatBlocks`:
     - the element's owner → `["stats", "attack"]`;
     - `{ idElement }` with `{ idSceneElement: goblin1 }` → `["stats"]`;
     - `{ idSceneElement: goblin1 }` → `["stats"]`;
     - the other storyteller → null.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/roll-actions.test.ts` — FAIL.
- [ ] **Step 3: Implement.** A roll writes nothing, so it takes no locks.
- [ ] **Step 4: Run** (with `--test-concurrency=1`) it, `src/components/hands/actions.test.ts` (for the moved constant) and `src/test/guest-gate.test.ts` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 9: The needs picker in the deck form

**Files:**
- Create: `apps/web/src/components/decks/stat-block-needs-field.tsx`
- Modify: `apps/web/src/components/decks/deck-form.tsx`, `apps/web/src/components/decks/deck-editor.test.tsx` (its `./actions` mock gains `sa_listStatBlockChoices`)

**Interfaces:**
- Consumes: `sa_listStatBlockChoices`, `StatBlockChoice`, `Deck.statBlockNeeds` (Task 4); `ShownNeed`, `needLabel`, `MAX_STAT_BLOCK_NEEDS` (Task 2).
- Produces `<StatBlockNeedsField value={ShownNeed[]} onChange={(needs: ShownNeed[]) => void} owner={DeckOwner} choices={StatBlockChoice[] | null} error={string | undefined} />`, which `DeckForm` draws through a `Controller` on `statBlockNeeds`:
  - The heading is "Stat blocks needed". The helper text: "The stat blocks its card rolls take their stats from. At the table a story reads the stat block of the same name in its own template. Removing one leaves the card rolls that read it rolling their own dice."
  - Each need is a row: its label, and `IconButtonWithTooltip` "Remove <label>".
  - Adding a need:
    - a design: a "System" select of `choices`, then a "Stat block" select of that system's groups;
    - a story's deck: the "Stat block" select alone, from the story's template;
    - then "Add stat block" appends `{ idSystem, group, label: needLabel(systemLabel, group) }`.
  - Names already needed are not offered, and the add row is gone at `MAX_STAT_BLOCK_NEEDS`.
  - With no choices: "No system has a stat block template yet." for a design, "This story has no stat block template." for a story's deck.
  - `DeckForm` loads `sa_listStatBlockChoices(owner)` once on mount. `applyActionErrors` takes a predicate that accepts `FIELDS` and keys starting `statBlockNeeds`.

- [ ] **Step 1: Write the failing component tests** in `deck-editor.test.tsx`. Mock `sa_listStatBlockChoices` to give "Dungeons & Dragons (Basic)" (−122: `stats`, `attack`) and "Palladium" (−5: `attributes`).
  - `a design picks the stat blocks it needs, a system and then one of its stat blocks`:
    1. Open New deck; choose System "Dungeons & Dragons (Basic)", Stat block "stats", then Add stat block.
    2. A row "Dungeons & Dragons (Basic) · stats" appears, and "stats" is no longer offered.
    3. Save. `sa_saveDeck` gets `statBlockNeeds: [{ idSystem: -122, group: "stats" }]` (the form's resolver strips the label).
  - `a story's deck offers its story's template alone`: no System select; the Stat block select lists the mocked single entry's groups.
  - `removing a need saves the deck without it`: a deck with two needs; "Remove … · attack" and Save sends the other alone.
  - `a need whose system is gone keeps its label`: the deck's need "A deleted system · stats" shows as a row.
  - `with nothing to pick, the form says so`: both messages.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/decks/deck-editor.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, then `npx tsc --noEmit -p .` and `npx eslint src/components/decks` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 10: The rolls editor in the card dialog

**Files:**
- Create: `apps/web/src/components/decks/card-rolls-field.tsx`, `apps/web/src/components/decks/card-dialog.test.tsx`
- Modify: `apps/web/src/components/decks/card-dialog.tsx`, `apps/web/src/components/decks/deck-editor.test.tsx` (its `./actions` mock gains `sa_listRollStats`)

**Interfaces:**
- Consumes: `cardFormSchema` with `rolls`, `sa_listRollStats`, `NeedStats` (Tasks 2 and 5); `MAX_CARD_ROLLS`, `rollProblems`.
- Produces `<CardRollsField control={Control<CardFormInput, unknown, CardFormValues>} register={UseFormRegister<CardFormInput>} errors={FieldErrors<CardFormInput>["rolls"]} needs={NeedStats[] | null} />`, a `useFieldArray` over `rolls`:
  - A "Rolls" heading with "Add roll", which is gone at `MAX_CARD_ROLLS`; "No rolls." when there are none.
  - Each row:
    - inputs "Roll N label" (placeholder "Damage") and "Roll N dice" ("2d6");
    - a `NativeSelect` "Roll N stat":
      - "None" (`""`) first;
      - then one `<optgroup label={need.label}>` per need, each stat an option with `value={ref}` and its `statLabel` as text, or a disabled "No stats to pick" when `stats` is null;
      - when the row's current stat is not among the options, one more option "<ref> (no longer offered)" (Call 6);
    - each with its `Field.ErrorText`;
    - `IconButtonWithTooltip` "Remove roll N".
  - When the deck needs no stat block, the helper says "This deck needs no stat blocks yet. Add them in the deck's settings to let a roll add a stat.", and the stat select shows only on a row that already has a stat.
- `CardDialog`:
  - loads `sa_listRollStats(deck.owner, deck.idDeck)` once on mount; `needs` is null until it answers;
  - before calling `sa_saveCard`, puts `rollProblems(values.rolls, needs ?? [])` on the fields and stops if there are any;
  - `applyActionErrors` takes a predicate that accepts `FIELDS` and `/^rolls\.\d+\.(label|dice|stat)$/`;
  - the section sits after Counter max.

- [ ] **Step 1: Write the failing component tests** in `card-dialog.test.tsx`. Mock `./actions` with `sa_saveCard` and `sa_listRollStats`. The latter gives:
  - `stats` (label "Dungeons & Dragons (Basic) · stats"): `stats.str` "Strength" die "1d20", `stats.ac` "AC" die "", `stats.hd` dice;
  - `magic`, with `stats: null`.

  Tests:
  - `adds rolls and saves them tidied`:
    1. Add roll twice.
    2. Fill "Damage" / "2D6" / select `stats.str`, then "Hit dice" / "" / `stats.hd`.
    3. Save. `sa_saveCard` gets `rolls: [{ label: "Damage", dice: "2d6", stat: "stats.str" }, { label: "Hit dice", dice: "", stat: "stats.hd" }]`.
  - `offers the stats of each stat block the deck needs`: the select's option groups and options as mocked, and "No stats to pick" disabled under `magic`.
  - `refuses blank dice with a stat that has no die, and a roll with neither`: the two messages, and no `sa_saveCard`.
  - `fills the rows from the card, and Remove roll takes one out`.
  - `a roll whose stat block the deck no longer needs shows it and asks for another`: a card roll `attack.damage` shows "attack.damage (no longer offered)" selected; Save shows "Pick a stat of a stat block this deck needs, or none." and saves nothing.
  - `a refusal from the server lands on the roll's field`: `{ "rolls.0.dice": "…" }`.
  - `a deck that needs nothing says where to add stat blocks`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/decks/card-dialog.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it with `src/components/decks/deck-editor.test.tsx`, then `npx tsc --noEmit -p .` and `npx eslint src/components/decks` — PASS.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 11: Dice and "Needs" at the table

**Files:**
- Create: `apps/web/src/components/hands/card-roll-dice.tsx`, `apps/web/src/components/hands/card-roll-dice.test.tsx`
- Modify: `apps/web/src/components/hands/hand-card.tsx`, `hand-view.tsx` (+ `hand-view.test.tsx`), `hands-section.tsx` (+ `hands-section.test.tsx`), `apps/web/src/components/run/run-hand-sections.ts` (+ `run-hand-sections.test.ts`), `apps/web/src/components/run/run-element-panel.tsx`, `GLOSSARY.md`

**Interfaces:**
- Consumes: `sa_rollCard`, `sa_heldStatBlocks`, `RollCardResult` (Task 8, from `./roll-actions`); `RollFrom`, `rollFormula`, `missingNeeds`, `CardRoll` (`@/lib/card-rolls`); `rollText` (`@/lib/roll`).
- Produces `<CardRollDice idCard={number} rolls={CardRoll[]} rollFrom?={RollFrom} />`:
  - With `rollFrom`: one `Button size="xs" variant="ghost"` per roll, with a `Dices` icon and the label, `aria-label` "Roll <label>", inside `WithTooltip` "Rolls <rollFormula>", disabled while a roll is out. It calls `sa_rollCard(idCard, index, rollFrom)`.
    - A refusal shows in a `FormError`.
    - `posted: false` is toasted `{ title: rollText(roll), description: roll.detail, type: "info" }`; a posted roll shows nothing here.
  - Without `rollFrom`: a muted line per roll, "<label>: <rollFormula>".
  - A card with no rolls draws nothing.
- Produces `rollFrom?: RollFrom` on `HandCardView`, `HandView` and `HandsSection`, passed down. HandView's `renderCard` hands it to every layout's cards. `HandCardView` draws `CardRollDice` under its buttons, before `extra`, whether or not it has `canEdit`.
- Produces `carried?: string[]` on `HandView`. When it is given and `missingNeeds(hand.decks, carried)` is not empty, the note "Needs: <names joined by ", ">" shows under the hand's heading.
- `HandsSection` loads `sa_heldStatBlocks(owner, rollFrom ?? {})` beside `sa_listHands`, and hands the answer to each `HandView` as `carried`. A failure or a null shows no note and no error.
- `HandSectionSpec` gains `rollFrom: RollFrom`:
  - "In this scene" → `{}`;
  - "Always" → `{ idSceneElement: linkIdSceneElement }`;
  - the library's "Hands" → `{}`.

  `RunElementPanel` passes `rollFrom={section.rollFrom}`. The element edit page passes none, so it gets the text lines; its section still shows the note.

- [ ] **Step 1: Write the failing tests.**
  - `card-roll-dice.test.tsx`: mock `./roll-actions`, render `<Toaster />`, and call `toaster.remove()` in `afterEach`. With `rollFrom: { idSceneElement: 9 }` and rolls Damage (`2d6` + `stats.str`) and Hit dice:
    - "Roll Hit dice" calls `sa_rollCard(5, 1, { idSceneElement: 9 })`;
    - `posted: false` with total 9 and label "for Goblin 1: Fireball, Hit dice" → a toast "9 for Goblin 1: Fireball, Hit dice";
    - `posted: true` → no toast;
    - the refusal "There is nothing to roll: no hd." → an alert;
    - without `rollFrom` → no button, and the text "Damage: 2d6 + stats.str".
  - `hand-view.test.tsx`:
    - a card with a roll in a hand given `rollFrom` has "Roll Damage" inside its group, also with `canEdit` false; given none, the line and no button;
    - a home deck needing `stats` and `attack`, with `carried: ["stats"]` → "Needs: attack";
    - everything carried, or `carried` left out → no note.
  - `hands-section.test.tsx` (mock `./roll-actions` too):
    - `sa_heldStatBlocks` is called with the owner and the section's `rollFrom`, and its answer reaches the note;
    - a rejected call shows no note.
  - `run-hand-sections.test.ts`: each case's `toEqual` gains its `rollFrom`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/card-roll-dice.test.tsx src/components/hands/hand-view.test.tsx src/components/hands/hands-section.test.tsx src/components/run/run-hand-sections.test.ts` — FAIL.
- [ ] **Step 3: Implement,** and update `GLOSSARY.md` "Decks and hands":
  - **Deck design**: the list of what it has gains "the stat blocks it needs".
  - After **Counter**, a new entry **Stat blocks needed**: the stat blocks of a template that a deck's card rolls take their stats from, each named by a system and the stat block's name ("Dungeons & Dragons (Basic) · stats"). They are kept in the deck's settings: a design picks them from any system's template, a story's deck from its story's, and a copy gets its design's. At the table a story reads the holder's stat block of the same name in its own template. A hand whose holder lacks one says "Needs: …".
  - Then a new entry **Card roll**:
    - One of a card's rolls: a label, dice ("2d6", or none) and, optionally, a stat of one of its deck's needed stat blocks, whose value is added. A Dice stat's dice are added instead, and so is a Rack's die.
    - It is rolled from a hand in the run panel, with the stats of the scene copy that holds the hand, else the copy whose pill opened the panel, else the element's own; a repeating stat block gives its default row.
    - The line goes to the chat like a stat roll; only the storyteller sees it when the copy is invisible or no session is being played.
    - A stat the holder lacks rolls the dice alone and says "(no <stat>)".
- [ ] **Step 4: Run** the four files, then the full gate: `npm test`, `npx tsc --noEmit -p .`, `npm run lint` — PASS. A failure in someone else's file is reported, not fixed.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

## After the last task (controller)

Browser check with `just dev`:
1. As an administrator, under Admin → Decks, give a design the needs "Dungeons & Dragons (Basic) · stats" and "· attack", and give a card two rolls picked from them.
2. As the storyteller of a Basic D&D story, copy that design and see the needs and rolls arrive. Change the design again: Update offers "Stat blocks needed" and "Rolls", in words.
3. Remove a need from the copy: its card's roll asks for another stat.
4. At the table:
   - Open an element from its pill and roll a card of its "Always" hand: the chat line names the pill.
   - Make the copy invisible and roll again: a toast.
   - Open the element from the library and roll: a chat line under its name.
5. Give an element without `attack` a hand of the deck: it shows "Needs: attack".
