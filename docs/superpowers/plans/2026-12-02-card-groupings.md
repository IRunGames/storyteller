# Card groupings, sorting and filtering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decks group their cards by up to three fields (card type, kind, a property) with headings, sort inside groups by a built-in field or a property, and the deck editor and Pick gain Ungroup, a values Filter and a search that also reads properties.

**Architecture:** Two plain settings on deck_designs and decks (`group_by text[]`, a widened `sort_column`) replace `sort_by_tags`/`sort_tags`. lib/decks.ts stays the one ordering module, used by server and browser: it sorts grouped or flat, chunks sorted cards into headed groups, labels values, filters hidden values. A per-account, per-deck view preference (useUserPreferences) holds Ungroup and hidden values for the deck editor and Pick. Search text gains property values through an immutable jsonb helper.

**Tech Stack:** Next.js App Router, Chakra UI v3, react-hook-form + zod, Drizzle, Postgres (dbmate), node:test + expect + Testing Library.

**Spec:** docs/superpowers/specs/2026-12-02-card-groupings-design.md

## Global Constraints

- Group field: `card_type`, `kind`, or `property:<key>`, key 1–60 chars, not starting or ending with whitespace; at most 3, no repeats. Sort field: title, sort_order, kind, card_type, copies, counter_max, created_at, or `property:<key>`.
- Values: number; a string that is a plain decimal number counts as that number; other strings are text; booleans are the text `true`/`false`; null/array/object/missing are no value. Order: numbers ascending, then text by the `en` collator (sensitivity base), then no value. Kind: Static, Spendable, Tappable. Card type: its title.
- Groups always ascending; then the sort field in its direction (no value last either way); then id.
- Heading parts joined with ` › `; a property number reads "<Key> <n>" (first letter capitalised, `_` as spaces); text as is; no value "No <key or field, lower case>".
- Search text adds every scalar property value at any depth, leaving out strings starting `http://`, `https://`, `www.` (any case); keys are never included.
- The migration changes no deck's `version` or `edited_at`; Update offers nothing because of it.
- House rules: `sa_` actions, requireAccount first; zod at the edges; prettier --print-width 100; no DROP … CASCADE; one-time migration via `just new`; re-executable SQL sources kept true; preferences through useUserPreferences; tests assert behaviour, never copy; no @irun.games sign-ins, no real rows.
- Do not commit (the user commits).

## Review Focus

1. A copy whose storyteller changed its order before the migration must keep its own sort and get no groups; a copy left alone must take the design's groups, and Update must offer nothing either way (Task 1 test on copy snapshots).
2. Mixed property values (`1`, `"10"`, `"Legend"`, missing) must order 1 < 10 < Legend < no value, grouped and ungrouped, on the server (track, move) as in the browser (Task 2 tests).
3. A hidden value or Ungroup chosen for one deck must not leak to another deck, and a hidden value no card has any more must not hide anything (Task 5 tests).
4. Manual order moves while ungrouped must swap the neighbour shown on screen (Task 3 test, sa_moveCard with grouped false).
5. Pick must still deal a card ticked and then hidden by search or Filter (Task 7 test).

---

### Task 1: Database settings, migration, search text

**Files:**
- Create: `db/functions/immutable_jsonb_search_text.sql`; the migrations, built as the work went as one
  `group_deck_cards.sql` and then split: `do_` migrations by `just function` / `just proc` for each
  function and procedure file, and direct ones (`just new`) for `add_deck_group_by`,
  `move_deck_sort_tags_to_group_by`, `drop_deck_sort_tags`, `update_card_designs_search` and
  `update_deck_cards_search`
- Modify: `db/custom/create_decks_table.sql`, `db/custom/create_deck_cards_table.sql`, `db/functions/deck_snapshots.sql`, `db/functions/instantiate_deck_design.sql`, `db/procedures/_p_update_tables_search_fields.sql`, `db/seeds/seed_deck_designs.sql`, `apps/web/src/db/schema.ts`
- Test: `apps/web/src/db/decks-schema.test.ts`, `apps/web/src/db/deck-copies.test.ts`

**Interfaces:**
- Produces: columns `group_by text[] NOT NULL DEFAULT '{}'` on deck_designs and decks (Drizzle `groupBy: text("group_by").array().notNull().default(sql\`'{}'\`)`); `sort_by_tags`/`sort_tags` gone; snapshot key `group_by`; card_designs/deck_cards `search_text` includes property values.

- [ ] **Step 1: Failing tests** in decks-schema.test.ts: "group_by takes card type, kind and properties, at most three, none twice" (insert design with `{card_type, property:level}` ok; refused: `{title}`, `{property: x}`, `{property:}`, 4 entries, `{kind, kind}`); "sort_column takes a property" (`property:level` ok, `property:` refused); "the seeded spell designs group by level" (-1 `{card_type,property:level}`/title, -2 `{property:level}`/title, -3 `{property:level,card_type}`/sort_order); "search text holds property values but not their keys or web addresses" (card_designs row with properties `{"level": 3, "school": "Evocation", "source_link": "https://x.test/a", "nested": {"tier": "gold"}}`: search_text contains `3`, `Evocation`, `gold`; not `https`, `x.test`, `level`, `school`). In deck-copies.test.ts: the settings snapshot fields list becomes `group_by` in place of `sort_by_tags`, `sort_tags`, and a copy carries the design's `group_by`.
- [ ] **Step 2:** Run `cd apps/web && node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/db/decks-schema.test.ts src/db/deck-copies.test.ts`. Expected: FAIL (no group_by).
- [ ] **Step 3: Migration**, one transaction, guarded so it can run again:
  1. Helper `immutable_jsonb_search_text(jsonb) RETURNS text IMMUTABLE PARALLEL SAFE LANGUAGE sql`: scalars of `jsonb_path_query(_value, 'strict $.**')` with jsonb_typeof in string/number/boolean, as text (`#>> '{}'`), leaving out `~* '^(https?://|www\.)'`, joined by spaces, NULLIF ''. `_p_update_tables_search_fields` accepts `jsonb` columns through it (CREATE OR REPLACE PROCEDURE from its source).
  2. Add `group_by` with CHECK `<table>_group_by` (`cardinality(group_by) <= 3`, every element `IN ('card_type','kind') OR ~ '^property:\S(.{0,58}\S)?$'`, no duplicates); replace `<table>_sort_column` CHECKs with the seven plus the property pattern.
  3. With `tr_bu_deck_designs_version` and `tr_bu_decks_version` DISABLED: set designs -1/-2/-3 as Global Constraints' seeds say; copies of those three whose (sort_by_tags, sort_tags, sort_column, sort_descending) equal their source_snapshot's take the design's group_by and sort_column; every copy's source_snapshot drops `sort_by_tags`, `sort_tags` and gets `group_by` = its design's new group_by (`{}` when the design is gone) and, for copies of -1/-2/-3, `sort_column` = the design's new one. ENABLE both triggers.
  4. Drop `sort_by_tags`, `sort_tags` from both tables (no CASCADE); recreate `deck_settings_snapshot` (both) and `instantiate_deck_design` from their updated sources (group_by in place of the two).
  5. card_designs and deck_cards: drop `search_text`, set their `_tables.search_fields` to `{title,description,tags,properties}`, `CALL _p_update_tables_search_fields()`; raise if either column is missing afterwards.
  Update the re-executable sources (create_decks_table.sql columns and CHECKs, create_deck_cards_table.sql's recipe check, seeds, deck_snapshots.sql, instantiate_deck_design.sql, the procedure, the new helper file) and Drizzle schema.
- [ ] **Step 4:** `just migrate`, `just status`; rerun Step 2. Expected: PASS. Check locally: no deck's version moved (compare a before/after count of `version`, `edited_at` saved before migrating).
- [ ] **Step 5:** Ledger (no commit).

### Task 2: The ordering model (lib)

**Files:** Modify `apps/web/src/lib/deck-schemas.ts`, `apps/web/src/lib/decks.ts`, `GLOSSARY.md`; Test `apps/web/src/lib/decks.test.ts`, `apps/web/src/lib/deck-schemas.test.ts`

**Interfaces:**
- Produces (deck-schemas.ts): `GROUP_FIELDS = ["card_type","kind"]`, `MAX_GROUPINGS = 3`, `type PropertyField = \`property:${string}\``, `type GroupField`, `type SortField = SortColumn | PropertyField`, `propertyFieldSchema`, `groupFieldSchema`, `sortFieldSchema`, `deckOrderSchema = {groupBy: GroupField[], sortColumn: SortField, sortDescending}`, `type DeckOrder`, `CARD_KIND_LABELS`.
- Produces (decks.ts): `SortableCard` gains `properties: Record<string, unknown>`; `type FieldValue = number | string | null`; `cardFieldValue(card, field)`; `sortCards(cards, order, { grouped = true } = {})`; `type CardGroup<T> = { key: string; values: FieldValue[]; heading: string; cards: T[] }`; `groupCards(sorted, order): CardGroup<T>[]` (one group, key "" and heading "", when groupBy is empty); `sameSortGroup(a, b, order)`; `fieldLabel(field)`; `valueLabel(field, value)`; `valueToken(value)` (JSON.stringify); `type HiddenValues = Record<string, string[]>` keyed by group field; `hideValues(cards, order, hidden)`; `groupingChoices(cards, order): { field, label, values: { token, label, count }[] }[]`; `propertyKeys(cards): string[]`; `deckOrderSummary(order)` ("Grouped by Card type › Level, then Title" / "By Title, descending").

- [ ] **Step 1: Failing tests:** "groups by card type then a property, then sorts by title"; "orders property values numbers, numeric text, other text, then none" (`1`, `"10"`, `2`, `"Legend"`, missing → 1, 2, 10, Legend, none); "ungrouped sorts by the sort field alone"; "sorts by a property, nulls last both ways"; "kind groups follow Static, Spendable, Tappable"; groupCards headings ("Cleric › Level 1", "No level"); sameSortGroup; hideValues (hidden token hides, unknown token hides nothing); groupingChoices counts; deckOrderSummary both forms; deck-schemas: groupBy limits and property pattern.
- [ ] **Step 2:** Run the two test files. Expected: FAIL.
- [ ] **Step 3:** Implement; GLOSSARY.md: card order (groupings, sort field), tags filter only.
- [ ] **Step 4:** Run. Expected: PASS.

### Task 3: Server wiring

**Files:** Modify `apps/web/src/db/decks.ts`, `apps/web/src/db/hands.ts`, `apps/web/src/components/decks/actions.ts`, `apps/web/src/components/decks/update-actions.ts`, `apps/web/src/lib/deck-update.ts`, `apps/web/src/lib/deck-update-words.ts`, and every fixture still naming sortByTags/sortTags; Test `apps/web/src/components/decks/actions.test.ts`, `apps/web/src/lib/deck-update.test.ts`, `apps/web/src/lib/deck-update-words.test.ts`

**Interfaces:**
- Consumes: Task 1 columns, Task 2 `DeckOrder`, `sortCards`.
- Produces: `sa_moveCard(owner, id, delta, grouped = true)`; Deck/HandDeck `order` in the new shape; Update field `group_by` labelled "Groups", shown as field labels joined ` › ` ("None" when empty); a `property:<key>` sort column shown as "<Key> (property)".

- [ ] **Step 1: Failing tests:** actions: saves and reads back `groupBy`; refuses a fourth grouping on its field; "moves along the flat list when ungrouped" (two groups, Manual order; moving the last card of group A down with grouped false swaps with the first of group B; with grouped true nothing changes). deck-update(-words): a design's group_by change is offered as Groups with words.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; replace sortByTags/sortTags in reads, saves, Take everything's settings copy, SETTINGS_FIELDS, labels, fixtures.
- [ ] **Step 4:** Run those files plus `npx tsc --noEmit -p apps/web`. Expected: PASS, tsc clean outside UI files Task 4–8 own.

### Task 4: Deck form "Group and sort cards"

**Files:** Modify `apps/web/src/components/decks/deck-form.tsx` (SortTagsField deleted), `apps/web/src/components/decks/deck-editor.tsx`, `apps/web/src/app/(app)/(nav)/admin/decks/design-editor.tsx`; Create `apps/web/src/components/decks/order-fields.tsx`; Test `apps/web/src/components/decks/deck-editor.test.tsx`

**Interfaces:** `DeckForm` prop `knownTags` becomes `propertyKeys: string[]` (from `propertyKeys(cards)`). `GroupingsField({ value, onChange, propertyKeys, error })`, `SortFieldSelect` within order-fields.tsx.

- [ ] **Step 1: Failing tests:** "a new design starts ungrouped, Title ascending, and saves that untouched"; "adds card type and a property grouping in order and saves them"; "moves and removes a grouping"; "Add grouping stops at three"; "sorts by a property"; a refusal on groupBy shows on the field.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).

### Task 5: Remembered view and the controls

**Files:** Modify `apps/web/src/lib/preference-keys.ts` (+ its test); Create `apps/web/src/components/decks/use-deck-view.ts`, `apps/web/src/components/decks/card-list-controls.tsx`; Test `apps/web/src/components/decks/card-list-controls.test.tsx`

**Interfaces:**
- `deckViewPreferenceKey(owner: DeckOwner, idDeck: number)` → `deck.view.design.<id>` / `deck.view.story.<id>`.
- `useDeckView(owner, idDeck): { ungrouped: boolean; hidden: HiddenValues; setUngrouped(on: boolean): void; setHidden(field: string, tokens: string[]): void; showAll(): void }` over useUserPreferences; malformed stored values read as the default.
- `CardListControls({ order, cards, view })`: Filter (a popover, one named group of checkboxes per grouping, "<label> (<count>)", Show all; the button's name says how many are hidden) and Ungroup/Group; renders nothing without groupings.

- [ ] **Step 1: Failing tests:** controls absent without groupings; unticking a value calls the preference set with that deck's key and hides it; Ungroup toggles and is stored; one deck's choice does not reach another deck; a stored token no card has is ignored.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).

### Task 6: Deck editor card table

**Files:** Modify `apps/web/src/components/decks/deck-cards.tsx`; Test `apps/web/src/components/decks/deck-editor.test.tsx`, `apps/web/src/app/(app)/(nav)/stories/[id]/decks/page.test.tsx` (wrap in UserPreferencesProvider, mock preference actions)

- [ ] **Step 1: Failing tests:** headings as named row groups in order; Filter hides a value's cards and its heading; Ungroup shows one flat list and the move buttons follow it (sa_moveCard called with grouped false); up/down stop at a group's edge when grouped.
- [ ] **Step 2–4:** Run (FAIL), implement (each group a `Table.Body` named by its heading row; controls after the search box, upper right), run (PASS).

### Task 7: Pick dialog

**Files:** Modify `apps/web/src/components/hands/actions.ts` (entries gain `searchText`), `apps/web/src/db/decks.ts` (`readCardSearchTexts(owner, idDeck): Map<number, string>`), `apps/web/src/components/hands/pick-dialog.tsx`; Test `apps/web/src/components/hands/pick-dialog.test.tsx`, `apps/web/src/components/hands/actions.test.ts`

- [ ] **Step 1: Failing tests:** pick list entries carry search text with property values; search narrows the list ignoring case; headings shown and Filter/Ungroup work; a card ticked then hidden by search is still dealt; the footer counts chosen cards.
- [ ] **Step 2–4:** Run (FAIL), implement, run (PASS).

### Task 8: Hands show group headings

**Files:** Modify `apps/web/src/components/hands/layouts/layout-props.tsx`; Test `apps/web/src/components/hands/hand-view.test.tsx`

- [ ] **Step 1: Failing test:** a Grid hand whose deck groups by a property shows each group as a named group in order; a deck with no groupings shows none.
- [ ] **Step 2–4:** Run (FAIL), implement in GroupedCards (one rule for every list), run (PASS).
- [ ] **Step 5:** Full verification: `just migrate`, `just status`, `npx tsc --noEmit -p apps/web`, `npx eslint` in apps/web, `just test`.
