# Hand Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decks carry hand templates: a design's are copied into each story copy of it, where the storyteller keeps, changes, deletes and adds their own, and takes the design's later changes item by item through Update. An element gets a hand by picking one of its story's templates; the hand follows the template and is dealt its starting cards when made.

**Architecture:** One `hand_templates` table with two owners (a design or a story deck) and the copy bookkeeping `s_card_types` has (`added_in_version`, `id_hand_template_source`, `source_snapshot`), so `instantiate_deck_stock`, the version triggers, the snapshot functions and Update treat a template as they treat a card type. `hands.id_hand_template` links a hand to the story deck template it follows; hands keep their own settings columns, rewritten whenever the template changes through the same per-hand clean-up a hand's settings save does, so no reader of `hands` changes.

**Tech Stack:** Postgres + dbmate (`db/`), Drizzle (`apps/web/src/db/schema.ts`), Next.js server actions, Chakra UI v3, react-hook-form + zod, node:test + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-02-hand-templates-design.md`

## Global Constraints

- No commits: CLAUDE.md says commit only when the user's message asks. Each task ends with its tests green and the work left in the tree.
- Read `apps/web/docs/standards.md` and `db/README.md` before starting; copy the file each names.
- Format every touched file with `npx prettier --print-width 100 --write <files>` (no config in the repo).
- Every exported action is `sa_…`, starts with `const user = await requireAccount()`, checks ids with `idSchema`, answers a discriminated union; a refusal with no field is a constant in `lib/messages.ts`.
- Migrations are forward only and idempotent with an empty `-- migrate:down`. A new table is `db/custom/create_<table>_table.sql` wrapped by `just make_custom`; a one-time change is `just new <name>`; a function is `db/functions/<name>.sql` wrapped by `just make_function` (editing an existing function means editing its file and wrapping it again). Never `DROP … CASCADE`.
- Tests first. Database tests run under `describeWithDb` with `@example.test` users only. Never assert tooltip text or other static copy; locate by role and name.
- Run one test file: `cd apps/web && node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test '<path with [ written as [[]>'`. The whole suite: `just test`.
- Layouts are `OFFERED_LAYOUTS` / `HAND_LAYOUTS` (`lib/hand-schemas.ts`); slots go through `slotsSchema` (at most 12, distinct); a template name is 1–100 characters, as a hand's is; `starting_draw` is 0–20.
- A template is deck content, as a card type is: saving, adding or deleting one raises its deck's version, and Update offers a design's template changes to its copies.
- Every write that rewrites following hands runs under its deck's edit lock (`lockDeckForEdit`), then takes each hand's locks (`lockHandCards`) in `id_hand` order.

## Review Focus

1. Deleting a story deck that is the home deck of a template-made hand must succeed: the hand keeps its cards and loses both its home deck and its template (Task 1 test).
2. A template's layout or slots change while following hands have cards equipped or selected, by a save or by Update: each hand unequips and clears exactly as its own settings save would, and no card leaves its hand (Task 4 and Task 6 tests).
3. A starting draw larger than what a Standard deck has left makes the hand with what there was and reports the shortfall; an empty deck makes an empty hand, never a refusal (Task 7 test).
4. Adding the same template to one element twice (double press, two tabs) answers a refusal, not a server error (Task 7 test).
5. The storyteller's own template is named "Spells" and the design adds or renames one to "Spells": Apply of that item is refused with a message naming it and nothing is written, as a card type title clash is (Task 6 test).

---

### Task 1: The tables and the rules

**Files:**
- Create: `db/custom/create_hand_templates_table.sql` (then `just make_custom create_hand_templates_table.sql`)
- Create: `db/functions/tr_hands_template_rules.sql` (then `just make_function tr_hands_template_rules.sql`)
- Create: one-time migration from `just new add_hands_id_hand_template` (after the two above)
- Modify: `apps/web/src/db/schema.ts` (new `handTemplates` table, `hands.idHandTemplate`, relations at the foot)
- Test: `apps/web/src/db/hand-templates-schema.test.ts` (copy the setup of `db/deck-triggers.test.ts`)

**Interfaces:**
- Produces: table `hand_templates`; column `hands.id_hand_template`; Drizzle `schema.handTemplates` with keys `idHandTemplate, idDeckStock, idDeck, name, idHandType, slots, startingDraw, addedInVersion, idHandTemplateSource, sourceSnapshot`, and `schema.hands.idHandTemplate`.

- [ ] **Step 1: Write the failing tests** in `hand-templates-schema.test.ts`, each making its own story, design, story deck and element fixtures and removing them in `after`:
  - `a template belongs to exactly one deck`: both `id_deck_stock` and `id_deck`, or neither, fails on `hand_templates_one_owner`.
  - `starting_draw is 0 to 20`: 21 and -1 fail on `hand_templates_starting_draw`.
  - `a name is once per deck`: a second "Spells" on one design fails (23505); the same name on another deck succeeds.
  - `a hand follows a template of its home deck`: a hand with `id_deck` = deck A and a template of A inserts; one with a template of deck B, or of a design, raises `That hand template is not one of the hand's deck's.`
  - `a template-made hand belongs to an element`: `id_hand_template` with `id_scene_element` fails on `hands_template_on_element`.
  - `one hand per template per element`: a second (element, template) hand fails (23505).
  - `deleting the home deck lets the hand go` (Review Focus 1): delete the story deck; the hand still exists with its `cards` rows, `id_deck` null and `id_hand_template` null.
  - `deleting a template lets its hands go`: the hand stays, `id_hand_template` null.

- [ ] **Step 2: Run** the file. Expected: FAIL (relation `hand_templates` does not exist).

- [ ] **Step 3: Write `create_hand_templates_table.sql`**, modelled on `create_decks_table.sql`, with exactly these columns and constraints, then `CALL _p_set_and_update_table_features('hand_templates', p_timestamps := TRUE, p_user_ids := TRUE);`:

```sql
id_hand_template        integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
id_deck_stock           integer REFERENCES deck_stocks (id_deck_stock) ON DELETE CASCADE,
id_deck                 integer REFERENCES decks (id_deck) ON DELETE CASCADE,
name                    text    NOT NULL,
id_hand_type            integer NOT NULL DEFAULT -1 REFERENCES s_hand_types (id_hand_type),
slots                   text[]  NOT NULL DEFAULT '{}',
starting_draw           integer NOT NULL DEFAULT 0,
added_in_version        integer NOT NULL DEFAULT 1,
id_hand_template_source integer,
source_snapshot         jsonb,
CONSTRAINT hand_templates_one_owner CHECK (num_nonnulls(id_deck_stock, id_deck) = 1),
CONSTRAINT hand_templates_starting_draw CHECK (starting_draw BETWEEN 0 AND 20),
CONSTRAINT hand_templates_id_deck_stock_name_key UNIQUE (id_deck_stock, name),
CONSTRAINT hand_templates_id_deck_name_key UNIQUE (id_deck, name)
```

  The header comment says what `reshape_s_card_types_owners.sql` says of its three bookkeeping columns: `id_hand_template_source` is not a foreign key, as `id_card_type_source` is not.

- [ ] **Step 4: Write `tr_hands_template_rules.sql`**, a `BEFORE INSERT OR UPDATE` function on `hands`. When `NEW.id_deck IS NULL`, set `NEW.id_hand_template := NULL` and return; this lets a deck deletion's `SET NULL` through whichever foreign key fires first (Review Focus 1). Otherwise, when `NEW.id_hand_template IS NOT NULL`, raise `That hand template is not one of the hand's deck's.` unless the template's `id_deck = NEW.id_deck`.

- [ ] **Step 5: Write the one-time migration**: add `hands.id_hand_template integer REFERENCES hand_templates (id_hand_template) ON DELETE SET NULL` with an index; `CONSTRAINT hands_template_on_element CHECK (id_hand_template IS NULL OR id_element IS NOT NULL)`; `CREATE UNIQUE INDEX IF NOT EXISTS hands_one_per_template ON hands (id_element, id_hand_template) WHERE id_hand_template IS NOT NULL`; and attach `tr_biu_hands_template_rules` (`BEFORE INSERT OR UPDATE OF id_deck, id_hand_template ON hands FOR EACH ROW`), each guarded so a re-run does nothing. Run `just migrate`.

- [ ] **Step 6: Describe both in `schema.ts`**: `handTemplates` as a `pgTable` after `hands`, `idHandTemplate: integer("id_hand_template")` on `hands`, and `relations()` blocks at the foot (`handTemplates` one `deckStocks`, one `decks`; `hands` one `handTemplates`).

- [ ] **Step 7: Run** the file. Expected: PASS. Then `cd apps/web && npx tsc --noEmit -p . | grep -v '^.next/'` prints nothing.

---

### Task 2: Copies and versions

**Files:**
- Modify: `db/functions/deck_snapshots.sql` (add `hand_template_snapshot`; header lists it), then `just make_function deck_snapshots.sql`
- Modify: `db/functions/instantiate_deck_stock.sql` (copy the templates; header lists them), then `just make_function instantiate_deck_stock.sql`
- Modify: `db/custom/attach_deck_version_triggers.sql` (attach to `hand_templates`), then wrap it again with `just make_custom`
- Modify: `db/functions/tr_deck_version.sql` (comment only: `hand_templates` is among the contents)
- Test: `apps/web/src/db/deck-copies.test.ts`, `apps/web/src/db/deck-triggers.test.ts`

**Interfaces:**
- Consumes: `hand_templates` (Task 1).
- Produces: SQL `hand_template_snapshot(hand_templates) RETURNS jsonb` with keys `name, id_hand_type, slots, starting_draw` in that order; a copy's templates carry `id_hand_template_source` and `source_snapshot`; a design's new template carries the design's version as `added_in_version`.

- [ ] **Step 1: Write the failing tests**:
  - `deck-copies.test.ts`, `a copy gets copies of the design's templates`: a design with "Spells" (Select, startingDraw 3) and "Gear" (Equipment, `["Head"]`); after `instantiate_deck_stock` the copy has two templates with the same name, `id_hand_type`, slots and `starting_draw`, each `id_hand_template_source` its design template's id and `source_snapshot` equal to `hand_template_snapshot` of it; the copy is at version 1.
  - `deck-triggers.test.ts`, `a template is deck content`: inserting a template into a design raises its version once and records that version as `added_in_version`; updating a story deck's template raises the deck's version; deleting one raises it; a second template change in the same transaction raises it no further.
- [ ] **Step 2: Run** both files. Expected: the new tests FAIL.
- [ ] **Step 3: Write `hand_template_snapshot`**, add the templates' `INSERT … SELECT` to `instantiate_deck_stock` after the card types (`ORDER BY id_hand_template`), and attach `tr_bi_hand_templates_version` (`BEFORE INSERT`) and `tr_aud_hand_templates_version` (`AFTER UPDATE OR DELETE`) to `hand_templates` with `tr_deck_version_contents`, which already reads `id_deck_stock`, `id_deck` and `added_in_version` by name. Run `just migrate`.
- [ ] **Step 4: Run** both files. Expected: PASS.

---

### Task 3: One way to write a hand's settings

**Files:**
- Create: `apps/web/src/db/hand-writes.ts`
- Modify: `apps/web/src/components/hands/actions.ts` (`lockHandForWrite`, `lockHandCards`, `defaultSlots`, `DealRefused` and `HAND_CHANGED` move out; `sa_saveHand` calls `applyHandSettings`)
- Modify: `apps/web/src/db/hands.ts` (`Hand` gains `template`; `readHands`/`readHand` join `hand_templates`)
- Modify: `apps/web/src/lib/messages.ts` (`HAND_FOLLOWS_TEMPLATE`)
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Produces, in `db/hand-writes.ts`:
  - `lockHandForWrite`, `lockHandCards`, `type LockedHand`, `DealRefused`, `HAND_CHANGED`, moved unchanged with their comments (they hold the lock order: story FOR SHARE, decks FOR SHARE in id order, hand FOR UPDATE).
  - `defaultSlots(tx: Tx): Promise<string[]>`, moved unchanged.
  - `applyHandSettings(tx: Tx, idUser: string, locked: LockedHand, settings: { name: string; layout: HandLayout; slots: string[]; idDeck?: number | null }): Promise<void>`: the existing-hand branch of `sa_saveHand` (unequip cards whose slot is gone, clear selections on a layout change, the Stack state rule, the `hands` update; `idDeck` written only when given).
  - `followTemplates(tx: Tx, idUser: string, idStory: number, idHandTemplates: number[]): Promise<void>`: reads the hands following any of those templates in `id_hand` order and, for each, `lockHandCards` then `applyHandSettings` with its template's name, layout and slots (`defaultSlots` for an Equipment template with none). The caller holds the deck's edit lock.
- Produces, in `db/hands.ts`: `Hand.template: { idHandTemplate: number; name: string } | null`.
- Produces, in `lib/messages.ts`: `HAND_FOLLOWS_TEMPLATE = "This hand follows its template. Change the template instead."`

- [ ] **Step 1: Write the failing tests**:
  - `sa_saveHand refuses a hand that follows a template`: insert a template and a hand with `id_hand_template` directly through `db`, call `sa_saveHand` with a new name, expect `{ ok: false, errors: { root: HAND_FOLLOWS_TEMPLATE } }` and the name unchanged.
  - `sa_listHands answers a template-made hand's template`: `template: { idHandTemplate, name: "Spells" }` on it and `template: null` on an ordinary hand.
  - `followTemplates rewrites the following hands as their own save would`: a hand following an Equipment template `["Head", "Hand"]` with a card in "Hand" and one selected; update the template's row to Equipment `["Head"]`, run `followTemplates` in a transaction; the hand has slots `["Head"]`, the "Hand" card's `slot` is null, both cards are still in the hand. Update it to Select and run again: `is_selected` is false on all its cards.
- [ ] **Step 2: Run** `components/hands/actions.test.ts`. Expected: the new tests FAIL, the rest PASS.
- [ ] **Step 3: Move the helpers, extract `applyHandSettings`, write `followTemplates`**; `sa_saveHand` refuses with `HAND_FOLLOWS_TEMPLATE` when the locked hand's `idHandTemplate` is not null; `readHands` adds `template` with a left join.
- [ ] **Step 4: Run** the file, then `db/hands.test.ts`. Expected: PASS, with no existing test edited.

---

### Task 4: Keeping templates

**Files:**
- Create: `apps/web/src/lib/hand-template-schemas.ts`
- Create: `apps/web/src/db/hand-templates.ts`
- Create: `apps/web/src/components/decks/hand-template-actions.ts` (modelled on `card-type-actions.ts`)
- Test: `apps/web/src/components/decks/hand-template-actions.test.ts` (copy `card-type-actions.test.ts`'s setup)

**Interfaces:**
- Consumes: `followTemplates`, `defaultSlots` (Task 3); `editableDeck`, `canEditDecksOf` (`db/story-access.ts`); `lockDeckForEdit` (`db/decks.ts`).
- Produces:
  - `handTemplateFieldsSchema = z.object({ name: z.string().trim().min(1, "Name the hand.").max(100), layout: z.enum(OFFERED_LAYOUTS), slots: slotsSchema, startingDraw: z.int().min(0).max(20) })`, `type HandTemplateFields`.
  - `type HandTemplate = { idHandTemplate: number; name: string; layout: HandLayout; slots: string[]; startingDraw: number; handCount: number }` (`handCount`: hands following it; always 0 on a design).
  - `readHandTemplates(owner: DeckOwner, idDeck: number): Promise<HandTemplate[]>`: the deck's own, by name.
  - `sa_listHandTemplates(owner: DeckOwner, idDeck: number): Promise<HandTemplate[]>` (`[]` for anyone who may not edit the deck).
  - `sa_saveHandTemplate(owner: DeckOwner, input: { idDeck: number; idHandTemplate?: number } & HandTemplateFields): Promise<{ ok: true; template: HandTemplate } | { ok: false; errors: FormErrors }>`.
  - `sa_deleteHandTemplate(owner: DeckOwner, idHandTemplate: number): Promise<{ ok: true } | { ok: false; error: string }>`.

- [ ] **Step 1: Write the failing tests**:
  - `a design's templates are kept by administrators`: an administrator saves "Spells" (Select, startingDraw 3) on a design; `sa_listHandTemplates({ design: true }, id)` answers it; a storyteller gets `[]` for the design and is refused saving to it.
  - `a story deck's templates, copied or its own, are the storyteller's`: on a copy of that design the storyteller renames the copied "Spells" to "Cleric spells" and adds "Loot"; the list is `["Cleric spells", "Loot"]`; the design's "Spells" is unchanged.
  - `a template of another deck is refused`: `sa_saveHandTemplate({ idStory }, { idDeck: copy, idHandTemplate: <the design's template, or another story's>, … })` and `sa_deleteHandTemplate({ idStory }, <same>)` are refused and the rows are unchanged.
  - `a name is once per deck`: a second "Loot" on the copy answers `errors.name`.
  - `saving a template rewrites every hand that follows it` (Review Focus 2): two hands on two elements follow an Equipment template `["Head", "Hand"]`, each with a card in "Hand" and one selected; save the template as Equipment `["Head"]` named "Kit": both hands are named "Kit" with slots `["Head"]`, the "Hand" cards' `slot` is null, every card is still in its hand.
  - `deleting a template leaves its hands as ordinary hands`: after `sa_deleteHandTemplate`, the hands remain with their cards and `id_hand_template` null.
- [ ] **Step 2: Run** the file. Expected: FAIL (module not found).
- [ ] **Step 3: Write the schema, `readHandTemplates` and the three actions.** The save gates on `editableDeck(user, owner, idDeck)` and, for an existing template, that its owner column is that deck. In one transaction: `lockDeckForEdit`, write the template (an Equipment template saved with no slots gets `defaultSlots`), then `followTemplates(tx, user.id, idStory, [id])` for a story deck. A 23505 on the name key answers `errors.name = "This deck already has a hand of that name."`.
- [ ] **Step 4: Run** the file. Expected: PASS.

---

### Task 5: Templates in the deck form

**Files:**
- Create: `apps/web/src/components/hands/slots-field.tsx` (`SlotsField` moved out of `hand-settings-dialog.tsx` and exported, unchanged)
- Create: `apps/web/src/components/decks/hand-templates-section.tsx` (modelled on `card-types-section.tsx`)
- Modify: `apps/web/src/components/hands/hand-settings-dialog.tsx` (imports `SlotsField`)
- Modify: `apps/web/src/components/decks/deck-form.tsx` (the section under `CardTypesSection`, in both variants; before the first save, a line that templates come once the deck is saved, as card types do)
- Test: `apps/web/src/components/decks/hand-templates-section.test.tsx`

**Interfaces:**
- Consumes: the Task 4 actions and `HandTemplate`.
- Produces: `HandTemplatesSection({ owner, idDeck }: { owner: DeckOwner; idDeck: number })`.

- [ ] **Step 1: Write the failing tests** (mock `./hand-template-actions` before the dynamic import):
  - `lists the deck's templates, each with Edit and Delete`: rows for "Loot" and "Spells", with "Edit Loot", "Delete Loot", "Edit Spells", "Delete Spells".
  - `adds a template with its layout, slots and starting draw`: New hand template, Name "Gear", pick Equipment, add slot "Head", Starting cards 2, Save: `sa_saveHandTemplate` called with `{ idDeck, name: "Gear", layout: "character", slots: ["Head"], startingDraw: 2 }`; the row appears.
  - `slots are offered only for Equipment`: no "Add slot" control while the layout is Select.
  - `a refusal stays on its field`: the action answers `errors.name`; the field is invalid and the form stays open.
  - `deleting asks first`: Delete Loot opens the popover; confirming calls `sa_deleteHandTemplate(owner, id)` and the row goes. Assert on the action and the row, not the popover's words.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Build the section**: a list row per template (name, layout label from `LAYOUT_LABELS`, "draws N" when N > 0, how many hands follow it), a row form in place for Edit and under the list for New (react-hook-form + `handTemplateFieldsSchema`, `applyActionErrors`), `DeleteButton` whose consequences say how many hands follow it and that they keep their cards and stop following. Mount it in `DeckForm`.
- [ ] **Step 4: Run** this file, `deck-editor.test.tsx`, `hand-settings-dialog.test.tsx` and `admin/decks/design-editor.test.tsx`. Expected: PASS (mock `@/components/decks/hand-template-actions` where those files mock the deck actions).

---

### Task 6: Update takes template changes

**Files:**
- Modify: `apps/web/src/lib/deck-update.ts`
- Modify: `apps/web/src/components/decks/update-actions.ts` (`readCopy`, `readDesign`, `writeChanges`, `recordReview`, the clash check)
- Modify: `apps/web/src/components/decks/update-deck-dialog.tsx` (a "Hand templates" list after "Card types"; Take everything's warning)
- Modify: `apps/web/src/lib/messages.ts` (the clash message)
- Test: `apps/web/src/lib/deck-update.test.ts`, `apps/web/src/components/decks/update-actions.test.ts`, `apps/web/src/components/decks/update-deck-dialog.test.tsx`

**Interfaces:**
- Consumes: `hand_template_snapshot` (Task 2); `followTemplates` (Task 3).
- Produces, in `lib/deck-update.ts`:
  - `UpdateGroup` gains `"handTemplate"`; its items' keys are `hand:<the design's template id>`.
  - `UpdateItem` gains `following: number`: hands that follow the copy's template, for a removed template; 0 for everything else.
  - `type CopyHandTemplate = CopyCardType & { following: number }`; `CopyState.handTemplates: CopyHandTemplate[]`; `DesignState.handTemplates: DesignPart[]`.
  - `DeckChanges` gains `insertTemplates`, `overwriteTemplates`, `deleteTemplates` (ids as for card types).
  - `ReplaceLosses` gains `handsLetGo`: hands following the templates Take everything deletes.
  - `clashingTemplateName(copy: CopyState, design: DesignState, changes: DeckChanges): string | null`, as `clashingTypeTitle`.
- Produces, in `lib/messages.ts`: `templateNameClash(name: string): string`, worded as the card type title clash's message is.

- [ ] **Step 1: Write the failing tests**:
  - `deck-update.test.ts`: `a template new, changed or removed in the design is offered`, ticked unless the storyteller changed it, with the changed fields listed; `a template the storyteller deleted is not offered back`; `the story's own templates are never offered`; `a removed template's item counts the hands that follow it`; `changesTaking writes only the ticked templates`; `changesReplacing deletes the story's own templates and counts their hands in handsLetGo`; `clashingTemplateName finds a name two templates would share`, and none when the same changes free it.
  - `update-actions.test.ts`: `Apply takes a template change into the copy and its hands follow` (Review Focus 2): the design changes "Gear" from Equipment `["Head", "Hand"]` to `["Head"]`; a hand follows the copy's "Gear" with a card in "Hand"; after Apply of `hand:<id>` the copy's "Gear" is `["Head"]`, its `source_snapshot` is the design's now, the hand's slots are `["Head"]` and its "Hand" card's `slot` is null. `Apply of a removal lets the hands go`. `Apply refuses a template name clash` (Review Focus 5): the copy has its own "Spells" and the design adds "Spells"; Apply answers the clash and the copy is unchanged. `a removed template the storyteller keeps becomes the story's own` (source and snapshot null after the review).
  - `update-deck-dialog.test.tsx`: `lists template items under Hand templates` (a group named "Hand templates" holding a checkbox per item).
- [ ] **Step 2: Run** the three files. Expected: the new tests FAIL.
- [ ] **Step 3: Extend `deck-update.ts`** with `handTemplateOffers` modelled on `cardTypeOffers` (fields in `hand_template_snapshot`'s order; `id_hand_type` given as the layout's label, as a card's type is given as its title), and the template lists in `changesTaking`, `changesReplacing`, `deckReplaceLosses` and `noChanges`.
- [ ] **Step 4: Extend `update-actions.ts`**: `readCopy` and `readDesign` read the templates as they read card types (`following` counted as `dealt` is); `writeChanges` deletes, overwrites and inserts templates as it does card types, then calls `followTemplates` for the overwritten ones; `recordReview` refreshes and clears templates' source and snapshot as it does card types'; `clashingTemplateName` is checked beside `clashingTypeTitle`.
- [ ] **Step 5: Add the "Hand templates" list** to the dialog (item label `Take <name>`, or `Remove <name>` for a removal, saying how many hands follow it), and `handsLetGo` to Take everything's warning when it is not 0.
- [ ] **Step 6: Run** the three files. Expected: PASS.

---

### Task 7: Giving an element a hand from a template

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts`
- Modify: `apps/web/src/db/hand-templates.ts` (`storyTemplates`)
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: `hand_templates` (Task 1), `defaultSlots` (Task 3); the private `deal`, `lockForDeal`, `chooseDraw`, `deckCardsLeft` already in `hands/actions.ts`.
- Produces:
  - `storyTemplates(executor: Tx | typeof db, idStory: number): Promise<{ idDeck: number; deckName: string; templates: { idHandTemplate: number; name: string; layout: HandLayout; startingDraw: number }[] }[]>`: every deck of the story, by name, with its templates by name.
  - `type TemplateChoice` = that element type, exported from `hands/actions.ts`.
  - `sa_listHandTemplateChoices(owner: HandOwner): Promise<TemplateChoice[] | null>`: null for a scene element owner or a caller who is not the storyteller; a template the element already has a hand of is left out, and a deck left with none is left out.
  - `sa_addHandFromTemplate(owner: { idElement: number }, idHandTemplate: number): Promise<{ ok: true; hand: Hand; drawn: number; short: number } | { ok: false; error: string }>`.

- [ ] **Step 1: Write the failing tests**:
  - `offers each deck's templates the element does not have`: a story with a copy of design D (copied template "Spells") and its own deck "Loot" (template "Coins"): choices are `[{ deckName: "Basic D&D Spells", templates: ["Spells"] }, { deckName: "Loot", templates: ["Coins"] }]`; after adding "Spells", only Loot is offered.
  - `makes the hand from the template and deals its starting cards`: Spells (Select, startingDraw 3) on a deck with 10 cards: the hand is named "Spells", layout "select", `idDeck` the template's deck, `template.name` "Spells", 3 cards; `drawn` 3, `short` 0.
  - `a deck that runs short deals what it has` (Review Focus 3): startingDraw 5 on a Standard deck with 2 cards left: 2 cards, `short` 3; on an empty deck: an empty hand, `ok: true`.
  - `the same template twice is refused` (Review Focus 4): the second call answers `ok: false` with an error (a 23505 is caught), and there is still one hand.
  - `refuses a design's template, another story's template, an element of another story, and a scene element owner`.
- [ ] **Step 2: Run** the file. Expected: the new tests FAIL.
- [ ] **Step 3: Write `storyTemplates` and the two actions.** `sa_addHandFromTemplate` gates on `handOwnerAccess` (as `sa_saveHand` does) and reads the template's deck, which must be a deck of the element's story. Inside `deal(() => db.transaction(…))` it takes `lockForDeal(tx, idStory, idDeck)` first, then inserts the hand with the template's name, `HAND_LAYOUTS[layout]`, slots (`defaultSlots` for an Equipment template with none), `id_deck`, `id_hand_template` and the next `sort_order`, then draws `startingDraw` with `chooseDraw(deckCardsLeft(…), n, Math.random)` and inserts the cards as `sa_drawCards` does. Taking the deal's locks before the insert keeps the order every deal uses.
- [ ] **Step 4: Run** the file. Expected: PASS.

---

### Task 8: The element's picker, the locked settings, and the glossary

**Files:**
- Create: `apps/web/src/components/hands/add-hand-from-template-dialog.tsx`
- Modify: `apps/web/src/components/hands/hands-section.tsx` (a "From template" button beside New hand, element owners only, while `canAdd`)
- Modify: `apps/web/src/components/hands/hand-settings-dialog.tsx` (a template-made hand)
- Modify: `GLOSSARY.md` ("Hand template" in Decks and hands; "Hand" says a hand may follow one; "Update" lists templates among what it offers)
- Test: `apps/web/src/components/hands/add-hand-from-template-dialog.test.tsx`, `hands-section.test.tsx`, `hand-settings-dialog.test.tsx`

**Interfaces:**
- Consumes: `sa_listHandTemplateChoices`, `sa_addHandFromTemplate`, `TemplateChoice` (Task 7); `Hand.template` (Task 3).
- Produces: `AddHandFromTemplateDialog({ owner, onAdded, onClose }: { owner: { idElement: number }; onAdded: (hand: Hand) => void; onClose: () => void })`.

- [ ] **Step 1: Write the failing tests**:
  - Dialog: `lists the templates by deck and adds the one chosen`: groups named by deck (`role="group"`, as `AddDeckDialog`'s), a button per template; pressing "Spells" calls `sa_addHandFromTemplate({ idElement: 7 }, idHandTemplate)`, then `onAdded` with the hand, and the dialog closes. `with nothing to offer, it says so and offers no button`. `a refusal stays in the dialog` (a `role="alert"`).
  - HandsSection: `an element is offered From template; a scene element is not`; `a hand made from a template joins the list`.
  - HandSettingsDialog: `a template-made hand's name, layout, deck and slots cannot be changed`: those controls are disabled and there is no Save.
- [ ] **Step 2: Run** the three files. Expected: the new tests FAIL.
- [ ] **Step 3: Build the dialog** (copy `AddDeckDialog`'s shell: one press makes the hand), **the button**, and the dialog's locked state (a line naming the template it follows, read from `hand.template.name`). When the answer has `short > 0`, the success toast says how many could not be dealt.
- [ ] **Step 4: Update `GLOSSARY.md`**: a "Hand template" entry (the two owners, a copy's copies, Update, following, starting draw, letting go), and the "Hand" and "Update" entries.
- [ ] **Step 5: Run** `just test`, `cd apps/web && npx eslint src && npx tsc --noEmit -p . | grep -v '^.next/'`. Expected: all pass, no lint errors, no type errors.
