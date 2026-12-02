# Decks, slice 3 — active cards and slots — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task goes to one implementer who sees that task alone, so every task names its files, what it consumes and produces, and its exact commands; read Global Constraints with it.

**Goal:** Offer the four remaining hand layouts — Select, Track, Current effects and Equipment (the spec's `select`, `track`, `current`, `character`) — with the actions behind them: make a card active, step a track, put a card in a slot; and teach saving a hand its slots and what a layout change does to its cards.

**Architecture:** The database already keeps the rules this slice leans on. Checked on the local database on 2026-12-01, after the deck designs rework (the deployed body of `tr_cards_in_play` matches `db/functions/tr_cards_in_play.sql`):

- `tr_cards_in_play` (rewritten for story decks in `db/migrations/20261201012528_rewrite_deck_rules_for_story_decks.sql`, attached by `db/custom/attach_deck_triggers.sql` as `tr_biu_cards_in_play`, BEFORE INSERT OR UPDATE ON `cards`) refuses turning a card active unless its deck card is selectable (`deck_cards.is_selectable`; "This card cannot be selected."), refuses a slot that is not one of `hands.slots` ("That slot is not one of the hand's slots."), and clears `slot` and `is_selected` when a card leaves its hand (for the discard pile; for another hand unless the move names a slot).
- The unique index `cards_slot_per_hand` on `cards (id_hand, slot) WHERE slot IS NOT NULL` holds one card per slot per hand. The rework renamed `cards.id_card_stock` to `id_deck_card` in place (`20261201010158_point_cards_and_hands_at_story_decks.sql`), so the index survived.
- `s_hand_types` row -4 (`character`) carries `custom_properties {"slots": ["Head", "Body", "Main hand", "Off hand"]}` (`db/seeds/seed_s_hand_types.sql`).

Those checks run when a card row is written, so two states stay possible, and `apps/web/src/db/deck-triggers.test.ts` pins that they are tolerated ("a card can be tapped after its selection or slot stops being allowed"): a card still flagged active after its deck card stopped being selectable, and a card in a slot its hand no longer lists. This slice reads the first as not active (Task 1, Call 9) and never leaves the second behind when it saves a hand (Task 3). **It adds no migration.**

On that, the slice reads `cards.is_selected`, `cards.slot` and `hands.slots` into `Hand` / `HandCard` (`db/hands.ts`), adds three actions to `components/hands/actions.ts` on one hand-wide lock helper, teaches `sa_saveHand` the slots and the layout changes, and adds four layout components that `HandView` chooses by `hand.layout`.

**Tech Stack:** Postgres + Drizzle, Next.js server actions, zod, Chakra UI v3 + lucide-react, `node:test` + `expect` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` — Domain ("Selectable", "Layouts") and App (`sa_setCardSelected`, `sa_stepTrack`, `sa_setCardSlot`, `HandView`) — as revised by `docs/superpowers/specs/2026-11-30-deck-designs-and-story-copies-design.md` (every deck a story plays with is its own copy; "Effect on other plans": this slice is unchanged in substance and built on `deck_cards`). Vocabulary: `GLOSSARY.md` "Decks and hands", `docs/adr/0003-dealt-cards-are-rows-the-deck-is-worked-out.md`. Conventions this slice continues: slice 2's plan and ledger (`docs/superpowers/plans/2026-11-30-decks-slice-2-hands.md`, `.superpowers/sdd/2026-11-30-decks-slice-2-hands/progress.md`) and the rework's (`docs/superpowers/plans/2026-11-30-deck-designs-and-story-copies.md`, `.superpowers/sdd/2026-11-30-deck-designs-and-story-copies/progress.md`).

## Global Constraints

- Read `CLAUDE.md`, `apps/web/docs/standards.md` and `GLOSSARY.md` ("Decks and hands") first.
- Work in `/Users/gandalf/Dev/irun/storyteller`, in the working tree as it stands. Commands run from `/Users/gandalf/Dev/irun/storyteller/apps/web` unless they say otherwise.
- **No commits.** The user reviews every change before anything is committed. Never run `git add`, `git commit`, `git push`, `git stash`, `git reset` or `git checkout`; each task ends by leaving its changes uncommitted for review. The tree also holds the user's own uncommitted work, which may grow while the plan runs — on 2026-12-01, files in `apps/web/src/app/(app)/(nav)/stories/[id]/` (`story-stat-block`, `story-details`, `story-panel`, `story-attachments`, `story-page-card`) and `docs/adr/0003-dealt-cards-are-rows-the-deck-is-worked-out.md`. Touch no file this plan does not name, and if a full-suite failure is in one of the user's files, report it rather than fix it. Show a test red by running it before the code exists; never stash code to fake a red run.
- **Names after the rework.** A story's deck is a `decks` row (`decks`, `idDeck`); its cards are `deck_cards` rows (`deckCards`, `idDeckCard`); a dealt card is a `cards` row (`cards`, `idCard`) pointing at `cards.id_deck_card`. `HandCard.id` is the deck card's id; `HandCard.idCard` is the dealt card's. Story-side code never says "stock": `deck_stocks` / `card_stocks` are designs and are never dealt from. Card types (`s_card_types`) belong to one deck. There are no system or catalog decks, and no `tr_stories_system_changed`.
- **Settled, not to reopen:** hand types (`s_hand_types`) get no tags; a new card skipped in Update stays dropped; there is no "reset to the design" button.
- **No migration in this slice.** If a task finds it needs one, stop and report. Any database object follows `db/README.md` and is named plain snake_case — helpers start with `_`, triggers `tr_`, procedures `_p_` — never with an `f_` prefix.
- Every action: `"use server"`, `sa_*`, **`const user = await requireAccount();` as its first statement** (`src/test/guest-gate.test.ts` enforces it), zod `safeParse`, refusals `{ ok: false, error }`, forms `{ ok: false, errors }`. Database refusals are read from the Drizzle error's cause (the existing `triggerMessage` helper, reached through `deal()`), never by matching wrapper text.
- Client components (files with `"use client"`) import nothing from `@/db/` (`src/test/architecture.test.ts` enforces it): take `Hand` and `HandCard` from `components/hands/actions.ts`'s re-exports and `HandDeck` from `@/lib/hands`.
- **Lock order.** Every write that touches cards takes the story FOR SHARE, then the decks involved FOR SHARE in id order, then deck cards / cards FOR UPDATE in id order, and only then reads and writes. A write to several cards of one hand, or to the hand row, goes through `lockHandCards` (Task 2): story FOR SHARE → the hand's decks FOR SHARE in id order → the hand row FOR UPDATE → the hand's cards FOR UPDATE in id order. A write to one card alone keeps slice 2's `cardAction` (story → the card's deck → the card). Never add another lock sequence.
- A scene copy's hand in a `COMPLETE` scene reads, and every change is refused with `SCENE_COMPLETE` (`@/lib/messages`). With `canEdit` false the UI shows no control that saves anything; looking stays possible without saving — opening a Stack, browsing a Select or a Track, opening Current effects' Show all (Call 10).
- UI: Chakra UI v3, lucide icons, `IconButtonWithTooltip` for icon buttons, errors inline, successes silent (the card visibly changes; the settings dialog keeps its existing save toast, since it closes). Every per-card control sits inside the card's `role="group" aria-label={card.title}` — the layouts put theirs there through `HandCardView`'s `extra` (Task 4) — and an icon-only one names the card in its label (`Turn off ${card.title}`), as the counter buttons do (Call 11).
- On-screen words: layouts "Select", "Track", "Current effects", "Equipment"; "Active card" (the Select's dropdown), "None", "Active" (badge on the active card), "No active card."; "Other cards"; track buttons "Previous card" / "Next card", "n of m" ("2 of 3"); "Turn on" / "Turn off" (current effects), "Show all" / "Hide all"; "Not equipped", "Empty" (a blank slot), "Equip in…", "Unequip"; settings field "Slots" (only for Equipment) with "Add a slot", "Add slot", "Move <slot> up", "Move <slot> down", "Remove <slot>" and the helper "Leave empty to start with the default slots."; "No selectable cards in this hand." where a layout has nothing to make active.
- Tests, from `apps/web`: `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test <files>`. Database test files (`describeWithDb`) need `apps/web/.env.local`'s `DATABASE_URL` and run one at a time: add `--test-concurrency=1` when passing more than one. A path containing `[id]` must be passed as a quoted glob (`'src/app/**/stories/*/x.test.tsx'`), because node reads brackets as a glob class. Full suite: `npm test`. Type check: `npx tsc --noEmit -p .`. Lint: `npx eslint <files>`.

## Calls made in this plan (check these)

1. Layout labels: Select, Track, **Current effects** (spec `current`), **Equipment** (spec `character`, "equipment slots").
2. Only a selectable card can be active (the database refuses the rest). Select and Track list the hand's non-selectable cards under "Other cards", where their usual buttons still work; Current effects lists them under Show all without a toggle.
3. Select and Track keep at most one active card: making one active turns the others off in the same transaction. Current effects toggles each independently.
4. Track steps through the hand's selectable cards in the order the hand shows them (home deck's group first, each group in its deck's card order); with none active, Next makes the first active and Previous the last; at either end the button is disabled — it does not wrap. The server works the step out from the hand read under its locks, with the same helpers the browser draws the track with.
5. Changing a hand's layout turns every card's selection off; leaving Equipment takes every card out of its slot. (So moving from Current effects to Select never leaves several cards active.)
6. An Equipment hand saved with no slots — new, switched to Equipment, or emptied by the storyteller — gets the hand type's default slots (Head, Body, Main hand, Off hand, read from `s_hand_types` -4, not hard-coded); the storyteller edits the list in the hand's settings. Removing a slot that holds a card moves the card to Not equipped; renaming is removing and adding, so it does the same. Slot names: trimmed, 1–40 characters, no two the same, at most 12. A hand switched away from Equipment keeps its slot names for when it comes back.
7. Putting a card in a slot that holds another moves the other to Not equipped (spec). The action also moves a card straight from one slot to another; the Equipment layout offers Unequip on an equipped card and Equip in… on a card that is Not equipped.
8. The Basic D&D Spells cards are not selectable (0 of 201 in the design and in the local story's copy), so a spells hand in Select, Track or Current effects shows them all under "Other cards". Since the rework a storyteller can tick Selectable on their own copy's cards in the card dialog (or an administrator on the design, which copies then take through Update); no data change is part of this slice.
9. A deck card switched to not selectable — by its storyteller, or by Update or Take everything — leaves its dealt copies' `cards.is_selected` as it was: the trigger checks only when a card is turned active, and slice 2's trigger test pins that tolerance. This slice reads such a card as not active (`HandCard.isSelected` is `cards.is_selected` and the deck card's `is_selectable`), so it shows under "Other cards", and the next selection in a Select or Track hand clears its flag (they turn every other card off). No migration. In the same way, the Equipment layout shows a card whose slot is no longer one of the hand's under Not equipped.
10. *(Folded from slice 2's final review, Important 3: a read-only closed Stack could not be opened — fixed on main with a local open state in `layouts/stack.tsx`.)* The same lesson applied to this slice's one-card-at-a-time layouts: with `canEdit` false, a Select's dropdown and a Track's Previous / Next change only the reader's view, never saved, starting at the active card, which carries an "Active" badge wherever it shows.
11. *(Folded from slice 2's Task 8 and final review, Minor 12: counter buttons without the card's name — fixed on main, they say "Lower <title>'s counter".)* The same lesson applied to this slice's per-card controls: Turn on / Turn off, Equip in… and Unequip sit inside the card's named group (through `HandCardView`'s `extra`), and the icon-only Turn off on a Current effects chip is labelled `Turn off <title>`.
12. *(Folded from slice 2's Task 2 deferred minor: `groupHandCards`' `Intl.Collator` uses the runtime's locale.)* Track's step is worked out on the server and drawn in the browser, so a deck-name or card-title order that differs between the server's locale and the reader's would make Next land on a card the browser does not show next. `groupHandCards` (`lib/hands.ts`) and `sortCards` (`lib/decks.ts`) get one collator in a fixed locale, `"en"`.

Every other deferred finding in the two ledgers is fixed on main, lies outside this slice's code, or cannot be reached by a user (for example the scene-lock race in card actions, triaged "can wait"); none of those are folded in.

## Review Focus

1. **Making a card active in a Select or Track hand while another is active** — expected: only the new one is active afterwards (Task 2 test).
2. **Making a non-selectable card active, by id** — expected: refused with the trigger's "This card cannot be selected.", nothing changes, the other cards' selections included (Task 2 test).
3. **Equipping a card into an occupied slot** — expected: the other card is Not equipped, never two in one slot, no unique-index error reaches the user (Task 2 test).
4. **Removing a slot that holds a card in the hand's settings** — expected: the save succeeds and that card is Not equipped (Task 3 test).
5. **A completed scene copy's Select / Track / Current / Equipment hand** — expected: every new action refused with `SCENE_COMPLETE`; the UI shows the active card and the slots with no control that saves, while a reader can still browse the Select and the Track and open Show all (Tasks 2, 4 and 5 tests).
6. **A deck card made not selectable while a dealt copy of it is active** — expected: the copy reads as not active and sits under "Other cards"; selecting another card in a Select or Track hand clears its flag (Task 1 and Task 2 tests).
7. **Track at either end, and with none active** — expected: Call 4, on the server and in the buttons' disabled state alike (Task 1, Task 2 and Task 4 tests).

---

## File Structure

| Path (under `apps/web/src/` unless rooted) | Responsibility |
| --- | --- |
| `db/hands.ts` (+ `db/hands.test.ts`) | Task 1: `HandCard.isSelected`, `HandCard.slot`, `Hand.slots`; `readHand`'s executor |
| `lib/hand-schemas.ts`, `lib/hands.ts`, `lib/decks.ts` (+ tests) | Task 1: all eight layouts offered, slot schemas, `trackOrder`, `trackStep`, `otherGroups`; the collators' fixed locale |
| `components/hands/hand-settings-dialog.tsx` | Task 1: `slots` in the form's default values; Task 5: the Slots field |
| `components/hands/{hand-view,hands-section,pick-dialog}.test.tsx` | Task 1: fixtures gain the new fields; Task 4: the `./actions` mocks gain the three new actions |
| `components/hands/actions.ts` (+ `actions.test.ts`) | Task 2: `lockHandCards`, `handCardAction`, `sa_setCardSelected`, `sa_stepTrack`, `sa_setCardSlot`; Task 3: `sa_saveHand` slots and layout changes |
| `components/hands/layouts/{select,track,current}.tsx`, `layouts/layout-props.tsx`, `hand-view.tsx`, `hand-card.tsx` (+ `active-layouts.test.tsx`) | Task 4 |
| `components/hands/layouts/character.tsx`, `hand-view.tsx` (+ `equipment-layout.test.tsx`, `hand-settings-dialog.test.tsx`); `/Users/gandalf/Dev/irun/storyteller/GLOSSARY.md` | Task 5 |

---

### Task 1: Hand data and pure helpers for active cards and slots

**Files:**
- Modify: `apps/web/src/db/hands.ts`, `apps/web/src/lib/hand-schemas.ts`, `apps/web/src/lib/hands.ts`, `apps/web/src/lib/decks.ts` (its collator only), `apps/web/src/components/hands/hand-settings-dialog.tsx` (its default values only)
- Test: `apps/web/src/db/hands.test.ts`, `apps/web/src/lib/hand-schemas.test.ts`, `apps/web/src/lib/hands.test.ts`
- Fixtures that gain the new fields: `apps/web/src/components/hands/hand-view.test.tsx`, `hands-section.test.tsx`, `pick-dialog.test.tsx` (`isSelected: false, slot: null` on a `HandCard`, `slots: []` on a `Hand`); `apps/web/src/components/hands/actions.test.ts` (its `fields()` helper gains `slots: []`)

**Interfaces:**
- Consumes (as on main): `db/hands.ts` — `HandCard = DeckCardData & { idCard; isTapped; counter }` (`id` is the deck card's id; `isSelectable` comes from `deck_cards`), `Hand`, `dealtCardColumns`, `DealtCardRow`, `toHandCard`, `assemble(rows, canEdit)`, `handRows()`, `readHand(idHand, canEdit)`, `readHands(owner, canEdit)`, `deckDiscard`; `Tx` from `@/db/decks`; `lib/hands.ts` — `groupHandCards(cards, decks, homeDeck)` → `{ deck: HandDeck; cards: T[] }[]`, `HandDeck`; `lib/decks.ts` — `sortCards`, its module-level `collator`; `lib/hand-schemas.ts` — `HAND_LAYOUTS` (unchanged: ids -1…-8 as seeded), `OFFERED_LAYOUTS`, `LAYOUT_LABELS`, `handFieldsSchema`.
- Produces:
  - `HandCard` gains `isSelected: boolean; slot: string | null`. `isSelected` is `cards.is_selected` **and** the deck card's `is_selectable` (Call 9), worked out in `toHandCard`; `slot` is `cards.slot` as stored. `dealtCardColumns` selects `cards.isSelected` and `cards.slot`, so `deckDiscard`'s cards carry them too (always false / null there: the trigger clears both in the discard pile).
  - `Hand` gains `slots: string[]` (`hands.slots`), filled in `assemble`.
  - `readHand(idHand: number, canEdit: boolean, executor: Tx | typeof db = db): Promise<Hand | null>` — `handRows` and `assemble` take the executor, so an action reads the hand under its own locks (Task 2's `sa_stepTrack`). `readHands` keeps its signature.
  - `lib/hand-schemas.ts`:
    - `OFFERED_LAYOUTS = ["grid", "block", "block-vertical", "stack", "select", "track", "current", "character"] as const`.
    - `LAYOUT_LABELS` adds `select: "Select"`, `track: "Track"`, `current: "Current effects"`, `character: "Equipment"` (Grid, Row, Column, Stack stay).
    - `ACTIVE_LAYOUTS = ["select", "track", "current"] as const`; `SINGLE_ACTIVE_LAYOUTS = ["select", "track"] as const`.
    - `slotNameSchema = z.string().trim().min(1, "Name the slot.").max(40, "A slot name is at most 40 characters.")`.
    - `slotsSchema = z.array(slotNameSchema).max(12, "A hand has at most 12 slots.")`, refined so no two names are the same after trimming: "Each slot needs its own name." The max and the refine sit on the array, so inside `handFieldsSchema` they key as `slots` in `formErrors`; one name's own message keys as `slots.<n>`.
    - `handFieldsSchema` gains `slots: slotsSchema` (required), so `HandFields` gains `slots: string[]`.
  - `lib/hands.ts`:
    - `trackOrder<T extends { isSelectable: boolean }>(groups: { cards: T[] }[]): T[]` — the selectable cards in the order the groups show them.
    - `trackStep(order: { idCard: number; isSelected: boolean }[], delta: -1 | 1): number | null` — the id to make active: one step in `delta`'s direction from the first active card in `order`; with none active, the first (delta 1) or the last (delta -1); `null` at either end or when `order` is empty.
    - `otherGroups<T extends { isSelectable: boolean }, D>(groups: { deck: D; cards: T[] }[]): { deck: D; cards: T[] }[]` — each group with only its non-selectable cards; groups left empty are dropped.
  - `groupHandCards` and `sortCards` compare with `new Intl.Collator("en", { sensitivity: "base" })` (Call 12), each with a comment saying why the locale is fixed.
  - `HandSettingsDialog`'s `defaultValues` gain `slots: hand?.slots ?? []` and its `FIELDS` gain `"slots"`, so the form still passes the schema until Task 5 draws the field.

- [ ] **Step 1: Write the failing tests.**
  - `src/db/hands.test.ts` (insert hands and cards straight into their tables, as the file does): a hand with `slots: ["Head", "Body"]` reads `slots` in that order; a selectable deck card dealt with `isSelected: true` reads `isSelected: true, slot: null`; a card dealt with `slot: "Head"` reads `slot: "Head", isSelected: false`; after `deck_cards.is_selectable` is set false on the first card's deck card, `readHand` reads it `isSelected: false` while its `cards` row still says true; `readHand(id, true, tx)` inside a transaction sees a slot set in that transaction before it commits (roll it back, as "counts inside the caller's transaction" does).
  - `src/lib/hand-schemas.test.ts`: the `ok` fixture gains `slots: []`; replace "refuses the select layout in this slice" with "accepts all eight layouts"; `LAYOUT_LABELS` names each offered layout; `slots` refuses `[" "]` ("Name the slot."), a 41-character name, 13 names ("A hand has at most 12 slots."), and `["Head", " Head "]` ("Each slot needs its own name."), and trims `[" Belt "]` to `["Belt"]`.
  - `src/lib/hands.test.ts`: `trackStep` — `[a, b, c]` none active: +1 → a, −1 → c; b active: +1 → c, −1 → a; c active: +1 → null; a active: −1 → null; empty → null. `trackOrder` keeps the groups' order and drops non-selectable cards. `otherGroups` keeps only non-selectable cards and drops a group left empty.
- [ ] **Step 2: Run** them and see them fail for the missing fields and exports:
  `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/hand-schemas.test.ts src/lib/hands.test.ts`
  and `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/db/hands.test.ts` — FAIL.
- [ ] **Step 3: Implement** the Produces list. Then give the fixtures listed under Files the new fields, and add `slots: []` to `fields()` in `src/components/hands/actions.test.ts`. The collator change has no red test first: the runtime's locale cannot be switched inside a test, so the comment carries the reason.
- [ ] **Step 4: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/lib/hand-schemas.test.ts src/lib/hands.test.ts src/lib/decks.test.ts src/components/hands/*.test.tsx`, then `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test --test-concurrency=1 src/db/hands.test.ts src/components/hands/actions.test.ts` — PASS; `npx tsc --noEmit -p .` and `npx eslint src/db/hands.ts src/lib/hand-schemas.ts src/lib/hands.ts src/lib/decks.ts src/components/hands` clean.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 2: Card actions — make active, step a track, put in a slot

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts`
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: Task 1 — `HandCard.isSelected`, `HandCard.slot`, `Hand.slots`, `readHand(idHand, canEdit, executor)`, `ACTIVE_LAYOUTS`, `SINGLE_ACTIVE_LAYOUTS`, `slotNameSchema`, `trackOrder`, `trackStep`, and `groupHandCards` (`@/lib/hands`). In `actions.ts` as on main: `lockHandForWrite(tx, idStory, idHand, alsoDecks)` (story FOR SHARE → the home deck, the decks of the hand's cards and `alsoDecks` FOR SHARE in id order → the hand row FOR UPDATE; throws `DealRefused(HAND_CHANGED)` when the home deck moved between the look and the lock), `cardAction`, `deal()`, `DealRefused`, `triggerMessage`, `changeableHand(userId, idHand)`, `HAND_LAYOUTS`, the constants `NOT_YOURS_HAND`, `NOT_YOURS_CARD`, `NOT_IN_A_HAND`, `HAND_CHANGED`, the type `CardResult = { ok: true; hand: Hand } | { ok: false; error: string }`; `ownedCard(userId, idCard)` from `@/db/story-access` (`{ idCard, idHand | null, idStory, canEdit }`).
- Produces:
  - `lockHandForWrite` also selects the hand's `slots` and answers the deck ids it locked (`decks: number[]`); its callers are otherwise unchanged.
  - `lockHandCards(tx: Tx, idStory: number, idHand: number, alsoDecks: (number | null)[] = [])` → `{ hand: { idHand; idDeck; handState; idHandType; slots }; cards: { idCard: number; idDeck: number; isSelected: boolean; slot: string | null }[] } | undefined` (undefined when the hand is gone): `lockHandForWrite`, then the hand's cards joined to their deck cards, `FOR UPDATE OF cards` in `id_card` order (`.for("update", { of: cards })`, as `sa_pickCards` does). `isSelected` here is the raw `cards.is_selected`. Throws `DealRefused(HAND_CHANGED)` when a card's deck is not among the locked decks — a card dealt into the hand between the look and the lock. Once the hand row is held FOR UPDATE no card can join the hand (inserting or moving a card into it waits on the row's key-share lock), so the locked set is the whole hand. A comment says so.
  - `sa_untapHand` takes its locks through `lockHandCards` instead of its own inline sequence (behaviour unchanged; its existing test stays green).
  - `handCardAction(user: DbUser, idCard: number, work: (tx: Tx, locked: { hand; cards; card }, userId: string) => Promise<void>): Promise<CardResult>` — as `cardAction`, for a write that touches other cards of the card's hand: `idSchema` → `ownedCard` (none → `NOT_YOURS_CARD`; `canEdit` false → `SCENE_COMPLETE`; no hand → `NOT_IN_A_HAND`), then in `deal(() => db.transaction(…))`: `lockHandCards(tx, owned.idStory, owned.idHand)`, the card must be among the locked cards (else `NOT_YOURS_CARD`: it left the hand meanwhile), `work`, and after commit `readHand(idHand, true)`.
  - Refusals, as module constants beside `NOT_A_STACK`: `NO_ACTIVE = "This hand has no active cards."`, `NOT_A_TRACK = "Only a Track steps."`, `BAD_STEP = "A track steps one card at a time."`, `NO_SLOTS = "This hand has no slots."`, `NOT_A_SLOT = "That slot is not one of the hand's slots."` (the trigger's own words).
  - `sa_setCardSelected(idCard: number, selected: boolean): Promise<CardResult>` — through `handCardAction`. Only in a hand whose `idHandType` is one of `ACTIVE_LAYOUTS`' ids (else `NO_ACTIVE`). `selected === true` in a Select or Track hand (`SINGLE_ACTIVE_LAYOUTS`) first turns every other card of the hand off (`is_selected = false` where `id_hand` is the hand, `id_card` is not this one, and `is_selected`), then turns this one on; in a Current effects hand it turns this one on alone. `false` turns this one off. The trigger refuses a card whose deck card is not selectable ("This card cannot be selected."), which rolls the whole transaction back, the other cards' changes included.
  - `sa_stepTrack(idHand: number, delta: -1 | 1): Promise<CardResult>` — `changeableHand` first; `delta` other than -1 or 1 → `BAD_STEP`. In `deal(() => db.transaction(…))`: `lockHandCards`; a hand that is not a Track (`HAND_LAYOUTS.track`) → `NOT_A_TRACK`; read the hand under the locks with `readHand(idHand, true, tx)`; `next = trackStep(trackOrder(groupHandCards(hand.cards, hand.decks, hand.idDeck)), delta)`; `null` writes nothing; otherwise every other card of the hand off, then `next` on. Answers `{ ok: true, hand }` as it now is in both cases.
  - `sa_setCardSlot(idCard: number, slot: string | null): Promise<CardResult>` — through `handCardAction`. `slot` parsed with `slotNameSchema.nullable()` (a refusal answers `NOT_A_SLOT`). Only in an Equipment hand (`HAND_LAYOUTS.character`; else `NO_SLOTS`). A slot that is not one of the hand's is refused by the trigger in `NOT_A_SLOT`'s words. A card already in that slot gets `slot = NULL` first, in the same transaction, so the unique index never sees two; then this card takes the slot (a move from another slot is one update). `null` takes the card out of its slot. The card already in that slot → nothing to do.

- [ ] **Step 1: Write the failing database tests** in `src/components/hands/actions.test.ts`. Make a deck of `myStory` straight in `tables.decks` with deck cards A, B, C selectable and X not (titles sort A, B, C, X), deal cards straight into `tables.cards`, and make hands with the file's `make(owner, name, { layout, idDeck })`. Task 3 teaches `sa_saveHand` the slots, so give an Equipment hand its slots straight in the table (`db.update(tables.hands).set({ slots: ["Head", "Body"] })`).
  - Select hand: select A → A on; select B → B on, A off; deselect B → none on.
  - Current effects hand: A and B both on; turning A off leaves B on.
  - Select hand with A on: selecting X → `{ ok: false, error: "This card cannot be selected." }`, A still on, X off.
  - Select hand with A on, then A's deck card made not selectable (straight in `tables.deckCards`): selecting B → B on, and A's `cards.is_selected` now false (Call 9).
  - Grid hand: `sa_setCardSelected` → `"This hand has no active cards."`; Select hand: `sa_setCardSlot` → `"This hand has no slots."`, `sa_stepTrack` → `"Only a Track steps."`; `sa_stepTrack(id, 2 as -1)` → `"A track steps one card at a time."`.
  - Track hand with A, B, C and X: `sa_stepTrack(+1)` three times → A, then B, then C on (one at a time); +1 again → C stays on; −1 → B; from none on, −1 → C.
  - Equipment hand with slots Head, Body: equip A in Head; equip B in Head → B in Head, A Not equipped (`slot` null), no error; move B to Body; unequip B; `"Belt"` → `{ ok: false, error: "That slot is not one of the hand's slots." }`.
  - Each new action on a card of `lockedHand` (the complete scene's copy) or on `lockedHand` itself → `SCENE_COMPLETE`; under `asOther` → `"That card is not yours to change."` / `"That hand is not yours to change."`; a card in the discard pile → `"That card is not in a hand."`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/actions.test.ts` — FAIL (the actions do not exist).
- [ ] **Step 3: Implement** the Produces list.
- [ ] **Step 4: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/actions.test.ts` and `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/test/guest-gate.test.ts` — PASS; `npx tsc --noEmit -p .` and `npx eslint src/components/hands/actions.ts src/components/hands/actions.test.ts` clean.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 3: Saving a hand — slots and layout changes

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts` (`sa_saveHand`)
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: Task 1 — `handFieldsSchema` with `slots` (`HandFields = { name; layout; idDeck; slots: string[] }`), `Hand.slots`; Task 2 — `lockHandCards(tx, idStory, idHand, alsoDecks)`. `sa_saveHand` as on main: `handOwnerSchema`, `idSchema`, `handOwnerAccess`, `ownedHand`, `sameOwner`, `ownerWhere`, the new-hand branch (story FOR SHARE, home deck FOR SHARE, insert last in sort order), the Stack's `handState` rule, and its refusals (`NOT_YOURS_HAND` on root, `SCENE_COMPLETE` on root, `NOT_IN_PLAY` / "That deck does not exist." on `idDeck`).
- Produces: `sa_saveHand(input: { owner: HandOwner; idHand?: number } & HandFields): Promise<{ ok: true; hand: Hand } | { ok: false; errors: FormErrors }>` — signature as on main, `HandFields` now carrying `slots`:
  - The slots saved: an Equipment hand (`layout === "character"`) given no slots gets the hand type's default slots, read from `s_hand_types` row `HAND_LAYOUTS.character`'s `custom_properties.slots` (parsed with zod as a string array; anything else reads as none) — not hard-coded (Call 6). Every other save keeps `slots` as given, so a hand switched away from Equipment and back keeps its names.
  - Updating a hand takes `lockHandCards(tx, access.idStory, idHand, [idDeck])` in place of `lockHandForWrite`, then, before the hand row is updated: when the layout changes, every card of the hand loses its selection; every card whose slot is not one of the slots being saved, or every slotted card when the hand is no longer Equipment, loses its slot (one update each, on the cards just locked).
  - A new hand inserts the slots worked out above.
  - Slot errors come back through `formErrors`: the list's own (duplicates, more than 12) as `slots`; one name's as `slots.<n>`.

- [ ] **Step 1: Write the failing database tests** in `src/components/hands/actions.test.ts`:
  - A new Equipment hand saved with `slots: []` reads the `s_hand_types` -4 row's `custom_properties.slots` (read it in the test and compare; it is `["Head", "Body", "Main hand", "Off hand"]` today); an Equipment hand saved again with `slots: []` gets them back.
  - An Equipment hand with A in Body and B in Head, saved with `["Head", "Belt"]` → ok, `slots` `["Head", "Belt"]`, A Not equipped, B still in Head.
  - A Current effects hand with A and B active, saved as Select → none active; saved with only a new name as Current effects → both stay active.
  - An Equipment hand with A in Head, saved as Grid → no card in a slot, `slots` kept; saved back as Equipment with those slots → the names are there and A is still Not equipped.
  - `["Head", "Head"]` → `{ ok: false, errors: { slots: "Each slot needs its own name." } }`; `[" "]` → an error on `slots.0`.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/actions.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — PASS (the existing "closes a Stack…" and "lists a complete scene's copy with canEdit false and refuses every change" tests included); `npx tsc --noEmit -p .` and `npx eslint src/components/hands/actions.ts src/components/hands/actions.test.ts` clean.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 4: Select, Track and Current effects layouts

**Files:**
- Create: `apps/web/src/components/hands/layouts/select.tsx`, `track.tsx`, `current.tsx`
- Modify: `apps/web/src/components/hands/hand-view.tsx`, `hand-card.tsx`, `layouts/layout-props.tsx`; the `./actions` mocks in `apps/web/src/components/hands/hand-view.test.tsx` and `hands-section.test.tsx` (add `sa_setCardSelected`, `sa_stepTrack` and `sa_setCardSlot`, so the module still imports once `HandView` names them, and Task 5 need not come back)
- Test (new): `apps/web/src/components/hands/active-layouts.test.tsx`

**Interfaces:**
- Consumes: Task 1 — `HandCard.isSelected`, `Hand.slots`, `trackOrder`, `trackStep`, `otherGroups`, `LAYOUT_LABELS`; Task 2 — `sa_setCardSelected(idCard: number, selected: boolean)`, `sa_stepTrack(idHand: number, delta: -1 | 1)`, both answering `{ ok: true; hand: Hand } | { ok: false; error: string }`. As on main: `HandView` (its `run(action)` puts the returned hand through `onChanged` and a refusal into the hand's `FormError`; `layoutProps` built with `groups`, `homeDeck: hand.idDeck`, `renderCard`), `LayoutProps` / `GroupedCards` (`layouts/layout-props.tsx`, which has no `"use client"`), `StackLayout`'s pattern (saved state with a callback, a local one without), `HandCardView({ card, deck, canEdit, onChanged })` with its `role="group" aria-label={card.title}`.
- Produces:
  - `LayoutProps.renderCard: (card: HandCard, deck: HandDeck, extra?: ReactNode) => ReactNode`; `HandView` passes `extra` to `HandCardView`, which gains `extra?: ReactNode` and draws it inside its group, under its own buttons.
  - `HandView`'s `run` returns its promise. The layout switch adds `select`, `track` and `current`. It hands each layout `LayoutProps` as built today (`homeDeck` included) plus its callback **only when `hand.canEdit`**: `onSelect={(idCard, selected) => run(() => sa_setCardSelected(idCard, selected))}`, `onStep={(delta) => run(() => sa_stepTrack(hand.idHand, delta))}`. A layout keeps its controls disabled while its callback's promise runs.
  - Every new layout file is `"use client"` and takes types from `../actions` and `@/lib/hands`, never `@/db/`. Headings it adds ("Other cards") are `Heading as="h4" size="sm"`, like a deck group's.
  - `SelectLayout(props: LayoutProps & { onSelect?: (idCard: number, selected: boolean) => Promise<void> })` — a `NativeSelect` labelled "Active card" with "None" and then the selectable cards, each named by its title, in `trackOrder(groups)` order; under it the chosen card in full (`renderCard`), with an "Active" badge (through `extra`) when it is the active one; "Other cards" and `GroupedCards` of `otherGroups(groups)`. With `onSelect`, choosing a card calls `onSelect(id, true)` and "None" calls `onSelect(activeId, false)`; the shown card is the active one. Without it (a reader, Call 10), the dropdown starts at the active card and changes only what this reader sees.
  - `TrackLayout(props: LayoutProps & { onStep?: (delta: -1 | 1) => Promise<void> })` — the shown card in full (with "Active" when it is the active one), or "No active card.", between "Previous card" (ChevronLeft) and "Next card" (ChevronRight) icon buttons, each disabled where `trackStep` gives null; "n of m" under it when a card shows; "Other cards" as in Select. With `onStep` the buttons call it and the shown card is the active one. Without it, the buttons step a local view that starts at the active card, worked out with the same `trackStep` and never saved.
  - `CurrentLayout(props: LayoutProps & { onSelect?: (idCard: number, selected: boolean) => Promise<void> })` — the active cards as chips (title) at the top, each with an X icon button "Turn off <title>" when `onSelect` is given; then a "Show all" / "Hide all" button (local state, open at first when no card is active) over `GroupedCards` of every card, a selectable one carrying "Turn on" or "Turn off" (through `extra`, so inside its group) when `onSelect` is given, a non-selectable one none.
  - Select, Track and Current effects show "No selectable cards in this hand." where `trackOrder(groups)` is empty, above the cards they list.

- [ ] **Step 1: Write the failing component tests** in `src/components/hands/active-layouts.test.tsx`. Copy `hand-view.test.tsx`'s setup: `mock.module("./actions", …)` with every action that file mocks plus `sa_setCardSelected`, `sa_stepTrack` and `sa_setCardSlot`, `mock.module("@/components/decks/actions", { namedExports: { sa_listDecks } })`, then `await import("./hand-view")`; its `card()` and `hand()` fixtures, with A, B, C selectable and X not.
  - Select: the "Active card" combobox offers None, A, B, C; choosing B calls `sa_setCardSelected(idB, true)`; with B active, B shows in full with "Active"; choosing None calls `sa_setCardSelected(idB, false)`; X shows under "Other cards" with its Discard button; a hand of X alone says "No selectable cards in this hand.".
  - Track: with B active, "2 of 3"; "Next card" calls `sa_stepTrack(10, 1)`; with A active, "Previous card" is disabled; with none active, "No active card.".
  - Current effects: with A active, a chip with "Turn off A" calls `sa_setCardSelected(idA, false)`; with none active, Show all is open and B's group has "Turn on", calling `sa_setCardSelected(idB, true)`; X's group has neither Turn on nor Turn off.
  - `canEdit` false: choosing B in the Select shows B and calls nothing; Track's "Next card" shows the next card and calls nothing; Current effects shows the chips without Turn off and no Turn on, and Show all still opens.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/active-layouts.test.tsx` — FAIL.
- [ ] **Step 3: Implement**, then add the three actions to the `./actions` mocks of `hand-view.test.tsx` and `hands-section.test.tsx`.
- [ ] **Step 4: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/*.test.tsx src/test/architecture.test.ts` — PASS; `npx tsc --noEmit -p .` and `npx eslint src/components/hands` clean.
- [ ] **Step 5: Leave the changes uncommitted for review.**

---

### Task 5: Equipment layout, the Slots field, glossary

**Files:**
- Create: `apps/web/src/components/hands/layouts/character.tsx`
- Modify: `apps/web/src/components/hands/hand-view.tsx`, `hand-settings-dialog.tsx`, `/Users/gandalf/Dev/irun/storyteller/GLOSSARY.md`
- Test (new): `apps/web/src/components/hands/equipment-layout.test.tsx`, `apps/web/src/components/hands/hand-settings-dialog.test.tsx`

**Interfaces:**
- Consumes: Task 1 — `Hand.slots`, `HandCard.slot`, `slotsSchema`, `HandFields.slots`, the dialog's `slots` default and `FIELDS`; Task 2 — `sa_setCardSlot(idCard: number, slot: string | null)` answering `{ ok: true; hand: Hand } | { ok: false; error: string }`; Task 3 — `sa_saveHand` fills an Equipment hand's empty slots with the defaults; Task 4 — `renderCard`'s `extra`, `run`'s promise, the `./actions` mocks that already carry `sa_setCardSlot`. As on main: `HandSettingsDialog({ idStory, owner, hand?, onSaved, onClose })` (react-hook-form with `zodResolver(handFieldsSchema)`, `applyActionErrors`), and `SortTagsField` in `components/decks/deck-form.tsx` (a local function there: an ordered list with move, remove and an add input whose Enter adds instead of submitting).
- Produces:
  - `CharacterLayout(props: LayoutProps & { slots: string[]; onSlot?: (idCard: number, slot: string | null) => Promise<void> })` — `"use client"`, types from `../actions`. One row per slot in `slots` order, `role="group" aria-label={slot}` with the slot's name shown: its card in full (`renderCard`, with "Unequip" through `extra` when `onSlot` is given, calling `onSlot(id, null)`), or a dashed blank reading "Empty". Then "Not equipped" (`Heading as="h4" size="sm"`) over `GroupedCards` of the cards in no slot **or in a slot that is not one of `slots`** (Call 9), each carrying an "Equip in…" `NativeSelect` (`aria-label="Equip in…"`, a first empty option "Equip in…", then each slot; a filled slot is offered too) through `extra` when `onSlot` is given; choosing calls `onSlot(id, slot)`. Without `onSlot`, no Equip in… and no Unequip.
  - `HandView` chooses it for `character`, with `slots={hand.slots}` and `onSlot={(idCard, slot) => run(() => sa_setCardSlot(idCard, slot))}` only when `hand.canEdit`.
  - `HandSettingsDialog`: when the watched layout is `character`, a "Slots" field through a `Controller` on `slots`, modelled on `SortTagsField`: the names as an ordered list, each with "Move <slot> up" / "Move <slot> down" (ChevronUp / ChevronDown) and "Remove <slot>" (X) icon buttons; an input "Add a slot" (Enter adds) and an "Add slot" icon button, which check the list with the new name through `slotsSchema` and show its first message under the field instead of adding; the helper "Leave empty to start with the default slots."; the form's or the action's error on `slots` inline (`Field.ErrorText`). For any other layout the field is hidden and `slots` is sent as it stands.
  - `GLOSSARY.md` "Decks and hands": the **Layout** entry names all eight now offered (Grid, Row, Column, Stack, Select, Track, Current effects, Equipment); new entries **Active card** (a selectable card turned on in a Select, Track or Current effects hand; at most one in Select and Track; a card stops reading as active when its deck card stops being selectable), **Select**, **Track**, **Current effects**, **Equipment** (with **Slots**, defaulting to Head, Body, Main hand and Off hand, and **Not equipped**) — worded from the spec's Layouts lines and this plan's on-screen words.

- [ ] **Step 1: Write the failing component tests.**
  - `src/components/hands/equipment-layout.test.tsx` (setup as `active-layouts.test.tsx`): an Equipment hand with slots Head, Body, Off hand; Helm in Head, Sword in none, Shield in "Gone" (not one of the hand's). The rows come in slot order; Body and Off hand read "Empty"; Helm's group in Head has "Unequip", calling `sa_setCardSlot(idHelm, null)`; Sword and Shield are under "Not equipped"; choosing Body in Sword's "Equip in…" calls `sa_setCardSlot(idSword, "Body")`; with `canEdit` false there is no Equip in… and no Unequip.
  - `src/components/hands/hand-settings-dialog.test.tsx` (mock `./actions` with `sa_saveHand`, and `@/components/decks/actions` with `sa_listDecks`; then import the dialog): a new hand shows no Slots field for Grid; choosing Equipment shows "Slots" with the helper; adding "Belt" and saving sends `slots: ["Belt"]` in `sa_saveHand`'s input; an Equipment hand shows its slots in order, "Move Body up" puts Body first, and "Remove Head" drops it from what is saved; adding "Head" to a list holding Head shows "Each slot needs its own name."; an action answering `{ ok: false, errors: { slots: "Each slot needs its own name." } }` shows it under the field.
- [ ] **Step 2: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/equipment-layout.test.tsx src/components/hands/hand-settings-dialog.test.tsx` — FAIL.
- [ ] **Step 3: Implement**, and update `GLOSSARY.md`.
- [ ] **Step 4: Run** `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test src/components/hands/*.test.tsx src/test/architecture.test.ts src/test/guest-gate.test.ts` — PASS; `npx tsc --noEmit -p .` and `npx eslint src/components/hands` clean; then the full suite, `npm test` — PASS (a failure in one of the user's own uncommitted files is reported, not fixed).
- [ ] **Step 5: Leave the changes uncommitted for review.**
