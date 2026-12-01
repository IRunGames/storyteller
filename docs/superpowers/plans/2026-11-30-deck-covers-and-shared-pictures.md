# Deck covers and shared pictures — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deck carries pictures through the picture library like a story or an element, its cover drawn behind its DeckCard and behind the deck in the deck editor; and pictures work on decks that belong to no story (system and catalog decks, and their cards), which slice 1 refused.

**Architecture:** A new `attachment_uses` kind `DECK` makes a deck a picture holder, its cover read by the existing `attachmentUrl`. A *shared* picture is an `attachments` row with no story, used only by holders with no story (a system or catalog deck, or a card of one); `attachment_uses.id_story` becomes nullable and the same-story trigger holds the rule "the file's story is the holder's, none with none". Administrators add shared pictures, by upload or image address only: no story library to pick from and no drawing. The nightly blob sweep keeps a story-less picture while anything uses it.

**Tech Stack:** Postgres + dbmate, Drizzle, Next.js server actions, zod, Chakra UI v3, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` §Schema 10 ("A shared deck's card pictures have no story…"), extended here to the deck itself. The decisions below were taken in conversation on 2026-11-30.

## Global Constraints

- Read `CLAUDE.md`, `apps/web/docs/standards.md`, `db/README.md`. Work in `/Users/gandalf/Dev/irun/storyteller-decks-slice-1` on `decks-slice-2`; commit each task (`🚧 | Deck pictures, Task N: …`); never push.
- A new enum value cannot be used in the transaction that adds it: the `DECK` kind is its own migration. To replace a function with triggers on it, drop those triggers, replace the function with `just function`, then re-attach with `just custom attach_attachment_uses_triggers.sql` — the order `20261124225406…`–`225415` used for `CARD_STOCK`.
- Every action opens with `requireAccount()`; "administrator" is `isAdministrator` / `editableDeck` in `db/story-access.ts`.
- Shared pictures: upload or image address only; never the story library, never drawing (`canAnnotate` off), never `tellPlayers`.

## Calls made in this plan (check these)

1. The deck's pictures are kept in the deck form (Edit deck), under its fields, as a story card's are in the card dialog; a new deck shows them once it is first saved (the dialog stays open, as the card dialog does for a new story card).
2. The deck editor draws the open deck's cover as a banner behind its top rows (deck picker, buttons, description, piles), under the theme's gradient scrim (`CoverBackdrop scrim="gradient"`, as the story page does) — not behind the card table, whose rows would turn hard to read.
3. A DeckCard with a cover draws it full-bleed under the `deep-gradient` scrim, as a StoryCard does; without one it stays the plain tile.
4. Any administrator may add, set as cover, retag or remove a shared picture, not only the one who uploaded it. A shared picture used by nothing is swept like an unclaimed upload.
5. A story's picture never goes on a shared holder, and a shared picture never on a story's holder; the database refuses both.

## Review Focus

1. **A shared deck's picture surviving the nightly sweep** — expected: kept while any holder uses it; swept once nothing does (Task 2 test).
2. **A story's picture sent to a shared deck (or a shared picture to a story's element) by id** — expected: refused by the database, not only hidden by the UI (Task 1 test).
3. **A storyteller adding a picture to a system deck or its card** — expected: refused ("not yours"), nothing written (Task 3 test).
4. **A second administrator removing a picture the first uploaded to a shared deck** — expected: it goes (Task 3 test).
5. **Deleting a deck** — expected: its uses go with it; a story deck's pictures stay in the story's library, a shared deck's become unused and are swept later (Task 1 test).

---

### Task 1: The DECK kind and story-less uses in the database

**Files:**
- Create: `db/custom/add_attachment_uses_deck_kind.sql` (the `_p_set_and_update_table_features('attachment_uses', p_kind_values := ARRAY[…all seven…])` call, modelled on `add_attachment_uses_card_stock_kind.sql`) and its `just custom` migration.
- Create: a `just new allow_shared_attachment_uses` migration: drop the two BEFORE triggers on `attachment_uses`; `ALTER COLUMN id_story DROP NOT NULL` (idempotent).
- Modify: `db/functions/tr_attachment_uses_external_exists.sql` (`WHEN 'DECK' THEN parent_table := 'decks'; parent_key := 'id_deck';`), `db/functions/tr_attachment_uses_same_story.sql`, `db/custom/attach_attachment_uses_triggers.sql` (adds `tr_ad_decks_attachment_uses AFTER DELETE ON decks … ('DECK', 'id_deck')`); `just function` both, then `just custom attach_attachment_uses_triggers.sql`.
- Modify: `apps/web/src/db/schema.ts` (`attachmentUses.idStory` nullable).
- Test: `apps/web/src/db/attachments-shared.test.ts` (new `describeWithDb`).

**Interfaces:**
- Produces: kind `DECK` (external id = `id_deck`); `attachment_uses.id_story` NULL for a shared holder.
- `tr_attachment_uses_same_story` after this task: `DECK` → the deck's `id_story`; `CARD_STOCK` → its deck's `id_story` (the raise goes). Then, with `holder_story` and `file_story`:
  - holder has a story, file has none and **no use on a holder without a story** → claim (`attachments.id_story = holder_story`), as today;
  - holder has a story, file has none but is used by a shared holder → `RAISE EXCEPTION 'A shared picture cannot go on a story''s %.'` (the holder noun);
  - holder has none, file has a story → `RAISE EXCEPTION 'A story''s picture cannot go on a shared deck.'`;
  - both have stories that differ → today's raise; both none, or equal → allowed;
  - `NEW.id_story := holder_story` (NULL for a shared holder).

- [ ] **Step 1: Write the failing DB tests:** a picture with no story used on a system deck (`DECK`) and on a catalog deck's card (`CARD_STOCK`): both uses have `id_story` NULL and the file stays story-less; a story deck's `DECK` use takes the story; a story's file on a system deck → refused with the message above; a shared file (already used by a system deck) on a story's element → refused; deleting the system deck deletes its use and leaves the file; `attachmentUrl("DECK", "decks", "id_deck")` reads the cover.
- [ ] **Step 2: Run** `node --import tsx --import ./src/test/setup.ts --test --test-concurrency=1 src/db/attachments-shared.test.ts` — FAIL.
- [ ] **Step 3: Write the migrations and functions in the order above; `just migrate`; run each new migration's up section a second time to show it is idempotent.**
- [ ] **Step 4: Run** it and `src/components/uploads/actions.test.ts` — PASS.
- [ ] **Step 5: Commit.**

### Task 2: The blob sweep keeps a used shared picture

**Files:**
- Modify: `apps/web/src/app/api/cron/blob-sweep/route.ts` (pass 2 query), `apps/web/src/lib/blob-sweep.ts` if its helper needs the flag
- Test: `route.test.ts` (+ `lib/blob-sweep.test.ts`)

**Interfaces:** pass 2 takes a story-less row only when no `attachment_uses` row points at it (`NOT EXISTS`), still past the grace period.

- [ ] **Step 1: Write the failing test:** a story-less READY attachment past the grace period with a `DECK` use is kept (row and blob); the same without a use is deleted.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit.**

### Task 3: Upload actions for shared holders

**Files:**
- Modify: `apps/web/src/lib/attachments.ts`, `apps/web/src/lib/attachment-schemas.ts`, `apps/web/src/components/uploads/actions.ts`
- Test: `apps/web/src/components/uploads/actions.test.ts`

**Interfaces:**
- `AttachmentKind` and `attachmentKindSchema` gain `"DECK"`; `AttachHolderKind`, `attachHolderKindSchema` and `ATTACH_HOLDER_NOUNS` gain `DECK: "deck"`.
- `HolderAccess` becomes `{ idStory: number | null; refused: null } | { idStory: null; refused: SceneRefusal }` — `idStory: null, refused: null` is a shared holder the caller may change.
- `holderStory`: `DECK` → the deck's story (`ownedStory`) for a story deck, `{ idStory: null, refused: null }` for a system or catalog deck when the caller is an administrator (`editableDeck`), else not-yours; `CARD_STOCK` the same through its deck.
- `sa_createAttachment`, `sa_setAttachmentCover`, `sa_attachAsCover`, `sa_detachFromHolder`, `sa_listAttachments` (holder kinds) accept a shared holder (`idStory` null); none calls `tellPlayers` without a story.
- `sa_setAttachmentTags` and `sa_deleteAttachment` also allow an administrator on a story-less file that a shared holder uses (call 4).

- [ ] **Step 1: Write the failing tests:** an administrator creates a picture on a system deck (no story on the row or the use) and sets it as cover; a storyteller doing the same on that deck, or on a card of it, is refused with nothing written; a storyteller still adds a picture to their story deck's card and to their story deck (`DECK`), taking the story; a second administrator retags and deletes the first's shared picture; a storyteller cannot delete it.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the uploads and annotations tests — PASS. **Step 5: Commit.**

### Task 4: HolderPictures without a story

**Files:**
- Modify: `apps/web/src/components/uploads/holder-pictures.tsx` (+ test)

**Interfaces:** `idStory: number | null` — with null, no "add from the story's library" picker and no drawing whatever `canAnnotate` says; upload, image address, cover and remove as today.

- [ ] **Step 1: Write the failing test:** with `idStory={null}` the library button is absent, the upload control and the cover area are present; with a story nothing changes.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit.**

### Task 5: Deck covers on cards, in the editor and in the forms

**Files:**
- Modify: `apps/web/src/db/decks.ts` (`decksInPlay` adds `coverUrl`), `apps/web/src/components/decks/actions.ts` (`Deck.coverUrl: string | null` from `attachmentUrl("DECK", "decks", "id_deck")` in every deck read), `deck-card.tsx`, `deck-editor.tsx`, `deck-form.tsx`, `card-dialog.tsx` (+ their tests)

**Interfaces:**
- `Deck` gains `coverUrl: string | null`.
- `DeckCard`: with a cover, `<CoverBackdrop url={deck.coverUrl} scrim="deep-gradient" fallback="gray.700" />` under its content (call 3).
- `DeckEditor`: the open deck's cover as a banner behind the rows above the table (call 2), its text white while there is a cover; it updates when the cover changes in the form (`onCoverChange`).
- `DeckForm`: editing a deck shows `<HolderPictures idStory={owner is a story ? its id : null} holder={{ kind: "DECK", idExternal }} headingLevel={3} onCoverChange />`; saving a new deck keeps the dialog open with its pictures (call 1). Only for a deck the viewer may change.
- `CardDialog`: pictures for a card of a shared deck too, with `idStory` null, for administrators (today only a story deck's).

- [ ] **Step 1: Write the failing tests:** a DeckCard with `coverUrl` draws the backdrop (`data-testid` from `CoverBackdrop`), without it none; DeckEditor shows the open deck's cover banner and drops it on a deck without one; Edit deck shows Pictures with the deck as holder and no library for a system deck; New deck stays open after Save with Pictures; the card dialog of a system deck's card shows Pictures.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the deck tests, typecheck, lint — PASS.
- [ ] **Step 5: In the browser (:3001):** add a cover to Basic D&D Spells (upload), see it on the system page's DeckCard and as the editor banner; add a picture to one of its cards; as a storyteller, add a cover to a story deck from its Decks page. **Step 6: Commit.**

### Task 6: Glossary

- [ ] Add to "Decks and hands" in `GLOSSARY.md`: **Deck cover** (the deck's cover picture, behind its card and its editor) and **Shared picture** (a picture of no story, on a system or catalog deck or one of its cards; added by administrators; upload or address only; swept once nothing uses it). Commit.
