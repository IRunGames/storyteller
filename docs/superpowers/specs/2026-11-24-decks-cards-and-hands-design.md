# Decks, cards and hands — design

Repo: `/Users/gandalf/Dev/irun/storyteller` (Next.js app `apps/web`, Postgres via dbmate in `db/`).
On approval, this design is first saved to
`docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` (not committed unless
asked), then turned into task-level steps with superpowers:writing-plans and built slice by
slice, tests first.

## Context

The storyteller wants cards at the table: decks of cards, and hands of cards held by
elements, which the storyteller deals, spends, taps, selects and rolls during play. The
foundation migration left `decks`, `cards`, `hands`, `deck_stocks`, `s_card_types` and
`s_hand_types` behind. All are empty except `s_hand_types`, whose 8 layout rows exist in
the local database but are seeded by no migration. The app never uses any of them, and they
predate today's conventions (`hands.id_character` points at a dropped table). This work
makes them real, keeping the legacy pieces the user wants: `is_selectable`,
`face_image_url`, `s_hand_types` and `s_card_types`.

**Goals**
- A deck is owned by a **system** (every story of the system plays with it), a **story**,
  or neither: a **catalog deck** any story plays with. Every card design belongs to exactly
  one deck.
- Each story keeps its own piles of a shared deck: what one story deals never leaves
  another story's deck.
- Two deck kinds now, more later: **Standard** (one of each card) and **Supply** (x copies of
  each card, blank = unlimited).
- Cards carry title, text, tags, a card type (per-system category),
  pictures or a face image address, a counter, dice rolls that may add a stat, and may be
  **selectable** (can be the active card in a hand).
- Each card's **kind** is **static**, **spendable** or **tappable** (the `kind` column, through
  `_tables` and the procedure). Whether a card is drawn as text or as a picture is worked
  out by the front end from what it carries; nothing stores it.
- A hand belongs to exactly one of: an element (follows it into every scene), a scene
  element (one copy's own hand in one scene — "Goblin 1" and "Goblin 2" each draw and
  spend separately), or a story player (schema only, for players' own decks later). A hand
  usually draws from one deck but may hold cards of any deck in play.
- Every hand has one of the eight layouts in `s_hand_types`, all built now.
- Cards reach a hand by **blind draw** (from either deck kind) or by **picking** a chosen set.
- Each deck says how its cards sort — an ordered list of tags and a sorting column — and
  every list of its cards (deck editor, Pick, hands) follows it.
- `card_stocks` gets its tags and its kind the standard way, registered in `_tables` and
  added by `_p_set_and_update_table_features`.

**Non-goals (this round)**: players seeing or acting on hands; players' own decks;
purchasable decks; copying a shared deck into a story to change it; a story opting in or
out of catalog decks; deck back pictures; a stored deck order (peek / put on top or bottom);
realtime updates of hands.

**Anti-goals**: a card dealt twice from a standard deck in one story, or more copies out
than a supply holds; one story's deals showing up in another's; "tapped" on a card blurring
with the scene element's TAPPED status.

## Approaches (user picked the first, in their own words)

1. **Stock + dealt cards** *(chosen)*: rename `cards` → `card_stocks` (the cards a deck can
   deal) and make a new `cards` table holding only the physical cards that have left their
   deck, each in one story. What is still in the deck is worked out per story: copies −
   cards out in that story. No order is stored, so a blind draw is a random pick.
2. Copy rows with positions: one row per physical copy wherever it is, incl. the draw
   pile; supports a real deck order, but every story would need its own full set of rows
   for a shared deck, and unlimited supplies need special handling.
3. JSON piles on deck and hand rows: fewer tables, but integrity and concurrent draws fall
   to app code, against the rest of the schema.

`deck_stocks` (a lone `id_stock` column, referenced by nothing) is dropped: ownership —
system, story or catalog — lives on `decks`; a card library shared across decks or
purchasable decks would each want a table designed for it, not this one.

## Domain (goes into GLOSSARY.md under a new "Decks and hands" section)

- **Deck**: a named set of card stocks; kind STANDARD or SUPPLY; owned by a system, a story,
  or neither.
- **System deck**: a system's deck, kept by administrators under Admin → Systems beside the
  template. **Catalog deck**: a deck of no system and no story, kept by administrators
  under Admin → Decks. **Story deck**: a story's own deck, kept by its storyteller. Shared
  decks (system and catalog) are read-only to storytellers, live (an admin's edit reaches
  every story at once), and each story keeps its own piles of them.
- **Decks in play** (for a story): its own decks, its system's decks, and every catalog deck.
- **Card stock**: one card a deck can deal (row of `card_stocks`); shown on screen as a
  "card". Copies: 1 for a standard deck; N or blank (unlimited) for a supply.
- **Card type**: a per-system category of card (`s_card_types`: Spell, Psionic, Item…),
  kept by administrators on the system; a card of a system deck or of a story deck may
  carry one of its system's types; a catalog deck's cards carry none.
- **Kind**: Static, Spendable or Tappable — what using the card does (`card_stocks.kind`).
- **Face**: worked out on the front end, nothing stored. A card with a picture — its
  uploaded cover, else its **face image** address (`face_image_url`, an external picture)
  — shows it, with its title and text when it has them; a card with no picture shows its
  text face.
- **Selectable**: a card that may be the **active** card in a hand (`is_selectable` on the
  stock; `cards.is_selected` on the dealt card). Used by the select, track and current
  layouts.
- **Card**: one dealt copy of a stock in one story (row of `cards`), in a hand, or in its
  deck's **discard pile** for that story when it has no hand. Deleting the row puts the copy
  back in the deck.
- **In deck**: per stock and story, copies − cards out in that story (hands + discard);
  unlimited never runs out.
- **Hand**: cards held by one **owner** — an element (in every scene), a scene element (that
  copy, in that scene; its cards go back to their decks if the link is deleted), or later a
  story player. Has a **home deck** its Draw button draws from, may hold cards of any deck
  in play, and has a **layout** (its hand type). A scene element's hands are made on
  demand, not copied from the element's.
- **Layouts** (`s_hand_types`, identified by `type_title`):
  - **grid**: wrapping grid of cards (default).
  - **block**: one horizontal row, scrolls sideways.
  - **block-vertical**: one column.
  - **stack**: a pile showing its top card; opens to show all and closes back; open/closed
    kept on the hand (`hand_state`, from the type's `states`).
  - **select**: a dropdown of the hand's selectable cards; the one chosen is the active
    card, shown in full under it.
  - **track**: the cards in card order, one showing, with ◀ ▶ moving the active card along
    (like a rack stat).
  - **current**: current effects — selectable cards toggled on/off; active ones as chips at
    the top, the rest folded below.
  - **character**: equipment slots — the hand's named **slots** (Head, Body, Main hand, Off
    hand…) each hold at most one card; empty slots show as blanks, cards in no slot are
    listed under "Not equipped".
  In select and track at most one card is active; in current any number.
- **Draw**: blind; N cards at random from what is in the deck, weighted by copies left, an
  unlimited stock weighing as one copy; optionally limited to the tag filter in force.
- **Card order**: a deck's sort, set on the deck: **sort tags** (an ordered list — a card
  sorts under the first of them it carries, in the list's order; cards carrying none come
  after, by their own tags alphabetically, untagged last; with no list given, every card
  sorts by its tags alphabetically), switchable off with **Sort by tags**; then the **sort
  column** (Title, Manual order, Kind, Card type, Copies, Counter max, Created)
  ascending or descending; then id. Each card appears once.
- **Pick**: deal chosen stocks (a quantity each for a supply) from a list in the deck's card
  order, with a tag filter; the story's discard pile is offered too.
- **Spend** (spendable cards) / **Discard** (any card): to the discard pile; a supply deck
  whose **Spent cards return directly** switch is on deletes the card instead (back in the
  supply). Standard decks always use the discard pile.
- **Return**: any card straight back into its deck (undo a deal).
- **Tap / Untap** (tappable cards): `cards.is_tapped`; **Untap all** untaps every card in a
  hand. Never touches `scene_elements.status` TAPPED.
- **Shuffle discard in**: the story's discard pile of a deck back into the deck.
- **Reset deck**: every card of the deck back, from every hand of the story too (asks
  first). Only ever one story's piles.
- **Counter**: a stock's `counter_max` (old `pool_int`); each card starts at it and keeps
  its own value (old `current_int`), nudged at the table.
- **Card roll**: one entry of a stock's rolls: a label, dice ("2d6", may be blank), and
  optionally a stat whose value is added as a bonus (a Dice stat's dice are added to the
  card's dice). System and story decks name the stat `{idSystem, group, stat}` from a
  picker; a catalog deck, having no system, names `{group, stat}` typed in, resolved
  against the story's template at the table.

## Schema (forward-only, idempotent migrations; `db/README.md`)

0. **Ids to integer** while the tables are empty: `decks.id_deck`, `cards.id_card`,
   `hands.id_hand`, `hands.id_story`, `hands.id_hand_type`, `s_card_types.id_card_type`,
   `s_hand_types.id_hand_type` are legacy `bigint` + sequence (or mixed); convert to
   `integer` (identity like newer tables) so they fit `idSchema` and
   `attachment_uses.external_id`.
1. **Rename** `cards` → `card_stocks`, following
   `db/migrations/20260911161845_rename_s_card_type_to_s_card_types.sql`: table, PK,
   sequence, `id_card` → `id_card_stock`, FK names (`fk_cards_id_card_type` →
   `fk_card_stocks_id_card_type`), every `idx_fk_cards_*` index (renamed or dropped — index
   names are schema-wide and the new `cards` table will want them), `_tables` row, then
   `CALL _p_update_tables()`. `card_stocks` and `hands` already carry `activity_log`
   (turned on in `20261022155830_sync_tables_flags_with_local.sql`); the procedure can't
   remove a feature, so pass `p_activity_log := TRUE` for them and keep it.
2. **Reshape `decks`**: `deck_title` → `name` NOT NULL, `deck_description` → `description`;
   add `id_system` FK systems ON DELETE CASCADE, `id_story` FK stories ON DELETE CASCADE,
   CHECK `num_nonnulls(id_system, id_story) <= 1` (none = catalog deck),
   `spent_returns_directly boolean NOT NULL DEFAULT false`; the card order: `sort_by_tags
   boolean NOT NULL DEFAULT true`, `sort_tags text[] NOT NULL DEFAULT '{}'`, `sort_column
   varchar NOT NULL DEFAULT 'title' CHECK IN ('title','sort_order','kind','card_type',
   'copies','counter_max','created_at')`, `sort_descending boolean NOT NULL
   DEFAULT false`; drop `id_deck_type`, `back_image_url`.
   `_p_set_and_update_table_features('decks', p_timestamps, p_user_ids, p_kind_values :=
   ARRAY['STANDARD','SUPPLY'])`, then kind NOT NULL.
3. **Reshape `s_card_types`** (per-system card types): add `id_system integer NOT NULL` FK
   systems ON DELETE CASCADE, UNIQUE `(id_system, type_title)`, `type_title` NOT NULL; keep
   `details`; drop the legacy `tags varchar[]` and give it standard tags with
   `_p_set_and_update_table_features('s_card_types', p_timestamps, p_user_ids, p_tags)`.
4. **Reshape `card_stocks`**: `card_title` → `title` NOT NULL, `pool_int` → `counter_max`
   (CHECK > 0); keep `description`, `sort_order` (the deck's Manual order),
   `face_image_url` (text, an external picture address), `is_selectable` (NOT NULL DEFAULT
   false), `id_card_type` (FK s_card_types, now ON DELETE SET NULL); add `id_deck` NOT NULL
   FK decks ON DELETE CASCADE, `copies integer NULL CHECK (copies > 0)`, `rolls jsonb
   NOT NULL DEFAULT '[]'`; drop `current_int`, `die_roll`, `id_hand` (+FK), `is_tappable`
   (now the kind), `custom_properties`.
   **Tags and kind through `_tables` and the procedure** (the way `elements` gets its own):
   first drop the legacy `tags varchar[]` and `card_type varchar`, so the procedure doesn't
   find a column of the wrong shape already standing, then
   `CALL _p_set_and_update_table_features('card_stocks', p_timestamps := TRUE, p_user_ids :=
   TRUE, p_activity_log := TRUE, p_tags := TRUE, p_kind_values := ARRAY['STATIC','SPENDABLE','TAPPABLE'])`.
   That sets `needs_tags` and the kind values on the table's `_tables` row;
   `_p_update_tables_tags` adds `tags TEXT[] NOT NULL DEFAULT '{}'` with its GIN index, and
   `_p_update_tables_kinds` builds the `card_stocks_kind` enum and the `kind` column. Then
   `ALTER COLUMN kind SET DEFAULT 'STATIC'` and `SET NOT NULL` (as `create_elements_table.sql`
   does). Raise if the `_tables` row is missing afterwards.
5. **Seed `s_hand_types`** with `db/seeds/seed_s_hand_types.sql` via `just seed` (negative
   ids by the seed convention; the DELETE names its ids): -1 grid, -2 block, -3
   block-vertical, -4 character (`custom_properties {"slots": ["Head", "Body", "Main hand",
   "Off hand"]}`), -5 select, -6 track, -7 current, -8 stack (`{"states": ["open",
   "closed"]}`), details written fresh ("vertical lock" → "vertical block"); UNIQUE
   `(type_title)`; the legacy positive rows (local only, nothing references them) deleted
   first.
6. **Reshape `hands`**: `hand_title` → `name`, `display_order` → `sort_order`; `id_story` NOT
   NULL, its existing `hands_stories_id_story_fk` (no cascade) replaced by one ON DELETE
   CASCADE so deleting a story (and test cleanup) still works; `id_hand_type` NOT NULL
   DEFAULT -1 (grid), FK s_hand_types; keep `hand_state` (stack's open/closed, checked
   against the type's `states`); add `slots text[] NOT NULL DEFAULT '{}'` (character
   layout; filled from the type's `slots` when a hand becomes a character hand),
   `id_element` FK elements ON DELETE CASCADE, `id_scene_element` FK scene_elements ON
   DELETE CASCADE, `id_story_player` FK story_players ON DELETE CASCADE, CHECK
   `num_nonnulls(id_element, id_scene_element, id_story_player) = 1`, `id_deck` (home) FK
   decks ON DELETE SET NULL; drop `id_hand_state`, `orientation` (the layouts cover it),
   `is_addable`, `id_character`. Features: timestamps, user ids, activity log.
7. **Create `cards`** in `db/custom/create_cards_table.sql` (copy the shape of
   `create_elements_table.sql`): `id_card` identity PK, `id_card_stock` NOT NULL FK
   card_stocks ON DELETE CASCADE, `id_story` NOT NULL FK stories ON DELETE CASCADE (the
   story it is dealt in), `id_hand` NULL FK hands ON DELETE CASCADE (NULL = that story's
   discard pile; a deleted hand's cards go back to the deck), `is_tapped boolean NOT NULL
   DEFAULT false`, `is_selected boolean NOT NULL DEFAULT false`, `slot text` (UNIQUE per
   hand where set), `counter integer`, `sort_order integer`; index on
   `(id_card_stock, id_story)`. Features: timestamps, user ids.
8. **Triggers** (`db/functions/`, attached in a `db/custom/` file):
   - `tr_cards_within_copies` BEFORE INSERT/UPDATE OF id_card_stock, id_story on `cards`:
     locks the stock row (`FOR UPDATE`), raises if that story's cards out would exceed
     copies (1 for a standard deck, none for unlimited). The guard against double deals
     under concurrency.
   - `tr_cards_in_play`: the card's deck is in play for its story (its own, its system's,
     or a catalog deck), and its hand, if any, is the card's story's; `is_selected` only on
     a selectable stock; `slot`, if set, is one of the hand's slots; a card leaving its hand
     loses its slot and selection.
   - `tr_hands_same_story`: the hand's element / scene element (via its scene) / story
     player are its story's; its home deck is in play for the story.
   - `tr_card_stocks_rules`: a standard deck's stock keeps `copies` NULL (reads as 1);
     lowering a supply's copies below the most any one story has out is refused; the card
     type belongs to the deck's system (system deck) or the story's system (story deck),
     and a catalog deck's card has none.
   - `tr_stories_system_changed` AFTER UPDATE OF id_system on `stories`: the story's cards
     of the old system's decks go back (rows deleted), hands' home decks among them are
     cleared, and its story decks' cards drop card types of the old system.
     `sa_updateStory` warns first with the counts, as it already does for the story
     template.
9. **Drop** `deck_stocks` (guarded, empty).
10. **Pictures**: attachment kind `CARD_STOCK` (external id = `id_card_stock`), done the way
    the Explore pass mapped: add the kind to `attachment_uses` `p_kind_values` (own
    migration — a new enum value can't be used in the same transaction), `WHEN 'CARD_STOCK'`
    branches in `db/functions/tr_attachment_uses_external_exists.sql` and
    `tr_attachment_uses_same_story.sql`, a delete-for-parent trigger in
    `db/custom/attach_attachment_uses_triggers.sql`; TS: `lib/attachments.ts`
    (`AttachmentKind`, `AttachHolderKind`, `ATTACH_HOLDER_NOUNS`), `lib/attachment-schemas.ts`,
    `holderStory()` in `components/uploads/actions.ts`, an owner check in
    `db/story-access.ts`.
    **A shared deck's card pictures have no story**: the `CARD_STOCK` branch yields the
    deck's story, NULL for a system or catalog deck; the same-story rule becomes "the file's
    story equals the holder's, NULL with NULL", so a shared picture is never claimed by a
    story and a story's picture never lands on a shared card. Uploads for a shared card are
    checked with `requireAdmin()` (`lib/authorize.ts:71`) instead of story ownership. The
    builder checks every reader of `attachments.id_story` / `attachment_uses.id_story`
    tolerates NULL (story Attachments lists filter by story, so shared pictures stay out).

Drizzle: hand-written `pgTable`s in `apps/web/src/db/schema.ts` for `decks`, `cardStocks`,
`cards`, `hands`, `sCardTypes`, `sHandTypes` + `relations()` at the bottom (copy
`attachmentAnnotations` at `:741`).

## App

Follow `apps/web/docs/standards.md`: Chakra UI v3 + lucide, `IconButtonWithTooltip`,
`DeleteButton`; `"use server"` `sa_*` actions starting `requireAccount()` (or
`requireAdmin()` for shared decks and card types), ownership via `db/story-access.ts`, zod
`safeParse` returning `{ok:false, …}`; no action calls another; tests first with
`node:test` / `describeWithDb`. Model end to end on `attachment_annotations`
(`db/attachment-annotations.ts`, `components/annotations/actions.ts` + test).

- `lib/deck-schemas.ts`: zod for deck (owner `{idSystem} | {idStory} | {catalog}`), card
  stock (incl. `rollSchema` entries + optional stat ref, face image URL), card type, hand
  (layout, slots, state), draw/pick inputs.
- `lib/decks.ts` (pure, browser-safe): in-deck counts, weighted blind-draw selection (takes
  an injected random source for tests), `sortCards(cards, deckOrder)` implementing the card
  order (one comparator used by the deck editor, Pick and `HandView`), tag filter,
  `cardRollNotation`, track stepping (next/previous active card in card order).
- `db/decks.ts`: shared queries — decks in play for a story, piles per deck *for a story*,
  a hand with its cards and stocks. Owner helpers in `db/story-access.ts`: `editableDeck`
  (story deck → the story's storyteller; system or catalog deck → administrator),
  `playableDeck(idStory, idDeck)` (in play for a story the user runs), `ownedHand`,
  `ownedCard` (a scene element's hand goes through `ownedSceneElement`, so it honours the
  scene lock). A `HandOwner` type `{idElement} | {idSceneElement}` mirrors
  `StatBlockHolder`.
- `components/decks/actions.ts`: editing — `sa_listDecks(owner)`, `sa_getDeck`,
  `sa_saveDeck`, `sa_deleteDeck`, `sa_saveCardStock`, `sa_deleteCardStock` (deleting a shared
  deck or card warns with how many cards are out across stories); piles, always for one
  story — `sa_getDeckPiles(idStory, idDeck)`, `sa_shuffleDiscardIn(idStory, idDeck)`,
  `sa_resetDeck(idStory, idDeck)`. Kind may change only while no card of the deck is out
  anywhere.
- `components/card-types/actions.ts` (admin): `sa_listCardTypes(idSystem)`,
  `sa_saveCardType`, `sa_deleteCardType` (warns with how many cards carry it).
- `components/hands/actions.ts`: `sa_listHands(owner)`, `sa_saveHand` (name, home deck,
  layout, slots), `sa_deleteHand`, `sa_drawCards`, `sa_pickCards`, `sa_spendCard`,
  `sa_discardCard`, `sa_returnCard`, `sa_setCardTapped`, `sa_untapHand`,
  `sa_setCardCounter`, `sa_setCardSelected` (select/track: the others in the hand are
  unselected in the same transaction; current: toggles), `sa_stepTrack(idHand, ±1)`,
  `sa_setHandState` (stack open/closed), `sa_setCardSlot(idCard, slot | null)` (a card
  already in that slot moves to Not equipped), `sa_rollCard`. Every card is dealt with the
  hand's story. Draw/pick run in one transaction; the copies trigger is the last word.
- **Card rolls** (`sa_rollCard(idCard, rollIndex, {idSceneElement?})`): a scene element's
  hand always uses that link's live stats; an element's hand uses the live stats of the
  link whose pill opened it, else the element's own; a repeating group reads its default
  row. A system deck's rolls name stats of its system's template; a story deck's, of
  `statBlockSystems(idStory)`; a catalog deck's, a group and stat by name; a story with its
  own story template resolves by group and stat name, and a missing one is "(no <stat>)"
  below. The notation is built by a new pure `cardRollNotation(roll, stat)` in
  `lib/decks.ts` (the stat-roll `notationFor()` rolls a stat's own die and can't express
  these):
  - card dice + number stat → `"2d6+3"`; card dice blank + number stat → the stat's own die
    + value, exactly what its die at the table rolls (`"1d20+3"`);
  - Dice stat, or a Rack whose entry is a die (`"d8"`) → its dice added to the card's
    (`"2d6+1d8"`), or alone when the card's are blank;
  - the rolls editor offers only stats that can yield dice or a number, and refuses a roll
    with no dice from anywhere (blank card dice + a number stat with no die);
  - at the table, a stat the holder doesn't carry rolls the card's dice alone and the
    result says "(no <stat>)"; with no card dice either, the roll is refused inline.
  The server works out what the browser passes to `sa_rollStat`: the title is the pill's
  showing (`element_showing` / label) via `idSceneElement`, else the element's name; the
  roll is quiet (toasted to the storyteller) when the link is INVISIBLE, there's no link,
  or no session is running. Lift `target()` and `sayRoll()` out of
  `components/stat-blocks/actions.ts` (`:454`, `:963`) into `src/db/stat-rolls.ts` and
  reuse; dice via `rollDice` (`lib/dice.ts:40`).
- **Draw shortfall**: asking for more than the deck holds draws what's left and says how
  many it was short; it never shuffles the discard pile in by itself.
- **Prep dealing** on the element edit page is real Draw / Pick (cards leave the deck); no
  saved starting hand, so Reset deck simply empties the story's hands of that deck.
- **`DeckEditor`** (`components/decks/deck-editor.tsx`), one component for every owner:
  deck list + New deck (name, kind, description, supply switch "Spent cards return
  directly", and **Sort cards**: Sort by tags switch, the sort tags as ordered chips —
  suggested from the tags the deck's cards carry, reorderable — the sort column and
  Ascending/Descending); a deck's card table in its card order with a tag filter, and
  up/down on each row when the sort column is Manual order; card dialog (title, text,
  kind (Static / Spendable / Tappable), card type from the owning system's types, Selectable,
  tags, copies for a
  supply, counter max, rolls editor, pictures via `components/uploads/holder-pictures.tsx`
  with `{kind:'CARD_STOCK'}`, and Face image address). A `CardFace` component draws a card
  for every list: the picture when it has one (cover, else face image) with its title,
  type, text and tags; the text face when it has none.
  - **System decks and card types**: under the admin system page `admin/systems/[id]`,
    a Decks page (`…/[id]/decks/page.tsx`) and a Card types page
    (`…/[id]/card-types/page.tsx`), stat picker from the system's template.
  - **Catalog decks**: `app/(app)/(nav)/admin/decks/page.tsx` (administrators), stats named
    by group and stat.
  - **Story decks**: `app/(app)/(nav)/stories/[id]/decks/page.tsx` (storyteller; model on
    the sibling `stat-blocks/` route): "This story's decks" in the editor, then "<System>'s
    decks" and "Catalog decks" read-only (cards viewable, not editable). Every section
    shows this story's counts In deck / In hands / Discard with Shuffle discard in and Reset
    deck. Add "Decks" to `components/stories/story-title-menu.tsx` for the storyteller.
- **`HandView`** (`components/hands/hand-view.tsx`) with one layout component per hand type
  in `components/hands/layouts/` (`grid`, `block`, `block-vertical`, `stack`, `select`,
  `track`, `current`, `character`), chosen by `type_title`; hand settings (name, home deck
  from the decks in play, layout, slots for a character hand). Used in two places: the
  element edit page `app/(app)/(nav)/elements/[id]/edit/page.tsx` (prep: the element's own
  hands — add/rename/delete, deal starting cards) and the run page's
  `components/run/run-element-panel.tsx` (play). Opened from a pill, the panel shows that
  copy's hands ("In this scene", with New hand) above the element's hands ("Always");
  opened from the library, the element's alone. Within a layout, a hand shows its home
  deck's cards first, then any other deck's under that deck's name, each in its deck's
  card order; per card: tap/untap, spend, discard, return, counter ±, select, slot, a die
  per roll; per hand: Draw (count), Pick…, Untap all. Not on the Play page or table
  display.

## Build order (four slices, each shippable)

1. Migrations 0–10 + hand-type seed + Drizzle; admin card types; `DeckEditor` and
   `CardFace` on the admin system decks page, the catalog decks page and the story decks
   page, with pictures (incl. shared pictures without a story) and face image addresses.
2. Hands core: actions, `HandView` with grid, block, block-vertical and stack on the
   element edit page and run panel; piles per story, shuffle-in / reset, the
   story-changes-system return.
3. Active cards and slots: select, track, current and character layouts with their actions.
4. Card rolls (lift the stat-roll helpers, `sa_rollCard`, dice in `HandView`).
Then GLOSSARY.md "Decks and hands" section and ADR
`docs/adr/0003-dealt-cards-are-rows-the-deck-is-worked-out.md` (incl. why a shared deck's
piles are per story).

## Left to the builder
Exact component layout and copy; index choices beyond FK indexes and those named; whether
piles are read through a view; test file split.

## Calls I made (check these)
- Shared decks (system and catalog) are kept by administrators and are read-only and live
  for storytellers; every catalog deck is in play for every story (no opt-in yet).
- Card types are strictly per system; a catalog deck's cards carry none. Changing a story's
  system returns its cards of the old system's decks and clears old card types on its own
  cards, after a warning.
- A card's face is worked out on the front end: its picture when it has one (uploaded cover
  first, then the face image address), its text face otherwise; no Text/Image column.
- Character slots live on each hand, defaulted from the character type's `slots`; any card
  may go in any slot, one card per slot.
- In select and track hands one card is active; in current hands any number.
- `s_hand_types` gets a real seed with negative ids; legacy positive rows deleted.
- Dropped: `deck_stocks`, `custom_properties`, `hands.id_hand_state`, `orientation`,
  `is_addable`, `id_character`.
- Counter max on the stock, current value on each dealt card.
- Blind-draw odds weighted by copies left; an unlimited stock counts as one copy.
- "Discard" works on any card, "Spend" only on spendable ones; both go to the discard pile
  (or straight back for a direct-return supply). "Return" undoes a deal.
- Untap all = one hand.
- Card order: tags first (the deck's list, then the rest alphabetically), then the sort
  column, then id; a new deck starts as Sort by tags with no list, by Title ascending.
  A hand mixing decks groups by deck, home deck first.
- A scene element's hands start empty (made on demand in the run panel), not copied from
  the element's hands the way stat blocks are copied.
- Card roll notation rules (above), draw shortfall draws what's left, Pick includes the
  discard pile, prep dealing is real Draw / Pick.
- Ids converted to integer while the legacy tables are empty.
- Card rolls are posted like stat rolls.
- No realtime events this round (storyteller only).

## Verification
- `just migrate` on the local `runner` DB; inspect in DataGrip: `decks`, `card_stocks`,
  `cards`, `hands`, `s_card_types`, `s_hand_types` (constraints, triggers, no
  `idx_fk_cards_*` left on `card_stocks`); the `_tables` row for `card_stocks` has
  `needs_tags`/`has_tags` and its kind values; `card_stocks.tags` is `text[]` with
  `card_stocks_tags_gin`; `card_stocks.kind` is the `card_stocks_kind` enum, NOT NULL;
  `s_hand_types` holds ids -1…-8. Prove each new migration idempotent by running its up
  section a second time against the local DB (DataGrip / `just psql`) — `just redo` only
  repeats the last one.
- `just test`: new `describeWithDb` suites — a standard card can't be dealt twice in one
  story (incl. two concurrent draws) yet two stories of one system each deal it, and so do
  two stories of different systems from a catalog deck; supply caps and unlimited;
  direct-return vs discard; shuffle-in and reset touch one story only; hand deletion and
  scene-element deletion return cards; the owner checks on decks and hands; a deck not in
  play is refused; a card type of another system is refused; changing a story's system
  returns its cards; only an administrator edits a shared deck or a card type;
  locked-scene refusal for a scene element's hand; select/track keep one active card,
  current many; a non-selectable card can't be selected; a slot holds one card and must be
  one of the hand's; `CARD_STOCK` pictures for a story card and a shared card (no story);
  pure tests for weighted draw, `sortCards` (sort tags in list order, cards with none
  after, untagged last, Sort by tags off, each column both ways, ties by id), track
  stepping and `cardRollNotation`.
- `just dev`, then in the browser: as administrator add card types and a system deck with a
  pictured card, and a catalog deck with a face-image card; as storyteller add a story
  deck; add hands of each layout to an element and to a scene copy; draw, pick, spend, tap,
  Untap all, select, step a track, toggle current effects, equip slots, open/close a stack,
  discard, shuffle in, reset; check a second story of the same system still has the full
  deck; roll a card with a stat from the run panel and see the chat line.
