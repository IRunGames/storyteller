# Deck designs and story copies — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split decks into application-wide **deck designs** (`deck_stocks` → `card_stocks`) and every story's own **decks** (`decks` → `deck_cards` → dealt `cards`), with systems' sets of designs copied into new stories, versions, per-deck card types, and Update / Take everything from a design.

**Architecture:** Forward dbmate migrations on top of slice 2 rename today's `decks` to `deck_stocks`, create the story-side `decks` and `deck_cards`, re-point `cards` and `hands`, and move card types from systems to decks. One SQL copy function makes a story's copy everywhere (new story, Add a deck, Import, the one-time data move). The app keeps one `DeckEditor` and one set of deck actions, parameterized by a `DeckOwner` (`{ design: true }` or `{ idStory }`) that picks the tables. Update is a pure three-way comparison in `lib/` plus two transactional actions.

**Tech Stack:** Postgres (dbmate, plpgsql) + Drizzle, Next.js server actions, zod, Chakra UI v3 + lucide-react, `node:test` + `expect` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-30-deck-designs-and-story-copies-design.md` (this plan's authority), revising `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` for everything it doesn't mention. Conventions continue from `docs/superpowers/plans/2026-11-30-decks-slice-2-hands.md` and its ledger `.superpowers/sdd/2026-11-30-decks-slice-2-hands/progress.md` (lock-order Rulings 2 and 6).

## Global Constraints

- Read `CLAUDE.md`, `db/README.md`, `apps/web/docs/standards.md`, `GLOSSARY.md` ("Decks and hands"). Work in `/Users/gandalf/Dev/irun/storyteller-decks-slice-1` on branch `decks-designs` (made from `5262c66` with `git switch -c decks-designs`).
- **Never commit, never push, never `git add`** — the user reviews every change before anything is committed. Leave all work uncommitted in the working tree; the controller snapshots trees for reviews.
- Migrations are forward-only and idempotent (`db/README.md` recipes: `just new`, `just custom`, `just function`, `just seed`, `just migrate`); migrations made in the same second collide — give each a distinct version. A trigger function already attached is replaced with `CREATE OR REPLACE` in a `just new` migration. Seeds use negative ids and name their ids in the DELETE. Never touch the production database (NEON PROD).
- psql: `cd db && set -a && . ./.env && set +a && URL="${DATABASE_URL%%\?*}" && PGOPTIONS="-c search_path=irun" /Applications/Postgres.app/Contents/Versions/latest/bin/psql "$URL"`.
- Tests from `apps/web`: `node --import tsx --disable-warning=ExperimentalWarning --experimental-test-module-mocks --import ./src/test/setup.ts --test [--test-concurrency=1] <files>` (write `[` in paths as `[[]`); full suite `npm test`. **Tasks 1–5 change the ground under the app:** each runs the test files it names; `npx tsc --noEmit -p .` and the full suite are green again from Task 6 on, and must be at the end of every later task.
- Every action: `"use server"`, `sa_*`, **`const user = await requireAccount();` (or `requireAdmin()`) as its first statement** (guest-gate test), zod `safeParse`, refusals `{ ok: false, error }`, forms `{ ok: false, errors }`; database refusals read from the Drizzle error's cause (`triggerMessage` / the `refused` test helper), never by matching wrapper text. No action calls another.
- Client components import nothing from `@/db/` (architecture test): re-export types from the actions modules.
- Who: designs, card types of designs and systems' sets → administrators (`requireAdmin()` or `isAdministrator`); a story's decks, their cards and card types, Import / Update → the story's storyteller (`ownedStory`). Anyone signed in may list designs (Add a deck).
- Lock order (slice 2 Rulings 2 and 6, "deck" now meaning a story's deck): deals and card actions: story FOR SHARE → decks FOR SHARE in id order → deck cards / cards FOR UPDATE in id order. **Edits** to a story deck, its cards or card types: story FOR SHARE → the deck FOR UPDATE → then the rows. Design edits lock the design row FOR UPDATE first.
- On-screen words: "Deck designs" (Admin → Decks heading), "Add a deck", "Blank deck", "<System>'s decks", "All designs", "Import", "Update", "Take everything", "Apply", "Copied from <name> v<n>", "· the design is now v<n>", "Copied from a deleted design", "v<n> · edited <date>", "Card types", "Add design", "Remove from set", "New in the design", "Changed in the design", "Removed from the design", "Changed by you as well", "The design changed while you were looking; review it again."
- UI: Chakra UI v3, lucide icons, `IconButtonWithTooltip` for icon buttons, `DeleteButton` for deletes, errors inline, successes silent.

## Calls made in this plan (check these)

1. TypeScript keeps one editor shape for both owners: `DeckOwner = { design: true } | { idStory: number }`; `Deck.idDeck` and `DeckCardData.id` are ids **in the owner's table** (`deck_stocks` / `card_stocks` for a design, `decks` / `deck_cards` for a story). The editor's card type `CardStock` is renamed `DeckCardData` (not `DeckCard`, which stays the name of the deck tile component in `deck-card.tsx`), and `SortableCard.idCardStock` becomes `SortableCard.id`.
2. Card-level actions keep one name each and take the owner: `sa_saveCard(owner, …)`, `sa_deleteCard(owner, id)`, `sa_moveCard(owner, id, ±1)`, `sa_searchCards(owner, idDeck, needle)`; card types move to `components/decks/card-type-actions.ts` keyed by `(owner, idDeck)`. The admin system Card types page and `components/card-types/` go.
3. On the hands side, everything a deck card is called by is `idDeckCard` (`HandCard.id` is the deck card's id, `HandCard.idCard` the dealt card's, as now); pick inputs are `{ idDeckCard, quantity }`.
4. "Once per transaction" for versions is `edited_at <> now()` (`now()` is fixed for a transaction): the first counted change bumps and stamps; later ones in the same transaction see `edited_at = now()` and leave it. A deck created in a transaction is stamped by its insert, so its own cards added in that transaction don't bump it — a fresh copy or a design made with its cards is version 1.
5. Snapshots are `jsonb` objects keyed by the content columns' SQL (snake_case) names (`title`, `description`, `kind`, `tags`, `id_card_type`, `copies`, `counter_max`, `is_selectable`, `face_image_url`, `sort_order`, `rolls`, `properties` for a card; `name`, `description`, `kind`, `spent_returns_directly`, `sort_by_tags`, `sort_tags`, `sort_column`, `sort_descending` for deck settings; `type_title`, `details`, `tags` for a card type), built by one SQL helper per kind so the copy function, the update actions and the tests agree.
6. Writing `source_snapshot` / `deck_stock_version` / `id_card_type_source` alone counts as an edit like any other column (only Update writes them, and Update is an edit).
7. The seed migrations that already ran stay; the rename carries their rows. The seed files in `db/seeds/` are rewritten to the new shape (plus `seed_system_deck_stocks.sql`) for fresh `just seed` runs, without a new seed migration.

## Review Focus

1. **Two copies of one design in a story** — expected: drawing from one never touches the other's copies; each has its own piles (Task 5 test).
2. **A design deleted after stories copied it** — expected: copies keep working and read "Copied from a deleted design"; Update isn't offered (Tasks 3 and 7 tests).
3. **The storyteller removed a card the design later changed** — expected: Update doesn't offer it back (Task 7 test).
4. **Update removing or changing a card that has dealt cards** — expected: removal returns them (the review says how many); a change shows on the dealt cards at once (Task 7 test).
5. **Copying a design with card types** — expected: the copy's cards carry the copy's own card types, never the design's (Task 3 test).

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `db/migrations/*` (new), `db/custom/create_decks_table.sql`, `create_deck_cards_table.sql`, `db/functions/*` (new/replaced), `db/seeds/*` | Tasks 1–3 |
| `apps/web/src/db/schema.ts`, `db/decks-schema.test.ts` | Task 1 |
| `apps/web/src/db/deck-triggers.test.ts` (new, the trigger tests moved out of `decks-schema.test.ts`) | Task 2 |
| `apps/web/src/db/deck-copies.test.ts` (new) | Task 3 |
| `apps/web/src/lib/deck-schemas.ts`, `lib/decks.ts`, `db/decks.ts`, `db/story-access.ts`, `components/decks/actions.ts`, `components/decks/card-type-actions.ts` (new), `components/decks/system-set-actions.ts` (new), `components/stories/actions.ts` (+ tests) | Task 4 |
| `apps/web/src/db/hands.ts`, `lib/hands.ts`, `lib/hand-schemas.ts`, `components/hands/actions.ts`, `components/uploads/actions.ts`, `lib/attachments.ts`, `lib/attachment-schemas.ts` (+ tests) | Task 5 |
| `components/decks/*.tsx`, `components/hands/*.tsx`, `app/(app)/(nav)/admin/decks`, `admin/systems/[id]`, `stories/[id]/decks`, `stories/story-form.tsx`, `lib/story-system-losses.ts` | Task 6 |
| `apps/web/src/lib/deck-update.ts` (new), `components/decks/update-actions.ts` (new) (+ tests) | Task 7 |
| `components/decks/update-deck-dialog.tsx`, `components/decks/system-decks-section.tsx` (new), `stories/[id]/edit/page.tsx`, `GLOSSARY.md` | Task 8 |

---

### Task 1: The new shape — designs, story decks, deck cards, card types, sets

**Files:**
- Create: migrations (distinct versions, in this order), `db/custom/create_decks_table.sql`, `db/custom/create_deck_cards_table.sql`, `db/seeds/seed_deck_stocks.sql`, `db/seeds/seed_system_deck_stocks.sql`
- Modify: `db/seeds/seed_card_stocks.sql`, `db/seeds/seed_s_card_types.sql` (delete `db/seeds/seed_decks.sql`), `apps/web/src/db/schema.ts`
- Test: `apps/web/src/db/decks-schema.test.ts` (rewritten)

**Interfaces:**
- Produces (database), each step its own migration:
  1. `rename_decks_to_deck_stocks` — by the recipe in `20261124221704_rename_cards_to_card_stocks.sql`: table, `id_deck` → `id_deck_stock`, identity/sequence, PK/FK/index names, enum `decks_kind` → `deck_stocks_kind`, `_tables` row, `CALL _p_update_tables()`; **first** inserts `system_deck_stocks` rows from the old `id_system` (table created in this migration: `id_system` FK systems ON DELETE CASCADE, `id_deck_stock` FK deck_stocks ON DELETE CASCADE, PK `(id_system, id_deck_stock)`, `sort_order integer`, timestamps + user ids via the procedure), then drops `id_system`, `id_story`, their FKs and the owner CHECK; adds `version integer NOT NULL DEFAULT 1 CHECK (version > 0)`, `edited_at timestamptz NOT NULL DEFAULT now()`.
  2. `point_card_stocks_at_deck_stocks` — `card_stocks.id_deck` → `id_deck_stock` (FK ON DELETE CASCADE, index renamed); `added_in_version integer NOT NULL DEFAULT 1`.
  3. `drop_tr_stories_system_changed` — the trigger and its function.
  4. custom `create_decks_table.sql` — the story's decks (spec Schema 5) + `source_snapshot jsonb`; kind enum `decks_kind` (STANDARD / SUPPLY, default STANDARD, NOT NULL) via `p_kind_values`; features timestamps, user ids, activity log.
  5. custom `create_deck_cards_table.sql` — spec Schema 6 (`id_card_stock integer` NULL, **no FK**) + `source_snapshot jsonb`; tags, kind (`deck_cards_kind`: STATIC / SPENDABLE / TAPPABLE, default STATIC, NOT NULL) and search fields through the procedure exactly as `card_stocks` got them; `properties` CHECK it's an object; index on `(id_deck)`.
  6. `reshape_s_card_types_owners` — drop `id_system` (+FK, UNIQUE `(id_system, type_title)`), add `id_deck_stock` FK deck_stocks ON DELETE CASCADE, `id_deck` FK decks ON DELETE CASCADE, CHECK `num_nonnulls(id_deck_stock, id_deck) = 1`, UNIQUE `(id_deck_stock, type_title)`, UNIQUE `(id_deck, type_title)`, `added_in_version integer NOT NULL DEFAULT 1`, `id_card_type_source integer`, `source_snapshot jsonb`. Moves existing types first (spec Schema 4: to the design whose cards carry them; one carried by several designs duplicated per design with those designs' cards re-pointed; one no card carries copied to each design of its system's set, dropped if none).
  7. `point_cards_and_hands_at_story_decks` — `cards.id_card_stock` → `id_deck_card` (FK deck_cards ON DELETE CASCADE, index `(id_deck_card)`); `hands.id_deck` FK re-pointed to `decks` ON DELETE SET NULL. (Both tables are empty everywhere — spec Schema 10; no guard.)
- Produces (Drizzle, `schema.ts`): `deckStocks`, `cardStocks` (`idDeckStock`, `addedInVersion`), `systemDeckStocks`, `decks` (new shape), `deckCards`, `cards` (`idDeckCard`), `hands` (FK target), `sCardTypes` (`idDeckStock`, `idDeck`, `addedInVersion`, `idCardTypeSource`, `sourceSnapshot`), with relations; enums `deckStocksKind`, `decksKind`, `deckCardsKind`.
- Seeds: `seed_deck_stocks.sql` (Basic D&D Spells, id −1), `seed_card_stocks.sql` (`id_deck_stock`), `seed_s_card_types.sql` (`id_deck_stock = -1`), `seed_system_deck_stocks.sql` (−122 ↔ −1).

- [ ] **Step 1: Write the failing schema tests** in `decks-schema.test.ts` (keep its write-and-read-back style): a design, a card stock, a design card type, a set row, a story deck, a deck card, a deck card type and a dealt card written with required columns only read back with the declared defaults (`version` 1, `edited_at` set, `kind` STANDARD / STATIC, `tags` `[]`, `added_in_version` 1); `s_card_types` with both or neither owner → refused by the CHECK; two types of one title on one deck → refused, on two decks → fine; the seeded design −1 has 201 card stocks, 3 card types and the set row (−122, −1); `decks` and `deck_cards` rows in `_tables` with their kinds and `needs_tags`; no `id_system` column on `deck_stocks` or `s_card_types`; no `tr_stories_system_changed`.
- [ ] **Step 2: Run** `src/db/decks-schema.test.ts` — FAIL.
- [ ] **Step 3: Implement** the seven migrations, the Drizzle tables and the seed files; `just migrate`; prove each migration idempotent by running its up section a second time in psql.
- [ ] **Step 4: Run** `src/db/decks-schema.test.ts` — PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 2: Database rules for the new shape

**Files:**
- Create: `db/functions/tr_deck_cards_rules.sql`, `tr_s_card_types_rules.sql`; migrations replacing / attaching triggers
- Modify: `db/functions/tr_card_stocks_rules.sql`, `tr_cards_within_copies.sql`, `tr_cards_in_play.sql`, `tr_hands_same_story.sql`, `tr_attachment_uses_external_exists.sql`, `tr_attachment_uses_same_story.sql`, `db/custom/attach_attachment_uses_triggers.sql` (via new migrations)
- Test: `apps/web/src/db/deck-triggers.test.ts` (new; move the trigger cases out of `decks-schema.test.ts`, keep `refused` and `attemptWhileHeld`)

**Interfaces:**
- `tr_card_stocks_rules` (design card): Standard design → `copies` NULL; `id_card_type`, if set, is one of the card's design's types ("That card type belongs to another deck.").
- `tr_deck_cards_rules` (story deck card, BEFORE INSERT/UPDATE): Standard deck → `copies` NULL; Supply copies below the cards out → "% copies of "%" are out; copies cannot go below that."; card type one of the deck's ("That card type belongs to another deck.").
- `tr_s_card_types_rules` (BEFORE UPDATE): a change of `id_deck_stock` or `id_deck` is refused ("A card type stays with its deck."); the rest is the Task 1 CHECK and UNIQUEs.
- `tr_cards_within_copies`: lock the deck card FOR UPDATE; Standard → 1, Supply → `copies` (NULL unlimited); count every card of that deck card ("No copies of "%" are left in the deck.").
- `tr_cards_in_play`: lock story FOR SHARE, the deck FOR SHARE; the deck card's deck's story is the card's story ("That deck is not in play in this story."); hand rules unchanged (same story, slot one of the hand's, selection only on a selectable deck card, leaving a hand clears slot and selection).
- `tr_hands_same_story`: owner rule unchanged; home deck, if set, belongs to the hand's story ("That deck is not in play in this story.").
- Attachments: kind `DECK_CARD` (own migration for the enum value, then the branches): exists → `deck_cards`; same story → the deck's story; delete-for-parent trigger on `deck_cards`. `CARD_STOCK` same-story branch: a design card has no story → keep refusing ("Pictures on a deck design's cards are not supported yet.").

- [ ] **Step 1: Write the failing DB tests:** standard deck card can't be dealt twice in its story (incl. two concurrent deals with `attemptWhileHeld`); supply caps and unlimited; two copies of one design in one story each deal their own card once (Review Focus 1); a card of another story's deck refused; hand's home deck of another story refused; supply copies below the cards out refused; a card type of another deck refused on a deck card and on a card stock; a Standard deck card's copies saved as NULL; a `DECK_CARD` picture of the deck's story accepted, of another story refused; deleting a deck card deletes its picture uses; leaving a hand clears slot and selection.
- [ ] **Step 2: Run** `src/db/deck-triggers.test.ts` (`--test-concurrency=1`) — FAIL.
- [ ] **Step 3: Implement** (`just function` for new functions, `just new` with `CREATE OR REPLACE` for attached ones; `just migrate`).
- [ ] **Step 4: Run** `src/db/deck-triggers.test.ts` and `src/db/decks-schema.test.ts` — PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 3: Versions, the copy function, and copying sets into existing stories

**Files:**
- Create: `db/functions/tr_deck_version.sql` (both families), `db/functions/deck_snapshots.sql` (`card_snapshot`, `deck_settings_snapshot`, `card_type_snapshot`), `db/functions/instantiate_deck_stock.sql`; migrations attaching them; a last migration `copy_system_sets_into_stories`
- Test: `apps/web/src/db/deck-copies.test.ts`

**Interfaces:**
- Version (call 4): on `deck_stocks` / `decks` BEFORE UPDATE when a content column changed (settings, name, description, kind; not `version`, `edited_at`, `updated_at`, `activity_log`, `id_updated_by_user`) and `OLD.edited_at <> now()` → `version + 1`, `edited_at = now()`. AFTER INSERT/UPDATE/DELETE on `card_stocks`, `deck_cards` and `s_card_types` → the same on the owning deck when its `edited_at <> now()`. BEFORE INSERT on `card_stocks` and a design's `s_card_types` → `added_in_version` = the design's version after that bump (read after bumping).
- `card_snapshot(card_stocks | deck_cards row) → jsonb`, `deck_settings_snapshot(row) → jsonb`, `card_type_snapshot(row) → jsonb` — call 5's keys.
- `instantiate_deck_stock(p_id_deck_stock integer, p_id_story integer, p_id_user uuid DEFAULT NULL) RETURNS integer` — locks the design FOR SHARE; inserts `decks` (settings, `id_deck_stock`, `deck_stock_version` = design version, `source_snapshot`), its card types (map old → new; `id_card_type_source`, `source_snapshot`), its cards (type via the map, `id_card_stock`, `source_snapshot`); returns the new `id_deck`. Version 1 (call 4).
- `copy_system_sets_into_stories` migration: `instantiate_deck_stock` for each `(story, design)` where the story's system has the design in its set; idempotent (skips a story already holding a copy of that design).

- [ ] **Step 1: Write the failing DB tests:** editing a design card raises the design's version by 1 and sets `edited_at`; adding 20 cards in one transaction raises it by 1; a design made with its cards in one transaction is version 1; renaming a card type counts; dealing / tapping / drawing a story deck's card doesn't change its version; a new card's `added_in_version` is the design's new version; the copy has the design's settings, 3 card types and 201 cards with its own type ids (Review Focus 5), `deck_stock_version` = the design's, version 1, snapshots equal `card_snapshot`, `deck_settings_snapshot` and `card_type_snapshot` of the source rows; editing the design afterwards changes nothing in the copy (spec anti-goal); deleting the design leaves the copy with `id_deck_stock` NULL and its cards (Review Focus 2); the migration's statement run twice copies once; the local Basic D&D story (if any) holds one copy of −1.
- [ ] **Step 2: Run** `src/db/deck-copies.test.ts` (`--test-concurrency=1`) — FAIL.
- [ ] **Step 3: Implement; `just migrate`.**
- [ ] **Step 4: Run** it with `deck-triggers.test.ts` and `decks-schema.test.ts` — PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 4: Server — decks, cards, card types and sets for both owners; new stories get their copies

**Files:**
- Modify: `apps/web/src/lib/deck-schemas.ts`, `lib/decks.ts`, `db/decks.ts`, `db/story-access.ts`, `components/decks/actions.ts`, `components/stories/actions.ts`
- Create: `components/decks/card-type-actions.ts`, `components/decks/system-set-actions.ts`
- Delete: `components/card-types/` (actions + test)
- Test: `components/decks/actions.test.ts`, `components/decks/card-type-actions.test.ts`, `components/decks/system-set-actions.test.ts`, `lib/decks.test.ts`, `lib/deck-schemas.test.ts`, `components/stories/actions.test.ts`, `src/test/guest-gate.test.ts`

**Interfaces:**
- `DeckOwner = { design: true } | { idStory: number }`, `deckOwnerSchema`, `sameDeckOwner` (call 1). `SortableCard.id` replaces `idCardStock`.
- `db/decks.ts`: `deckTables(owner)` → the Drizzle tables and columns for that owner (decks / cards / card-type owner column / attachment kind `CARD_STOCK` or `DECK_CARD`); `DeckCardData` (was `CardStock`: `id`, `idDeck`, content fields, `cardTypeTitle`, `coverUrl`, `properties`); `readDecks(owner)`, `readDeckCards(owner, idDeck)`.
- `db/story-access.ts`: `editableDeck(user, owner, idDeck): Promise<{ idDeck: number; owner: DeckOwner } | null>` (design → administrator; story deck → its storyteller); `canEditDecksOf(user, owner)`.
- `components/decks/actions.ts`:
  - `Deck` = `{ idDeck, owner, name, description, kind, spentReturnsDirectly, order, version, editedAt: Date, source: { idDeckStock: number | null; name: string | null; copiedVersion: number; currentVersion: number | null } | null, cardCount, cardTypeCounts, canEdit }` (`source` null for a design or a blank story deck; `idDeckStock` / `name` / `currentVersion` null once the design is deleted).
  - `sa_listDecks(owner)`, `sa_getDeck(owner, idDeck) → { deck, cards: DeckCardData[], cardTypes: CardType[] } | null`, `sa_searchCards(owner, idDeck, needle)`, `sa_saveDeck({ owner, idDeck? } & DeckFields)`, `sa_deleteDeck(owner, idDeck)`, `sa_cardsOut(owner, idDeck)` (0 for a design), `sa_saveCard(owner, { idDeck, id? } & CardFields)`, `sa_deleteCard(owner, id)`, `sa_cardsOutOfCard(owner, id)` (was `sa_cardStockCardsOut`), `sa_moveCard(owner, id, delta)`; piles actions unchanged in name, story decks only (Task 5 re-points them).
  - `sa_listDesigns() → DesignChoice[]` (`{ idDeckStock, name, version, cardCount, systemIds: number[] }`) for anyone signed in; `sa_addDeck(idStory, idDeckStock | null) → { ok: true; idDeck } | { ok: false; error }` (null → blank deck "New deck"; else `instantiate_deck_stock`).
  - `moveTo` and the systems field go from `sa_saveDeck` (designs belong to no system).
- `card-type-actions.ts`: `CardType = { idCardType, typeTitle, details, tags, cardCount }`; `sa_listCardTypes(owner, idDeck)`, `sa_saveCardType(owner, { idDeck, idCardType? } & CardTypeFields)`, `sa_deleteCardType(owner, idCardType)` (cards keep going, type cleared — FK SET NULL).
- `system-set-actions.ts` (admin): `sa_listSystemSet(idSystem) → Deck[]` (the designs in the set, by `sort_order` then name), `sa_addToSystemSet(idSystem, idDeckStock)`, `sa_removeFromSystemSet(idSystem, idDeckStock)`.
- `sa_createStory`: after inserting the story, `instantiate_deck_stock(id, story, user)` for each design in the chosen system's set, in the same transaction. `sa_getStorySystemLosses` drops the deck part (`storySystemLosses` and its deck counts go); `admin/systems/actions.ts` `deckCount` counts the set.

- [ ] **Step 1: Write the failing tests:** designs listed / edited by an administrator only, a storyteller's `sa_saveDeck({ design: true }, …)` refused; a story's decks edited by its storyteller only; `sa_addDeck` blank and from a design (the copy's `source` reads the design's name and both versions); a deck's version shows its edits (one bump per save); `sa_listDecks({ idStory })` after the design was edited reads `currentVersion` > `copiedVersion`; card types per deck (save, rename, delete clears the cards' type, a type of another deck refused on a card); the system set add / remove (administrator only; removing leaves copies); a new story of Basic D&D-like test system with a 2-design set holds 2 copies, a story with no system none; `sortCards` ties by `id`; guest gate covers the new actions.
- [ ] **Step 2: Run** those files — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them — PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 5: Server — hands, dealing and piles on story decks; deck card pictures

**Files:**
- Modify: `apps/web/src/db/hands.ts`, `lib/hands.ts`, `lib/hand-schemas.ts`, `components/hands/actions.ts`, `components/decks/actions.ts` (piles: `sa_getDeckPiles`, `sa_shuffleDiscardIn`, `sa_resetDeck`), `components/uploads/actions.ts`, `lib/attachments.ts`, `lib/attachment-schemas.ts`, `db/story-access.ts` (a deck card's owner check)
- Test: `db/hands.test.ts`, `lib/hands.test.ts`, `lib/hand-schemas.test.ts`, `components/hands/actions.test.ts`, `components/decks/actions.test.ts` (piles), `components/uploads/actions.test.ts`

**Interfaces:**
- `HandCard = DeckCardData & { idCard; isTapped; counter }` (Task 4's `DeckCardData`, id = `id_deck_card`); `Hand.decks` / `HandDeck` are the story's decks; `stocksLeft` → `deckCardsLeft(idStory, idDeck)`; `pickSchema` items `{ idDeckCard, quantity }` (call 3).
- Lock helpers (`lockForDeal`, `lockHandForWrite`, `cardAction`) take `decks` and `deck_cards` where they took `decks` and `card_stocks`; the "in play" checks become "the story's own".
- Uploads: holder kind `DECK_CARD` (`AttachHolderKind`, `ATTACH_HOLDER_NOUNS.DECK_CARD = "card"`, schemas); `holderStory` → the deck card's deck's story via `ownedStory`; `CARD_STOCK` stays refused (designs' cards take face image addresses).

- [ ] **Step 1: Port the failing tests** to story decks and deck cards (fixtures make a story deck with deck cards instead of a story-owned `decks` row with card stocks); add: two copies of one design in one story — drawing from copy A never deals copy B's cards and each has its own piles (Review Focus 1); Pick from copy B's discard pile; a `DECK_CARD` picture attached by the storyteller, refused for another storyteller.
- [ ] **Step 2: Run** those files — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them — PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 6: UI — one editor for designs and story decks, Admin → Decks, a system's set, the story's Decks page

**Files:**
- Modify: `components/decks/deck-editor.tsx`, `deck-form.tsx`, `card-dialog.tsx`, `deck-card.tsx`, `card-face.tsx`, `deck-piles.tsx`, `components/hands/*.tsx` (renames from Tasks 4–5), `app/(app)/(nav)/admin/decks/page.tsx`, `admin/systems/[id]/page.tsx`, `admin/systems/[id]/system-decks-card.tsx`, `admin/systems/systems-admin.tsx`, `stories/[id]/decks/page.tsx`, `stories/story-form.tsx`, `stories/[id]/edit/page.tsx`
- Create: `components/decks/card-types-section.tsx` (from `admin/systems/[id]/card-types/card-types-editor.tsx`, keyed by `(owner, idDeck)`), `components/decks/add-deck-dialog.tsx`, `admin/systems/[id]/add-design-dialog.tsx`
- Delete: `admin/systems/[id]/decks/`, `admin/systems/[id]/card-types/`, `lib/story-system-losses.ts` (+ tests), the story form's deck-loss sentences
- Test: the matching `*.test.tsx`; `src/test/architecture.test.ts`, `src/test/guest-gate.test.ts`

**Interfaces:**
- `DeckEditor({ owner, decks, initialDeckId })` — no `readOnlyDecks`, `systems`, `decksHeading`; the deck picker, form and card table as now; under the deck form a **Card types** section (`CardTypesSection`); the card dialog's type picker lists the deck's types; the open deck shows "v<n> · edited <date>" and, for a copy, "Copied from <name> v<n>" + "· the design is now v<m>" when `currentVersion > copiedVersion` (or "Copied from a deleted design"). The Update link on that line is added in Task 8.
- `DeckCard` (`deck-card.tsx`, the component) shows the version line too.
- Admin → Decks: heading "Deck designs"; `DeckEditor({ owner: { design: true } })`; each design's systems listed under its name ("In Basic D&D's set").
- Admin system page: `SystemDecksCard({ idSystem, decks })` lists the set (DeckCard grid linking to `/admin/decks?deck=<id>`), with **Add design** (`AddDesignDialog`: designs not in the set) and, per design, **Remove from set** (`DeleteButton`-style confirm: "Stories that copied it keep their copies."). The systems table's deck count is the set's size; the card-types count and link go.
- Story Decks page: the story's decks only, `DeckEditor({ owner: { idStory } })` with **Add a deck** beside the picker → `AddDeckDialog({ idStory, systemLabel, designs })`: "Blank deck", then "<System>'s decks" (the system's set), then "All designs" (the rest), each "name · v<n> · <count> cards"; choosing calls `sa_addDeck` and opens the new deck. Piles per deck as now.
- Story form: no deck-loss warning.

- [ ] **Step 1: Write the failing component tests:** editor in design mode shows Card types and no piles; story mode shows piles; a copy shows "Copied from Basic D&D Spells v3 · the design is now v5"; a deleted design's copy shows "Copied from a deleted design"; Add a deck lists the system's set first and calls `sa_addDeck(idStory, id)`; Blank deck calls `sa_addDeck(idStory, null)`; the system card's Add design / Remove from set call their actions; the card dialog's types come from the deck.
- [ ] **Step 2: Run** them — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx tsc --noEmit -p .`, `npx eslint src`, and `npm test` — all green.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 7: Update and Take everything — comparison and actions

**Files:**
- Create: `apps/web/src/lib/deck-update.ts`, `components/decks/update-actions.ts`
- Test: `lib/deck-update.test.ts`, `components/decks/update-actions.test.ts`

**Interfaces:**
- `lib/deck-update.ts` (pure):
  - `type Snapshot = Record<string, unknown>`;
  - `type UpdateItem = { key: string; group: "settings" | "cardType" | "newCard" | "changedCard" | "removedCard"; title: string; cardTypeTitle: string | null; ticked: boolean; changedByYou: boolean; fields: { field: string; designThen: unknown; designNow: unknown; yours: unknown }[]; dealt: number }` — `key` is `"settings"`, `"type:<sourceId>"` or `"card:<sourceId>"`.
  - `deckUpdateItems(copy: CopyState, design: DesignState): UpdateItem[]`, where `CopyState` = the copy's `deck_stock_version`, settings + snapshot, card types and cards (each with `sourceId`, current content, `snapshot`, `dealt`), and `DesignState` = the design's version, settings, card types and cards (each with `id`, content, `addedInVersion`). Rules exactly as the spec's Domain "Update": new (added after `deck_stock_version`, not in the copy) ticked; changed (design ≠ snapshot) ticked unless the copy ≠ snapshot (`changedByYou`, unticked); removed (copy's `sourceId` not in the design) ticked unless changed by you; not offered: only-yours changes, design cards the copy dropped (`addedInVersion ≤ deck_stock_version` and absent), the story's own cards (no `sourceId`). Card type inside a card compared through the copy type's `id_card_type_source`. Order: settings, card types, new cards (by card type title then title), changed, removed.
- `update-actions.ts` (storyteller of the copy's story):
  - `sa_getDeckUpdate(idDeck) → { designVersion: number; items: UpdateItem[]; replaceLosses: { overwritten: number; restored: number; ownCards: number; dealtReturned: number } } | null` (null when not theirs or the design is gone);
  - `sa_updateDeckFromDesign(idDeck, designVersion, takeKeys: string[]) → { ok: true; deck: Deck } | { ok: false; error }`;
  - `sa_replaceDeckFromDesign(idDeck, designVersion) → same`.
  - Both: lock story FOR SHARE → the deck FOR UPDATE → the design FOR SHARE; refuse "The design changed while you were looking; review it again." when the design's version ≠ `designVersion`; apply (new → insert from the design with snapshot; changed → overwrite content + snapshot; removed → delete the deck card; settings / card types likewise); set every offered-but-skipped item's snapshot to the design's current content; set `deck_stock_version`. A database refusal (kind change with cards out, copies below cards out) → `{ ok: false, error }` and nothing applied. Replace = every item taken, plus the story's own cards deleted and dropped design cards re-added.

- [ ] **Step 1: Write the failing tests.** Pure: the class-deck case — a copy cut to Cleric spells; the design adds 4 spells (2 Cleric, 2 Magic User) and rewords Cure Light Wounds → 4 new items ticked grouped by type, 1 changed ticked; the Magic User spells the copy had dropped before aren't offered; the copy also reworded Cure Light Wounds → `changedByYou`, unticked; the storyteller removed Bless and the design later changed Bless → not offered (Review Focus 3); a design card removed that the copy kept unchanged → removed, ticked; changed by you → unticked; a story-own card → never an item; settings changed in the design only → ticked with the fields. Actions: apply a subset; the copy's `deck_stock_version` becomes the design's; a skipped item isn't offered by the next `sa_getDeckUpdate` until the design changes it again; removing a card with 2 dealt returns them and `dealt` said 2; changing a dealt card's text shows on the dealt card (Review Focus 4); a stale `designVersion` refused, nothing changed; Replace makes the copy's cards equal the design's (own cards gone, dropped cards back) and reports the losses beforehand; a deleted design → `sa_getDeckUpdate` null (Review Focus 2); another storyteller → refused.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** them and `guest-gate.test.ts` — PASS; tsc clean.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 8: Update dialog, the Edit story system decks section, glossary

**Files:**
- Create: `components/decks/update-deck-dialog.tsx`, `components/decks/system-decks-section.tsx`
- Modify: `components/decks/deck-editor.tsx` (Update on the "Copied from" line), `app/(app)/(nav)/stories/[id]/edit/page.tsx`, `components/stories/actions.ts` (a `sa_getStorySystemDecks(idStory)` read), `GLOSSARY.md`
- Test: `components/decks/update-deck-dialog.test.tsx`, `components/decks/system-decks-section.test.tsx`

**Interfaces:**
- `sa_getStorySystemDecks(idStory) → { systemLabel: string | null; designs: { design: DesignChoice; copies: { idDeck: number; name: string; copiedVersion: number }[] }[] } | null` (storyteller only).
- `SystemDecksSection({ idStory, data })` on the Edit story page under the form: heading "<System>'s decks"; per design "name · v<n> · <count> cards", its copies ("Cleric spells · copied from v3") each with **Update** when `copiedVersion < version`, and **Import** (`sa_addDeck`); "This story has no system." / "<System> comes with no decks."
- `UpdateDeckDialog({ idDeck, onDone })`: loads `sa_getDeckUpdate`; groups "Deck settings", "Card types", "New in the design" (sub-grouped by card type, a tick per group), "Changed in the design", "Removed from the design"; each item a checkbox with its default, "Changed by you as well" badge, the differing fields (design then → design now, yours when different), "returns N dealt cards" where `dealt > 0`; **Apply** → `sa_updateDeckFromDesign(idDeck, designVersion, ticked keys)`; **Take everything** → a confirm naming `replaceLosses` → `sa_replaceDeckFromDesign`; errors inline; nothing to take → "The design has nothing new for this deck."
- `GLOSSARY.md` "Decks and hands": replace System deck / Catalog deck / Story deck / shared decks / decks in play with **Deck design**, **Card stock**, **A system's decks**, **Deck**, **Deck card**, **Card**, **Card type** (per deck), **Version**, **Last edited**, **Update**, **Take everything** — the spec's Domain wording.

- [ ] **Step 1: Write the failing component tests** (mock the actions): the dialog shows the groups with default ticks, a group tick toggles its cards, Apply sends only ticked keys, Take everything confirms with the counts then calls replace, a stale-version error shows inline; the section lists designs with copies, Update only on a copy behind its design, Import calls `sa_addDeck`, the no-system and empty-set messages; the editor's "Copied from" line opens the dialog.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npx tsc --noEmit -p .`, `npx eslint src`, `npm test` — all green.
- [ ] **Step 5: Leave uncommitted.**
