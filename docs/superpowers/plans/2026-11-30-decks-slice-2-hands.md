# Decks, slice 2 — hands — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the storyteller hold cards in hands on elements and on scene copies of elements — draw, pick, spend, discard, return, tap, untap and count them — with each story keeping its own piles of every deck, shown in four layouts on the element edit page and in the run panel.

**Architecture:** A dealt card is a `cards` row (slice 1); what is in a deck is worked out per story. New server actions in `components/hands/actions.ts` deal and move cards inside transactions that lock the deck's card stocks first, with slice 1's triggers as the last word; the triggers gain `FOR SHARE` locks on the story and deck. Pure helpers (`lib/hands.ts`) choose blind draws and group a hand's cards; one `HandView` with a layout component per hand type renders a hand; one `HandsSection` lists an owner's hands on the element edit page and in the run panel. Per-story piles (In deck / In hands / Discard, Shuffle discard in, Reset deck) join the story Decks page.

**Tech Stack:** Postgres + dbmate (`just` recipes), Drizzle ORM, Next.js App Router server actions, zod, Chakra UI v3 + lucide-react, `node:test` + `expect` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` (read its Domain and App sections; this plan covers slice 2: "Hands core"). Slice 3 (select, track, current, character layouts) and slice 4 (card rolls) get their own plans.

## Global Constraints

- Read `CLAUDE.md`, `apps/web/docs/standards.md`, `db/README.md` and `GLOSSARY.md` ("Decks and hands") before starting.
- Work in `/Users/gandalf/Dev/irun/storyteller-decks-slice-1` on branch `decks-slice-2`. Commit each task there with a `🚧 | Decks slice 2, Task N: …` subject; **never push**.
- Migrations: forward only, idempotent, `-- migrate:down` header with nothing under it. A trigger function already attached to a table can't go through `just function` (its `DROP FUNCTION` fails while triggers depend on it): edit the source in `db/functions/`, then write a `just new` migration holding that file's `CREATE OR REPLACE FUNCTION` verbatim.
- Every action: `"use server"`, named `sa_*`, opens with `requireAccount()`, checks input with zod `safeParse`, answers forms `{ ok: false, errors: formErrors(...) }` and other refusals `{ ok: false, error: string }`. No action calls another `sa_` action; shared queries go in `src/db/`. Database refusals arrive wrapped by Drizzle: read them with `pgErrorCode` / the cause's message (`lib/db-errors.ts`), never by matching the wrapper's text.
- Only the story's storyteller reads or changes its hands (`ownedStory` / `ownedElement` / `ownedSceneElement` in `db/story-access.ts`). A scene copy's hand honours the scene lock: in a `COMPLETE` scene it reads, and every change is refused with `SCENE_COMPLETE` (`lib/messages.ts:25`). (Stat blocks deliberately skip the lock; hands do not.)
- Hands are the storyteller's alone: nothing on the Play page or the table display, no realtime events.
- UI: Chakra UI v3, lucide icons, `IconButtonWithTooltip` for every icon button, `DeleteButton` for deletes, errors inline, successes as toasts.
- Tests first. DB suites use `describeWithDb`; copy the setup of `src/components/stat-blocks/actions.test.ts:273-334` (system, stories, elements, scene, scene elements). Fixture rows use positive ids left to the database; the seeded hand types -1 (grid), -2 (block), -3 (block-vertical), -8 (stack) exist in every database.
- On-screen words: "Hand", "Home deck", "Layout" with options "Grid", "Row", "Column", "Stack"; buttons "Draw", "Pick…", "Untap all", "New hand"; per card "Tap" / "Untap", "Spend", "Discard", "Return to deck"; piles "In deck", "In hands", "Discard pile", "Shuffle discard in", "Reset deck"; run panel sections "In this scene" and "Always".

## Calls made in this plan (check these)

1. Slice 2 offers four layouts: Grid (-1 `grid`), Row (-2 `block`), Column (-3 `block-vertical`), Stack (-8 `stack`). The other four arrive in slice 3; until then a hand cannot be set to them.
2. A Stack hand starts closed and shows its most recently dealt card (highest `id_card`) on top; opened, it shows every card in card order. `hand_state` is `'open'` / `'closed'` for a stack and NULL otherwise.
3. A dealt card's counter starts at its card's Counter max (NULL when it has none) and stays within 0…Counter max.
4. A card picked back from the discard pile comes back fresh: untapped, counter at its max.
5. Draw draws from the hand's home deck only, 1–20 cards, optionally only cards with one tag; a hand without a home deck has no Draw. Pick chooses any deck in play (the home deck first).
6. Tap works on Tappable cards, Spend on Spendable cards; Discard and Return to deck on any card. Checked by the actions, not the database.
7. Hands list oldest first (`sort_order`, then id); no reordering yet.
8. Deleting a hand, an element, a scene copy or a scene deletes its hands and so returns their cards to their decks (the cascades slice 1 built); the delete asks first.
9. The story Decks page shows the open deck's piles for that story; a deck with an unlimited card reads "In deck: unlimited".
10. Task 10 (Decks and Card types counts on the admin systems table) was proposed in conversation; drop it if not wanted. The system page's Decks card (`DeckCard` / `DeckCardGrid`), its stat blocks card and the way back from a system's Decks page are already on the branch (commit 7f0eda1).

## Review Focus

1. **Two draws at once from a Standard deck in one story** — expected: never the same card twice; the second draw waits for the first and takes from what is left (Task 5 test `concurrent draws never deal one card twice`).
2. **A scene copy's hand in a completed scene** — expected: it reads, and every change (draw, pick, spend, tap, settings, delete) is refused with "That scene is complete, so nothing in it can change." (Tasks 4 and 6 tests).
3. **Drawing more than the deck holds** — expected: draws what is left, reports how many it was short, never shuffles the discard pile in (Task 5 test `a short draw draws what is left`).
4. **Spending from a Supply whose spent cards return directly** — expected: the card goes back into the supply (row deleted); from any other deck it goes to that story's discard pile (Task 6 test).
5. **A story changing system while its hands draw from the old system's decks** — expected: the Edit story warning counts those hands, and after the change their cards are back and their home deck is cleared (Task 1 test).

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `db/functions/tr_cards_in_play.sql`, `tr_hands_same_story.sql`, `tr_card_stocks_rules.sql`; migrations `*_lock_story_and_deck_in_deck_triggers.sql` | Task 1 |
| `apps/web/src/db/decks.ts`, `src/lib/story-system-losses.ts` (+ test), `src/db/decks-schema.test.ts` | Task 1 |
| `apps/web/src/lib/hand-schemas.ts` (+ test), `src/lib/hands.ts` (+ test) | Task 2 |
| `apps/web/src/db/story-access.ts`, `src/db/hands.ts`, `src/db/hands.test.ts` | Task 3 |
| `apps/web/src/components/hands/actions.ts` (+ `actions.test.ts`) | Tasks 4–6 |
| `apps/web/src/components/decks/actions.ts` (+ test), `deck-editor.tsx` (+ test), `deck-piles.tsx` | Task 7 |
| `apps/web/src/components/hands/hand-card.tsx`, `hand-view.tsx`, `hand-settings-dialog.tsx`, `draw-dialog.tsx`, `pick-dialog.tsx`, `layouts/{grid,block,block-vertical,stack}.tsx` (+ tests) | Task 8 |
| `apps/web/src/components/hands/hands-section.tsx` (+ test); `app/(app)/(nav)/elements/[id]/edit/page.tsx`; `components/run/run-element-panel.tsx`; `GLOSSARY.md` | Task 9 |
| `apps/web/src/app/(app)/(nav)/admin/systems/{actions.ts,systems-admin.tsx}` (+ tests) | Task 10 |

---

### Task 1: Locks in the deck triggers, and hands in the change-of-system warning

**Files:**
- Modify: `db/functions/tr_cards_in_play.sql`, `db/functions/tr_hands_same_story.sql`, `db/functions/tr_card_stocks_rules.sql`
- Create: one `just new lock_story_and_deck_in_deck_triggers` migration carrying the three functions' `CREATE OR REPLACE` verbatim
- Modify: `apps/web/src/db/decks.ts` (`storySystemLosses`), `apps/web/src/lib/story-system-losses.ts`
- Test: `apps/web/src/db/decks-schema.test.ts`, `apps/web/src/lib/story-system-losses.test.ts` (create if absent), `apps/web/src/components/stories/actions.test.ts`

**Interfaces:**
- Produces: `SystemLosses = { cardTypes: number; dealt: number; homeDecks: number }`; `systemLossSentences` adds, when `homeDecks > 0`, `"${n} ${n === 1 ? "hand" : "hands"} in this story ${n === 1 ? "draws" : "draw"} from its system's decks and will lose ${n === 1 ? "its" : "their"} home deck."`

- [ ] **Step 1: Write the failing tests.** In `story-system-losses.test.ts`: `homeDecks: 2` gives the sentence `"2 hands in this story draw from its system's decks and will lose their home deck."`; `1` gives `"1 hand in this story draws from its system's decks and will lose its home deck."`. In `stories/actions.test.ts` (next to the existing deck-losses cases): a story with a hand whose home deck is a deck of its system — `sa_getStorySystemLosses` reports `homeDecks: 1`, an unconfirmed system change is refused naming it, a confirmed one clears the hand's `id_deck` and deletes its dealt cards of that deck.
- [ ] **Step 2: Run them** — `cd apps/web && node --import tsx --import ./src/test/setup.ts --test src/lib/story-system-losses.test.ts` (and the stories DB test). Expected: FAIL (`homeDecks` missing).
- [ ] **Step 3: Implement.** `storySystemLosses` counts `hands` of the story whose `id_deck` is a deck with `id_system = idSystem`; `systemLossSentences` emits the sentence; the Edit story form and `deckLossesWarning` pick it up unchanged.
- [ ] **Step 4: Locks.** `tr_cards_in_play` and `tr_hands_same_story` read the deck and story rows `FOR SHARE OF d, s`; `tr_card_stocks_rules` reads the story it checks a card type against `FOR SHARE`. (A deal now waits for a system change or deck move in progress, and they wait for it — slice 1 rulings 16 and 18.) Write the migration; run `just migrate`; run its up section a second time against the local DB to show it is idempotent.
- [ ] **Step 5: Run** `src/db/decks-schema.test.ts`, `src/components/decks/actions.test.ts`, the stories tests and the two new ones. Expected: PASS.
- [ ] **Step 6: Commit.**

---

### Task 2: Hand schemas and pure hand helpers

**Files:**
- Create: `apps/web/src/lib/hand-schemas.ts`, `apps/web/src/lib/hands.ts`
- Test: `apps/web/src/lib/hand-schemas.test.ts`, `apps/web/src/lib/hands.test.ts`

**Interfaces:**
- Produces (`lib/hand-schemas.ts`):
  - `HAND_LAYOUTS = { grid: -1, block: -2, "block-vertical": -3, character: -4, select: -5, track: -6, current: -7, stack: -8 } as const`; `type HandLayout = keyof typeof HAND_LAYOUTS`; `OFFERED_LAYOUTS = ["grid", "block", "block-vertical", "stack"] as const`; `LAYOUT_LABELS: Record<(typeof OFFERED_LAYOUTS)[number], string>` = Grid / Row / Column / Stack.
  - `type HandOwner = { idElement: number } | { idSceneElement: number }`; `handOwnerSchema`.
  - `handFieldsSchema = z.object({ name: z.string().trim().min(1, "Name the hand.").max(100), layout: z.enum(OFFERED_LAYOUTS), idDeck: idSchema.nullable() })`; `type HandFields`.
  - `drawSchema = z.object({ count: z.int().min(1).max(20), tag: tagSchema.nullable() })`.
  - `pickSchema = z.object({ idDeck: idSchema, stocks: z.array(z.object({ idCardStock: idSchema, quantity: z.int().min(1).max(20) })).max(100), fromDiscard: z.array(idSchema).max(100) })` refined to at least one card: "Choose at least one card."
  - `type DrawInput = z.infer<typeof drawSchema>`; `type PickInput = z.infer<typeof pickSchema>`.
- Produces (`lib/hands.ts`, browser-safe):
  - `type DrawableStock = { idCardStock: number; left: number | null }` (null = unlimited).
  - `chooseDraw(stocks: DrawableStock[], count: number, random: () => number): number[]` — up to `count` stock ids, each pick weighted by copies left (an unlimited stock weighs 1), a stock's `left` going down as it is picked and leaving at 0; repeats allowed; fewer than `count` when the deck runs out.
  - `type HandDeck = { idDeck: number; name: string; kind: DeckKind; spentReturnsDirectly: boolean; order: DeckOrder }`; `groupHandCards<T extends { idDeck: number } & SortableCard>(cards: T[], decks: HandDeck[], homeDeck: number | null): { deck: HandDeck; cards: T[] }[]` — the home deck's group first, then the others by deck name; each group in its deck's card order (`sortCards`); empty groups left out.
  - `stackTop<T extends { idCard: number }>(cards: T[]): T | null` — the highest `idCard`.

- [ ] **Step 1: Write the failing tests.** `chooseDraw`: with `random = () => 0` and stocks `[{1, left 2}, {2, left 1}]`, `chooseDraw(…, 3, …)` returns `[1, 1, 2]`; asking 5 of those returns 3 ids; an unlimited stock is never exhausted (`chooseDraw([{7, null}], 4, …)` → four 7s); a stock with `left: 0` is never chosen; weighting: with a seeded sequence, a stock with 3 left is picked about three times as often as one with 1 over 3000 draws of 1 (tolerance ±10%). `groupHandCards`: home deck first even when its name sorts last; cards in each group follow the deck's order (title descending deck shows Zap before Bolt); an empty home deck yields no group. `stackTop`: highest id; `[]` → null. Schemas: a blank name → "Name the hand."; layout `select` refused in this slice; count 0 and 21 refused; a pick with no stocks and no discard cards → "Choose at least one card."
- [ ] **Step 2: Run** `node --import tsx --import ./src/test/setup.ts --test src/lib/hands.test.ts src/lib/hand-schemas.test.ts` — FAIL.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 3: Who may touch a hand, and reading hands and piles

**Files:**
- Modify: `apps/web/src/db/story-access.ts`
- Create: `apps/web/src/db/hands.ts`
- Test: `apps/web/src/db/hands.test.ts`

**Interfaces:**
- Consumes: Task 2 types; `ownedElement`, `ownedSceneElement` (`story-access.ts:271,313`).
- Produces (`story-access.ts`):
  - `type HandAccess = { idStory: number; canEdit: boolean }` — `canEdit` false for a scene copy in a `COMPLETE` scene.
  - `handOwnerAccess(userId: string, owner: HandOwner): Promise<HandAccess | null>` — an element the caller's story owns, or a scene copy (via `ownedSceneElement(…, { allowLocked: true })`, `canEdit = reason not locked`).
  - `ownedHand(userId: string, idHand: number): Promise<(HandAccess & { idHand: number; owner: HandOwner }) | null>`.
  - `ownedCard(userId: string, idCard: number): Promise<(HandAccess & { idCard: number; idHand: number | null; idStory: number }) | null>` — a card in a hand resolves through its hand's owner; a card in a discard pile through its story (`canEdit` true).
- Produces (`db/hands.ts`):
  - `type HandCard = CardStock & { idCard: number; isTapped: boolean; counter: number | null }` (the card stock's fields as `sa_getDeck` gives them, plus the dealt copy's).
  - `type Hand = { idHand: number; idStory: number; owner: HandOwner; name: string; layout: HandLayout; state: "open" | "closed" | null; idDeck: number | null; cards: HandCard[]; decks: HandDeck[]; canEdit: boolean }` — `decks` holds the home deck and every deck a card of the hand comes from.
  - `readHands(owner: HandOwner, canEdit: boolean): Promise<Hand[]>` (oldest first) and `readHand(idHand: number, canEdit: boolean): Promise<Hand | null>`.
  - `stocksLeft(executor, idStory: number, idDeck: number): Promise<(DrawableStock & { tags: string[] })[]>` — per card of the deck, copies minus that story's cards out (`copies` NULL on a Supply is unlimited; a Standard card has 1).
  - `type DeckPiles = { inDeck: number | null; inHands: number; discard: number }`; `deckPiles(idStory: number, idDeck: number): Promise<DeckPiles>` — `inDeck` NULL when any card of the deck is unlimited.
  - Map `CardStock` from a row with the same `toCardStock` the deck actions use: move the `CardStock` type and `toCardStock` from `components/decks/actions.ts` into `db/decks.ts`; the actions file imports them and re-exports the type (`export type { CardStock } from "@/db/decks"`), so its importers do not change.

- [ ] **Step 1: Write the failing DB tests:** `handOwnerAccess` — own element → `{ idStory, canEdit: true }`; another storyteller's element → null; a scene copy in a `COMPLETE` scene → `canEdit: false`; `ownedHand` / `ownedCard` follow their owner; a discard-pile card resolves by its story. `stocksLeft` — Standard card with one copy out in story A shows `left: 0` for A and `left: 1` for story B of the same system; Supply `copies: 3` with 1 out → 2; unlimited → null. `deckPiles` — counts a card in a hand, a card in the discard pile, and `inDeck` as the sum of `left`. `readHand` — groups `decks`, sets `layout` from the hand type's title.
- [ ] **Step 2: Run** `node --import tsx --import ./src/test/setup.ts --test --test-concurrency=1 src/db/hands.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `src/components/decks/actions.test.ts` (the moved `toCardStock`) — PASS.
- [ ] **Step 5: Commit.**

---

### Task 4: Hand actions — list, save, delete, open/close

**Files:**
- Create: `apps/web/src/components/hands/actions.ts`
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:
  - `sa_listHands(owner: HandOwner): Promise<Hand[] | null>` — null when not the caller's.
  - `sa_saveHand(input: { owner: HandOwner; idHand?: number } & HandFields): Promise<{ ok: true; hand: Hand } | { ok: false; errors: FormErrors }>` — new hands go last (`sort_order` = max + 1); `id_hand_type = HAND_LAYOUTS[layout]`; becoming a Stack sets `hand_state 'closed'`, leaving it sets NULL. A home deck not in play is refused on `idDeck` with the trigger's "That deck is not in play in this story."
  - `sa_deleteHand(idHand: number): Promise<{ ok: true } | { ok: false; error: string }>`.
  - `sa_setHandState(idHand: number, state: "open" | "closed"): Promise<{ ok: true; hand: Hand } | { ok: false; error: string }>` — only on a Stack.
  - Refusal texts: `NOT_YOURS_HAND = "That hand is not yours to change."`; locked → `SCENE_COMPLETE`.

- [ ] **Step 1: Write the failing DB tests:** make a hand on an element and on a scene copy; list returns each under its owner only; rename / change layout / home deck; a home deck of another system → error on `idDeck`; Stack → state `closed`, open → `open`, back to Grid → null; another storyteller cannot list, save or delete; a scene copy in a `COMPLETE` scene lists with `canEdit: false` and refuses save, delete and state with `SCENE_COMPLETE`; deleting a hand with two dealt cards returns them (no `cards` rows left, `deckPiles` back to full); deleting the element (`sa_deleteElement`) and unlinking the scene copy (`sa_unlinkSceneElement`) each take their hands and cards with them.
- [ ] **Step 2: Run** `node --import tsx --import ./src/test/setup.ts --test --test-concurrency=1 src/components/hands/actions.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 5: Dealing — draw and pick

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts`
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: `chooseDraw` (Task 2), `stocksLeft` (Task 3).
- Produces:
  - `sa_drawCards(idHand: number, input: { count: number; tag: string | null }): Promise<{ ok: true; hand: Hand; drawn: number; short: number } | { ok: false; error: string }>`. No home deck → `"This hand has no deck to draw from."`
  - `sa_getPickList(idHand: number, idDeck: number): Promise<{ deck: HandDeck; stocks: { stock: CardStock; left: number | null }[]; discard: HandCard[] } | null>` — the deck's cards in its card order with what is left (those with none left included, `left: 0`), and that story's discard pile of the deck; null when the hand is not the caller's or the deck is not in play.
  - `sa_pickCards(idHand: number, input: PickInput): Promise<{ ok: true; hand: Hand } | { ok: false; error: string }>` — new cards for `stocks`, and the `fromDiscard` cards (of that deck, in that story's discard pile) moved into the hand, untapped, counter reset.
- Every deal runs in one transaction that first locks the deck's `card_stocks` rows `FOR UPDATE` (ordered by id), then reads `stocksLeft`, then inserts `cards` with `id_story` = the hand's story, `id_hand`, `counter` = the card's Counter max. A trigger refusal ("No copies of …", "That deck is not in play in this story.") comes back as `{ ok: false, error }` with the trigger's text.

- [ ] **Step 1: Write the failing DB tests:**
  - `a Standard card is dealt once per story` — draw everything from a 3-card Standard deck into a hand (`drawn: 3`), a fourth draw gives `drawn: 0, short: 1`; a hand in another story of the same system draws all 3 too; a catalog deck likewise in stories of different systems.
  - `a short draw draws what is left` — ask 5 of 3: `drawn: 3, short: 2`; the discard pile is untouched.
  - `concurrent draws never deal one card twice` — two `sa_drawCards` of 2 each started together on a 3-card Standard deck: together they deal 3 distinct cards, and one reports `short: 1`.
  - Supply: copies 2 → at most 2 out per story; unlimited → 10 drawn of one card.
  - The tag filter draws only cards with the tag.
  - Pick: two of a Supply card and one discarded card in one call; the discarded card comes back untapped with its counter at max; picking a Standard card already out → `{ ok: false }` with "No copies of"; a deck not in play → refused; a locked scene copy's hand → `SCENE_COMPLETE`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**, using `random = Math.random` in the action and the injected source only in tests of `chooseDraw`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 6: Card actions — spend, discard, return, tap, untap all, counter

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts`
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Produces, each `Promise<{ ok: true; hand: Hand } | { ok: false; error: string }>` (the card's hand as it now is):
  - `sa_spendCard(idCard: number)` — Spendable only (`"Only a Spendable card can be spent."`).
  - `sa_discardCard(idCard: number)` — any card in a hand.
  - Both: from a Supply with `spentReturnsDirectly` the row is deleted; otherwise `id_hand` becomes NULL (the story's discard pile).
  - `sa_returnCard(idCard: number)` — the row is deleted.
  - `sa_setCardTapped(idCard: number, tapped: boolean)` — Tappable only (`"Only a Tappable card can be tapped."`).
  - `sa_untapHand(idHand: number)` — every card of the hand.
  - `sa_setCardCounter(idCard: number, value: number)` — an integer 0…Counter max (`"The counter goes from 0 to ${max}."`; a card with no Counter max: `"This card has no counter."`).
  - A card in the discard pile (no hand) is refused for all but return: `"That card is not in a hand."`

- [ ] **Step 1: Write the failing DB tests:** spend in a Standard deck → card in the discard pile (`deckPiles.discard` 1); spend in a direct-return Supply → row gone, `inDeck` back up; discard a Static card works, spend it is refused; return deletes; tap and untap a Tappable card, tap a Spendable one refused; untap all clears every tapped card of that hand only; counter 0 and max accepted, −1 and max+1 refused; another storyteller refused for each; a locked scene copy's hand refuses each with `SCENE_COMPLETE`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 7: Piles on the story Decks page

**Files:**
- Modify: `apps/web/src/components/decks/actions.ts` (+ `actions.test.ts`), `apps/web/src/components/decks/deck-editor.tsx` (+ `deck-editor.test.tsx`)
- Create: `apps/web/src/components/decks/deck-piles.tsx`

**Interfaces:**
- Consumes: `deckPiles` (Task 3).
- Produces:
  - `sa_getDeckPiles(idStory: number, idDeck: number): Promise<DeckPiles | null>` — the storyteller of a story with the deck in play.
  - `sa_shuffleDiscardIn(idStory: number, idDeck: number)` and `sa_resetDeck(idStory: number, idDeck: number)`: `Promise<{ ok: true; piles: DeckPiles } | { ok: false; error: string }>` — shuffle deletes that story's discard-pile cards of the deck; reset deletes every card of the deck dealt in that story, hands included. Neither touches another story.
  - `<DeckPiles idStory={number} idDeck={number} />` — "In deck: N" (or "unlimited"), "In hands: N", "Discard pile: N", a "Shuffle discard in" button (disabled at 0) and a "Reset deck" `DeleteButton`-style confirm ("Every card of this deck goes back, from every hand in this story too."). `DeckEditor` renders it under the deck row when `idStory` is not null.
  - `DeleteWithWarning` (deck-editor.tsx) asks for the count each time the pointer or focus arrives, keeping the last answer until the new one comes (slice 1 ruling 16).

- [ ] **Step 1: Write the failing tests:** DB — piles for story A after dealing; shuffle in empties A's discard pile and leaves B's; reset clears A's hands of that deck and leaves B's; a storyteller of another story gets null / refused. Component — `DeckEditor` with `idStory` shows the three counts from a mocked `sa_getDeckPiles` and calls `sa_shuffleDiscardIn(idStory, idDeck)`; without `idStory` shows none; the delete warning asks again on a second hover.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the deck tests — PASS.
- [ ] **Step 5: Commit.**

---

### Task 8: HandView, its four layouts and its dialogs

**Files:**
- Create: `apps/web/src/components/hands/hand-card.tsx`, `hand-view.tsx`, `hand-settings-dialog.tsx`, `draw-dialog.tsx`, `pick-dialog.tsx`, `layouts/grid.tsx`, `layouts/block.tsx`, `layouts/block-vertical.tsx`, `layouts/stack.tsx`
- Test: `hand-view.test.tsx`, `pick-dialog.test.tsx`

**Interfaces:**
- Consumes: Tasks 2, 4–6 actions; `CardFace` (`components/decks/card-face.tsx`).
- Produces:
  - `<HandCardView card={HandCard} deck={HandDeck} canEdit onChanged={(hand: Hand) => void} />` — the `CardFace`; a Tapped card is drawn turned a quarter (`transform: rotate(90deg)`) with a "Tapped" badge; buttons by kind: Tap/Untap (Tappable), Spend (Spendable), Discard, Return to deck, and − n/max + when it has a Counter max. Errors inline under the card.
  - `type LayoutProps = { groups: { deck: HandDeck; cards: HandCard[] }[]; renderCard: (card: HandCard, deck: HandDeck) => ReactNode }`; `GridLayout` (wrapping), `BlockLayout` (one row, scrolls sideways), `BlockVerticalLayout` (one column), `StackLayout` (adds `open: boolean; onToggle(): void`; closed shows `stackTop` and the count, open shows all). A group from a deck other than the home deck is headed by its deck's name.
  - `<HandView hand={Hand} idStory={number} onChanged={(hand: Hand) => void} onDeleted={(idHand: number) => void} />` — heading (name, layout, home deck), toolbar: "Draw" (opens `DrawDialog`: count 1–20 default 1, tag from the home deck's tags or "Any"; toast "Drew 3 cards." or "Drew 1 of 3: the deck ran out."), "Pick…", "Untap all" (when any card is tapped), settings, delete. With `canEdit` false: cards and layout only.
  - `<HandSettingsDialog idStory={number} owner={HandOwner} hand?={Hand} onSaved onClose />` — Name, Home deck (the story's decks in play from `sa_listStoryDecks`, plus "None"), Layout (`OFFERED_LAYOUTS` with `LAYOUT_LABELS`).
  - `<PickDialog hand={Hand} onPicked onClose />` — deck select (decks in play, home deck first), the deck's cards in card order with a tag filter, "left" per card, a quantity input for a Supply card and a checkbox for a Standard card (disabled at 0 left), and the discard pile as checkboxes; "Pick" sends one `sa_pickCards`.

- [ ] **Step 1: Write the failing component tests** (mock `./actions`): a Grid hand renders a card per dealt copy grouped home deck first; Tap on a Tappable card calls `sa_setCardTapped(id, true)` and redraws from the returned hand; a Spendable card shows Spend but no Tap; the counter buttons stop at 0 and max; a Stack hand closed shows only the newest card and "3 cards", opening calls `sa_setHandState(id, "open")`; `canEdit` false shows no buttons; Draw with count 3 calls `sa_drawCards(id, { count: 3, tag: null })` and toasts "Drew 1 of 3: the deck ran out." when `short: 2`; PickDialog sends `{ idDeck, stocks: [{ idCardStock, quantity: 2 }], fromDiscard: [idCard] }` and disables a Standard card with 0 left.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; typecheck and lint the folder.
- [ ] **Step 5: Commit.**

---

### Task 9: Hands on the element edit page and in the run panel

**Files:**
- Create: `apps/web/src/components/hands/hands-section.tsx` (+ `hands-section.test.tsx`)
- Modify: `apps/web/src/app/(app)/(nav)/elements/[id]/edit/page.tsx`, `apps/web/src/components/run/run-element-panel.tsx`, `GLOSSARY.md`

**Interfaces:**
- Consumes: `sa_listHands`, `HandView`, `HandSettingsDialog`.
- Produces: `<HandsSection idStory={number} owner={HandOwner} heading={string} headingLevel={2 | 3} />` — loads `sa_listHands(owner)` on mount, lists each `HandView`, "New hand" (an `IconButtonWithTooltip` +, hidden when the owner cannot be changed), keeps hands in local state from each action's returned hand; "No hands yet." when empty. Its heading row copies `components/uploads/holder-pictures.tsx:95-113`.

- [ ] **Step 1: Write the failing component tests:** lists two hands from a mocked `sa_listHands`; New hand opens the settings dialog and adds the saved hand; a locked owner (hands with `canEdit: false`) shows no New hand.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the section; on the element edit page add `<HandsSection idStory={element.idStory} owner={{ idElement }} heading="Hands" headingLevel={2} />` under `HolderPictures` in the second grid column; in `RunElementPanel`, when opened from a pill with a loaded link, show `<HandsSection owner={{ idSceneElement }} heading="In this scene" headingLevel={3} />` above `<HandsSection owner={{ idElement }} heading="Always" headingLevel={3} />`; from the library, the element's section alone, headed "Hands".
- [ ] **Step 4: GLOSSARY.md** — add to "Decks and hands": **Hand**, **Home deck**, **Layout** (the four of this slice by their on-screen names), **Draw**, **Pick**, **Spend**, **Discard pile**, **Return to deck**, **Tap / Untap / Untap all**, **Counter**, **Piles** (In deck / In hands / Discard pile, per story), **Shuffle discard in**, **Reset deck** — each as the spec's Domain section words it, in this plan's on-screen words.
- [ ] **Step 5: Run** the hands and run-panel tests, typecheck and lint — PASS.
- [ ] **Step 6: Commit.**

---

### Task 10: Deck and card type counts on the admin systems table (only if wanted — call 10)

**Files:**
- Modify: `apps/web/src/app/(app)/(nav)/admin/systems/actions.ts` (+ test), `systems-admin.tsx` (+ `systems-admin.test.tsx`), `…/[id]/card-types/page.tsx`

**Interfaces:**
- Produces: `AdminSystem` gains `deckCount: number; cardTypeCount: number`; the table gains "Decks" and "Card types" columns (a link to `/admin/systems/<id>/decks` or `/card-types` when the count is not 0); the switch reads "Show empty systems", where a system is empty with no stats, no decks and no card types; the Card types page gains the "Back to <system label>" link the Decks page already has.

- [ ] **Step 1: Write the failing tests:** the list action counts a system's decks and card types; the table shows them and links them; a system with decks but no stats stays visible with the switch off; the Card types page links back.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit.**
