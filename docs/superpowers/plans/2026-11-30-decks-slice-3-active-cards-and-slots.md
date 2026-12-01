# Decks, slice 3 — active cards and slots — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer the four remaining hand layouts — Select, Track, Current effects and Equipment (the spec's `select`, `track`, `current`, `character`) — with the actions behind them: make a card active, step a track, and put a card in a slot.

**Architecture:** Slice 1's database already holds `cards.is_selected`, `cards.slot`, `hands.slots` and enforces the rules (only a selectable card can be active; a slot must be one of the hand's; one card per slot; a card leaving its hand loses both). This slice reads them into `Hand`/`HandCard`, adds three card actions to `components/hands/actions.ts` taking the slice 2 lock order, teaches `sa_saveHand` the slots and the layout changes, and adds four layout components chosen by `HandView`.

**Tech Stack:** Postgres + Drizzle, Next.js server actions, zod, Chakra UI v3 + lucide-react, `node:test` + `expect` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` — Domain ("Selectable", "Layouts") and App (`sa_setCardSelected`, `sa_stepTrack`, `sa_setCardSlot`, `HandView`). Slice 2's plan and ledger (`docs/superpowers/plans/2026-11-30-decks-slice-2-hands.md`, `.superpowers/sdd/2026-11-30-decks-slice-2-hands/progress.md`) hold the conventions this slice continues.

## Global Constraints

- Read `CLAUDE.md`, `apps/web/docs/standards.md`, `GLOSSARY.md` ("Decks and hands"). Work in `/Users/gandalf/Dev/irun/storyteller-decks-slice-1` on branch `decks-slice-3`; commit each task (`🚧 | Decks slice 3, Task N: …`); never push.
- Every action: `"use server"`, `sa_*`, **`const user = await requireAccount();` as its first statement** (the guest-gate test enforces it), zod `safeParse`, refusals `{ ok: false, error }`, forms `{ ok: false, errors }`. Database refusals are read from the Drizzle error's cause (the existing `triggerMessage` helper), never by matching wrapper text.
- Client components import nothing from `@/db/` (the architecture test enforces it): take types from the actions modules' re-exports.
- Lock order for every write that touches cards (slice 2 Rulings 2 and 6): the story row FOR SHARE, then the decks involved FOR SHARE in id order, then the card or hand rows FOR UPDATE in id order — then read and write. Reuse slice 2's helpers (`cardAction`, `lockHandForWrite`) rather than adding new lock sequences.
- A scene copy's hand in a `COMPLETE` scene reads, and every change is refused with `SCENE_COMPLETE`; with `canEdit` false the UI shows no controls that change anything (looking — opening a stack, reading a track — stays possible without saving).
- UI: Chakra UI v3, lucide icons, `IconButtonWithTooltip` for icon buttons, every per-card control inside the card's `role="group" aria-label={card.title}`, errors inline, successes silent (the card visibly changes).
- On-screen words: layouts "Select", "Track", "Current effects", "Equipment"; "Not equipped"; "Equip in…", "Unequip"; "Turn on" / "Turn off" (current effects); track buttons "Previous card" / "Next card"; settings field "Slots" (only for Equipment); "No selectable cards in this hand." where a layout has nothing to make active.

## Calls made in this plan (check these)

1. Layout labels: Select, Track, **Current effects** (spec `current`), **Equipment** (spec `character`, "equipment slots").
2. Only a selectable card can be active (the database refuses the rest); Select, Track and Current effects list the hand's non-selectable cards under "Other cards", where their usual buttons still work.
3. Select and Track keep at most one active card: making one active turns the others off in the same transaction. Current effects toggles each independently.
4. Track steps through the hand's selectable cards in the order the hand shows them (home deck's group first, each group in its deck's card order); with none active, Next makes the first active and Previous the last; at either end the button is disabled — it does not wrap.
5. Changing a hand's layout turns every card's selection off; leaving Equipment takes every card out of its slot. (So moving from Current effects to Select never leaves several cards active.)
6. A hand that becomes Equipment with no slots gets the hand type's default slots (Head, Body, Main hand, Off hand, from `s_hand_types` -4); the storyteller can then edit the list in the hand's settings. Removing a slot that holds a card moves the card to Not equipped. Slot names: trimmed, 1–40 characters, no two alike, at most 12.
7. Putting a card in a slot that holds another moves the other to Not equipped (spec). A card can be moved straight from one slot to another.
8. The Basic D&D Spells cards are not selectable (the seed made them so), so a spells hand in Select, Track or Current effects shows them all under "Other cards". Making spells selectable is a data change for the user to ask for, not part of this slice.

## Review Focus

1. **Making a card active in a Select or Track hand while another is active** — expected: only the new one is active afterwards (Task 2 test).
2. **Making a non-selectable card active, by id** — expected: refused with the trigger's "This card cannot be selected.", nothing changes (Task 2 test).
3. **Equipping a card into an occupied slot** — expected: the other card is Not equipped, never two in one slot, no unique-index error reaches the user (Task 2 test).
4. **Removing a slot that holds a card in the hand's settings** — expected: the save succeeds and that card is Not equipped (Task 3 test).
5. **A completed scene copy's Select/Track/Current/Equipment hand** — expected: every new action refused with `SCENE_COMPLETE`; the UI shows the active card and the slots but no controls that change them (Tasks 2 and 4–5 tests).

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `apps/web/src/db/hands.ts` (+ test) | Task 1: `HandCard.isSelected`, `HandCard.slot`, `Hand.slots` |
| `apps/web/src/lib/hand-schemas.ts`, `lib/hands.ts` (+ tests) | Task 1: all eight layouts offered, slot schema, track stepping |
| `apps/web/src/components/hands/actions.ts` (+ test) | Task 2: `sa_setCardSelected`, `sa_stepTrack`, `sa_setCardSlot`; Task 3: `sa_saveHand` slots and layout changes |
| `apps/web/src/components/hands/layouts/{select,track,current}.tsx`, `hand-view.tsx`, `hand-card.tsx` (+ tests) | Task 4 |
| `apps/web/src/components/hands/layouts/character.tsx`, `hand-settings-dialog.tsx` (+ tests); `GLOSSARY.md` | Task 5 |

---

### Task 1: Hand data and pure helpers for active cards and slots

**Files:**
- Modify: `apps/web/src/db/hands.ts`, `apps/web/src/lib/hand-schemas.ts`, `apps/web/src/lib/hands.ts`
- Test: `apps/web/src/db/hands.test.ts`, `apps/web/src/lib/hand-schemas.test.ts`, `apps/web/src/lib/hands.test.ts`

**Interfaces:**
- Produces:
  - `HandCard` gains `isSelected: boolean; slot: string | null`; `Hand` gains `slots: string[]` — read by `readHand`/`readHands` (and `deckDiscard`'s cards carry them too, both false/null there).
  - `OFFERED_LAYOUTS` becomes all eight: `["grid", "block", "block-vertical", "stack", "select", "track", "current", "character"]`; `LAYOUT_LABELS` adds `select: "Select"`, `track: "Track"`, `current: "Current effects"`, `character: "Equipment"`; `ACTIVE_LAYOUTS = ["select", "track", "current"] as const`; `SINGLE_ACTIVE_LAYOUTS = ["select", "track"] as const`.
  - `slotNameSchema = z.string().trim().min(1, "Name the slot.").max(40)`; `slotsSchema = z.array(slotNameSchema).max(12)` refined to no two alike after trimming: "Each slot needs its own name."; `handFieldsSchema` gains `slots: slotsSchema` (default `[]` in the form, required by the action).
  - `trackOrder<T extends { idCard: number; isSelectable: boolean }>(groups: { cards: T[] }[]): T[]` — the selectable cards in the order the groups show them.
  - `trackStep(order: { idCard: number; isSelected: boolean }[], delta: -1 | 1): number | null` — the id to make active: from the active card one step in `delta`'s direction; with none active, the first (delta 1) or last (delta -1); `null` at either end or when the order is empty.

- [ ] **Step 1: Write the failing tests:** `readHand` returns `isSelected`/`slot` per card and `slots` per hand (insert them directly); schemas: all eight layouts accepted, `slots` refuses a blank name, 13 slots, and `["Head", " Head "]` with "Each slot needs its own name."; `trackStep` — `[a,b,c]` none active: +1 → a, −1 → c; b active: +1 → c, −1 → a; c active: +1 → null; a active: −1 → null; empty → null; `trackOrder` keeps group order and drops non-selectable cards.
- [ ] **Step 2: Run** (`node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test [--test-concurrency=1] <files>`) — FAIL.
- [ ] **Step 3: Implement.** Existing tests that build `HandCard`/`Hand` fixtures gain the new fields.
- [ ] **Step 4: Run** the three files and `src/components/hands/*.test.tsx` — PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit.**

---

### Task 2: Card actions — make active, step a track, put in a slot

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts`
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- Consumes: Task 1; slice 2's `cardAction` (locks story → deck → card), `lockHandForWrite`, `changeableHand`, `readHand`, `triggerMessage`, `NOT_YOURS_HAND`.
- Produces, each `Promise<{ ok: true; hand: Hand } | { ok: false; error: string }>`:
  - `sa_setCardSelected(idCard: number, selected: boolean)` — only in a hand whose layout is in `ACTIVE_LAYOUTS` (else "This hand has no active cards."); in a Select or Track hand, `selected: true` turns every other card of the hand off in the same transaction; the trigger refuses a non-selectable card ("This card cannot be selected.").
  - `sa_stepTrack(idHand: number, delta: -1 | 1)` — Track hands only (else "Only a Track steps."); computes `trackStep(trackOrder(groupHandCards(…)), delta)` from the locked hand; `null` → no change, `{ ok: true }` with the hand as it is.
  - `sa_setCardSlot(idCard: number, slot: string | null)` — Equipment hands only (else "This hand has no slots."); `slot` must be one of the hand's slots (else the trigger's "That slot is not one of the hand's slots."); a card already in that slot gets `slot = NULL` first, in the same transaction; `null` takes the card out of its slot.
  - Locks: these touch other cards of the hand, so lock story FOR SHARE → the decks of the hand's cards FOR SHARE (id order) → the hand's card rows FOR UPDATE (id order), then read and write. Reuse/extend slice 2's helpers so the sequence lives in one place.

- [ ] **Step 1: Write the failing DB tests:** Select hand with selectable A, B: select A → A on; select B → B on, A off; deselect B → none. Current hand: A and B both on; toggle A off leaves B. A non-selectable card → refused, nothing changes. Grid hand → "This hand has no active cards.". Track hand with selectable A, B, C (and non-selectable X): step +1 ×3 → A, B, C; +1 again → C stays; −1 → B. Equipment hand slots Head, Body: equip A in Head; equip B in Head → B in Head, A Not equipped; move B to Body; unequip B; a slot not in the list → refused. Each action on a COMPLETE scene copy's hand → `SCENE_COMPLETE`; another storyteller → not yours.
- [ ] **Step 2: Run** `src/components/hands/actions.test.ts` (`--test-concurrency=1`) — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `src/test/guest-gate.test.ts` — PASS.
- [ ] **Step 5: Commit.**

---

### Task 3: Saving a hand — slots and layout changes

**Files:**
- Modify: `apps/web/src/components/hands/actions.ts` (`sa_saveHand`)
- Test: `apps/web/src/components/hands/actions.test.ts`

**Interfaces:**
- `sa_saveHand(input: { owner; idHand?; name; layout; idDeck; slots: string[] })` (call 5–6):
  - becoming `character` with `slots` empty → the hand type's default slots (`s_hand_types.custom_properties.slots` of -4, read from the database, not hard-coded); any other layout saves `slots` as given, so a hand switched away from Equipment and back keeps its slot names (its cards are out of their slots, by the next rule);
  - a layout change turns every card's `is_selected` off; leaving `character` sets every card's `slot` NULL;
  - slots removed from a character hand → the cards in them get `slot` NULL, before the hand row is updated;
  - all in `lockHandForWrite`'s transaction (story → decks → hand), plus the hand's card rows FOR UPDATE (id order) before clearing.

- [ ] **Step 1: Write the failing DB tests:** a new Equipment hand without slots reads `["Head", "Body", "Main hand", "Off hand"]`; save with `["Head", "Belt"]` when a card sits in Body → saved, that card Not equipped, a card in Head stays; Current effects hand with two active cards changed to Select → none active; Equipment hand changed to Grid → no card in a slot; duplicate slot names → error on `slots`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the hands actions tests — PASS. **Step 5: Commit.**

---

### Task 4: Select, Track and Current effects layouts

**Files:**
- Create: `apps/web/src/components/hands/layouts/select.tsx`, `track.tsx`, `current.tsx`
- Modify: `apps/web/src/components/hands/hand-view.tsx` (choose the layout by `hand.layout`), `hand-card.tsx` (if a control belongs on the card)
- Test: `apps/web/src/components/hands/hand-view.test.tsx` (or a new `active-layouts.test.tsx`)

**Interfaces:**
- Each layout takes `LayoutProps` plus what it needs: `canEdit`, and callbacks wired by `HandView` to the Task 2 actions (`onSelect(idCard, selected)`, `onStep(delta)`), each replacing the hand from the result like the other actions.
- **Select:** a `NativeSelect` labelled "Active card" listing the selectable cards (trackOrder) plus "None"; the active card's `HandCardView` in full under it; the non-selectable cards under "Other cards". With `canEdit` false the select is disabled (the active card still shows).
- **Track:** the active card (or "No active card." when none) between "Previous card" ◀ and "Next card" ▶ icon buttons, disabled where `trackStep` gives null; "n of m" under it; non-selectable cards under "Other cards". With `canEdit` false the buttons are hidden.
- **Current effects:** the active cards as chips (title) at the top, each with "Turn off"; the rest folded under a "Show all" disclosure (open by default when none are active) with "Turn on" per selectable card; non-selectable cards listed there without the toggle. With `canEdit` false no toggles.
- "No selectable cards in this hand." where a layout has nothing to make active.

- [ ] **Step 1: Write the failing component tests** (mock `./actions`): Select — choosing B calls `sa_setCardSelected(idB, true)` and shows B in full; "None" deselects the active card. Track — Next calls `sa_stepTrack(id, 1)`; Previous disabled on the first card; "2 of 3". Current — Turn on calls `sa_setCardSelected(idA, true)`, an active card shows as a chip with Turn off; non-selectable cards have no toggle. `canEdit` false — no select change, no track buttons, no toggles.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the hands component tests; tsc; eslint; `src/test/architecture.test.ts` — PASS. **Step 5: Commit.**

---

### Task 5: Equipment layout, the Slots field, glossary

**Files:**
- Create: `apps/web/src/components/hands/layouts/character.tsx`
- Modify: `apps/web/src/components/hands/hand-view.tsx`, `hand-settings-dialog.tsx`, `GLOSSARY.md`
- Test: `apps/web/src/components/hands/hand-view.test.tsx` (or `equipment.test.tsx`), a settings-dialog test

**Interfaces:**
- **Equipment:** one row per slot in `hand.slots` order — the slot's name and its card's `HandCardView`, or an empty dashed blank; each equipped card has "Unequip" (`sa_setCardSlot(id, null)`); under "Not equipped", the rest, each with an "Equip in…" select of the slots (choosing calls `sa_setCardSlot(id, slot)`; a slot already filled is still offered — the occupant moves to Not equipped). With `canEdit` false no Equip/Unequip.
- **HandSettingsDialog:** when the layout is Equipment, a "Slots" field: the slot names as an ordered list with add (text + "Add slot"), remove, and up/down — model it on `SortTagsField` in `components/decks/deck-form.tsx`; errors on `slots` inline; switching the layout to Equipment with no slots shows the type's defaults once saved (the action fills them).
- **GLOSSARY.md** "Decks and hands": **Active card** (a selectable card turned on in a Select, Track or Current effects hand; at most one in Select and Track), **Select**, **Track**, **Current effects**, **Equipment** (with **Slots** and **Not equipped**) — worded from the spec's Layouts lines in this slice's on-screen words.

- [ ] **Step 1: Write the failing component tests:** Equipment — slots render in order with blanks; "Equip in…" Head calls `sa_setCardSlot(id, "Head")`; Unequip calls `sa_setCardSlot(id, null)`; `canEdit` false shows no Equip/Unequip. Settings — choosing Equipment shows Slots; adding "Belt" and saving sends `slots` with it; a duplicate shows "Each slot needs its own name."
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the hands component tests, `architecture.test.ts`, `guest-gate.test.ts`; tsc; eslint — PASS. **Step 5: Commit.**
