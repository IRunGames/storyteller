# Deck designs and story copies — design

Revises `docs/superpowers/specs/2026-11-24-decks-cards-and-hands-design.md` (the decks spec).
Where the two disagree, this one wins; everything this one does not mention stands as the
decks spec says (dealing, hands, layouts, piles, card order, card rolls…).

## Intent

A table plays with house rules. The storyteller running Basic D&D wants the Basic D&D
Spells deck **plus** three house-rule spells, with one spell reworded — without touching
anyone else's game. Today they can't: a system's deck and a catalog deck are shared, live,
and read-only to storytellers; the only way out is a second story deck played beside the
system's, splitting the spells across two decks.

So decks split in two:

- **Deck designs** (`deck_stocks`, their cards `card_stocks`) belong to the application.
  Administrators keep them. One day the Store sells them; for now they are simply there.
- **A story's decks** (`decks`, their cards `deck_cards`) are always the story's own copy,
  made from a design (or from nothing), and the storyteller edits them freely.

A system comes with a set of designs; a new story of the system gets a copy of each.

## Goals

- Designs belong to no system and no story. Administrators make and edit them under
  Admin → Decks (today's catalog decks page).
- A system has a **set** of designs (`system_deck_stocks`). Every new story of the system
  gets a copy of each design in the set, in the same transaction that makes the story.
- Every deck a story plays with is its own. A copy remembers the design it came from and
  that design's **version** at the time; the storyteller can change anything in it — name,
  kind, card order, cards, card types.
- A story's Decks page has **Add a deck**: a blank deck, or a copy of any design (the
  story's system's set listed first).
- Designs and story decks both carry a **version** (a whole number from 1) and a **last
  edited** date. Any save to the deck, its cards or its card types raises the version by one
  and sets the date — once per save, however many rows it touches. Dealing and play never
  count. A copy shows "Copied from Basic D&D Spells v3 · the design is now v5" (or "…v3" alone
  when the design hasn't moved, "Copied from a deleted design" when it's gone).
- **Update a copy from its design** without losing house rules: **Update** lists what the
  design changed since the copy's version — deck settings, card types, new cards, changed
  cards, cards the design removed — and the storyteller ticks what to take. Something the
  storyteller changed themselves is flagged and unticked; a card they removed is not offered
  back. **Take everything** instead makes the copy match the design exactly, after a warning
  saying what of theirs goes.
- **The Edit story page** gets a section for the system's decks: each design in the
  system's set with its version, the story's copies of it (each with the version it was
  copied from and Update when the design has moved on), and **Import** to add another copy.
- **Card types belong to a deck**: a design has its own card types and a story deck has its
  own (a copy gets copies of the design's). They no longer belong to systems.
- Card pictures: a storyteller adds pictures to a story deck's cards as to any story holder.
  A design's cards use face image addresses until the deck-covers work lets designs hold
  uploaded pictures; from then a copy's cards use the design's pictures (the same files, no
  duplicates) — see Schema 13.
- Basic D&D Spells becomes a design in Basic D&D's set; the existing Basic D&D story in the
  local database gets its copy through the migration.

## Non-goals (this round)

- The Store: listing designs there, buying, who owns a bought design. Designs simply exist
  and any storyteller can copy one.
- Merging within one card: an update takes a card whole or leaves it whole (the review
  shows which fields differ).
- Sending a story's changes back to the design.
- Turning a story deck back into a design, or publishing one.
- A design in a system's set that new stories don't get (an "optional" mark).
- Copying the new system's set into a story whose system changes (the storyteller adds them
  from Add a deck).
- Players' own decks (unchanged from the decks spec).

## Anti-goals

- An administrator's edit to a design changing any story's deck.
- A storyteller's edit to their deck reaching the design or another story.
- A story losing its decks, its dealt cards or its house rules because its system changed.
- A design's picture file being deleted while a copy's card still shows it.
- Two copies of a design in one story stepping on each other's piles.
- An update overwriting a card the storyteller changed, or bringing back a card they
  removed, without them ticking it.

## Approaches

**Chosen: own copy, built as forward migrations on slice 2, before slice 3.** Making a
copy copies the deck, its card types and its cards into the story; from then on it is an
ordinary story deck. It keeps every list a plain deck and makes "the story's decks" the
only decks a story plays with, which simplifies most of slice 1's and 2's database rules.

Considered and set aside:

- **Linked version** (a story deck is the design plus the story's changes; design fixes
  reach every story). Every card list becomes "design plus changes", and a reworded card
  needs a rule for when the design changes it later. Rule books rarely change once
  published; house rules are where tables diverge. The version numbers keep the door open
  to an explicit "update from the design" later.
- **Rewriting slice 1's migrations** in place (they have never run in production). They have
  run in the local database, and the repo's migrations are forward-only.
- **After slice 3**: slice 3 would build on tables this changes.

## Domain (replaces the decks spec's deck vocabulary in GLOSSARY.md)

- **Deck design** (`deck_stocks`): a deck as the application offers it — name, description,
  kind (Standard / Supply), card order, "Spent cards return directly", card types, cards,
  version, last edited. Kept by administrators. Never dealt from.
- **Card stock** (`card_stocks`): one card of a design.
- **A system's decks**: the designs in the system's set (`system_deck_stocks`). A new story
  of the system gets a copy of each.
- **Deck** (`decks`): one of a story's decks — a copy of a design or made from nothing. Kept
  by the story's storyteller. Has the same fields as a design, plus the design and design
  version it was copied from.
- **Deck card** (`deck_cards`): one card of a story's deck — what the deck can deal, with
  its copies (Standard: one; Supply: N or unlimited). Remembers the card stock it was
  copied from.
- **Card** (`cards`): one dealt copy of a deck card, in a hand or the deck's discard pile —
  as before, but of a deck card rather than a card stock.
- **Card type**: a category of card within one deck (Cleric, Magic User…); a design's card
  types and a story deck's card types are separate rows.
- **Version / Last edited**: as in Goals.
- **Update** (a copy, from its design): take some of what the design changed since the
  copy's version. Each item — the deck settings, a card type, a card — is one of:
  - **new in the design** (a card or card type added after the copy's version) — ticked;
  - **changed in the design** — ticked, unless the storyteller changed it too ("changed by
    you as well", unticked);
  - **removed from the design** — ticked, unless the storyteller changed it (unticked);
  - not offered: anything only the storyteller changed, a design card the storyteller had
    removed (it existed at the copy's version and the copy no longer has it), and the
    story's own cards.
  New cards are grouped by card type, with a tick per group (three class decks each skip
  the other classes' new spells in one click). After an update the copy's design version is
  the design's version at the review. A skipped change or removal comes back if the design
  changes it again. A skipped new card or card type stays dropped, like a card the
  storyteller removed: it comes back only through Take everything or a new copy.
- **Take everything**: the copy becomes the design again — settings, card types, cards;
  the storyteller's changed cards are overwritten, removed cards come back, their own cards
  go. Dealt cards of cards that stay stay where they are.
- Gone: system deck, catalog deck, story deck as an owner, shared decks, decks in play.
  "The story's decks" are the decks in play.

## Schema (forward-only, idempotent; `db/README.md`)

1. **`decks` → `deck_stocks`** by the rename recipe
   (`20261124221704_rename_cards_to_card_stocks.sql` is the model): table, PK
   `id_deck` → `id_deck_stock`, identity/sequence, constraint and index names, the kind enum
   (`decks_kind` → `deck_stocks_kind`), the `_tables` row, then `_p_update_tables()`. Drop
   `id_system` and `id_story` (and their FKs, the owner CHECK). Existing rows: system decks
   and catalog decks both become designs; a system deck also gets a `system_deck_stocks` row
   for its system. Add `version integer NOT NULL DEFAULT 1 CHECK (version > 0)` and
   `edited_at timestamptz NOT NULL DEFAULT now()`.
2. **`card_stocks`**: `id_deck` → `id_deck_stock` (FK deck_stocks ON DELETE CASCADE, index
   renamed). Rule trigger: a Standard design's card keeps `copies` NULL; its card type is one
   of its design's. The "copies below the most out" check goes (designs are never dealt).
3. **`system_deck_stocks`**: `id_system` FK systems ON DELETE CASCADE, `id_deck_stock` FK
   deck_stocks ON DELETE CASCADE, PK `(id_system, id_deck_stock)`, `sort_order integer`,
   timestamps + user ids.
4. **`s_card_types`**: drop `id_system`; add `id_deck_stock` FK deck_stocks ON DELETE
   CASCADE and `id_deck` FK decks ON DELETE CASCADE, CHECK `num_nonnulls(id_deck_stock,
   id_deck) = 1`, UNIQUE `(id_deck_stock, type_title)` and UNIQUE `(id_deck, type_title)`.
   Existing types move to the design whose cards carry them (Basic D&D's three spell types
   → Basic D&D Spells — the only card types anywhere, all carried). A type carried by cards
   of several designs is duplicated per design; a type no card carries is copied to each
   design of its system's old decks, and dropped when the system had none.
5. **`decks`** (new, `db/custom/create_decks_table.sql`, shaped like
   `create_elements_table.sql`): `id_deck` identity PK; `id_story` NOT NULL FK stories ON
   DELETE CASCADE; `id_deck_stock` NULL FK deck_stocks ON DELETE SET NULL;
   `deck_stock_version integer` (NULL when made from nothing); the design's own columns —
   `name`, `description`, `kind` (enum `decks_kind`, STANDARD / SUPPLY, via
   `p_kind_values`), `spent_returns_directly`, `sort_by_tags`, `sort_tags`, `sort_column`
   (same CHECK), `sort_descending`; `version`, `edited_at`. Features: timestamps, user ids,
   activity log.
6. **`deck_cards`** (new, `db/custom/create_deck_cards_table.sql`): `id_deck_card` identity
   PK; `id_deck` NOT NULL FK decks ON DELETE CASCADE; `id_card_stock integer` NULL, **not a
   foreign key** (its source — kept when the design deletes that card, so Update can say
   "removed from the design"; identity ids are never reused); every content column of `card_stocks` exactly as it stands
   (same types, defaults and CHECKs) — `title`, `description`, `id_card_type` (FK
   s_card_types ON DELETE SET NULL), `copies`, `counter_max`, `is_selectable`,
   `face_image_url`, `sort_order`, `rolls`, `properties`, `search_text` (filled the way
   `card_stocks` fills it); tags and kind (STATIC / SPENDABLE / TAPPABLE, default STATIC,
   NOT NULL) through `_p_set_and_update_table_features(p_tags, p_kind_values,
   p_search_fields)` as `card_stocks` got them. Rule trigger: Standard deck → `copies` NULL;
   Supply copies can't go below the cards out; card type is one of the deck's.
7. **`cards`**: `id_card_stock` → `id_deck_card` (FK deck_cards ON DELETE CASCADE, index on
   `(id_deck_card)`); keep `id_story`. Triggers rewritten for the new shape:
   - within copies: lock the deck card FOR UPDATE, count its cards out (all of them — a
     deck card belongs to one story);
   - in play: the deck card's deck is the card's story's; hand rules (same story, slot,
     selection) unchanged.
   The local and production databases hold no dealt cards; the migration raises if any
   exist rather than carry them (see 10).
8. **`hands.id_deck`**: FK re-pointed to the new `decks` (ON DELETE SET NULL); the
   same-story trigger checks the home deck is the hand's story's.
9. **Gone**: `tr_stories_system_changed` and its trigger (a story's decks are its own;
   changing system takes nothing), the system/catalog branches of every deck trigger.
10. **Data move**: the migrations assume no story-owned old deck, dealt card, hand or
    `CARD_STOCK` picture use exists — none do locally or in production — and carry none
    over (no guard). After the shape and the copy function exist, a last migration copies
    each system's set into each of that system's existing stories (the local Basic D&D story
    gets Basic D&D Spells).
11. **Version trigger** on `deck_stocks`, `card_stocks`, and the `s_card_types` of a design;
    the same on `decks`, `deck_cards` and a deck's `s_card_types`: a change to a deck's own
    content columns, or an insert / update / delete of one of its cards or card types, sets
    `version = version + 1, edited_at = now()` **once per transaction** (a second change in
    the same transaction leaves them). Writing `version` / `edited_at` themselves doesn't
    count, nor does anything on `cards` or `hands`. A copy made in a transaction starts at
    version 1 (making it is not an edit). Because the trigger updates the deck row, an
    editing action locks story FOR SHARE → the deck FOR UPDATE before touching its cards or
    card types, so it can't deadlock against a deal (story → deck FOR SHARE → deck cards FOR
    UPDATE).
12. **Copy function** `instantiate_deck_stock(p_id_deck_stock integer, p_id_story integer)
    RETURNS integer` (the new `id_deck`), in `db/functions/`: copies the design row, its card
    types (keeping a map old → new id) and its cards (card type re-pointed through the map,
    `id_card_stock` set); sets `deck_stock_version`. Used by story creation, Add a deck, and
    the data move — one copy routine. (Copying a design card's pictures joins it when designs
    can hold pictures; see 13.)
13. **Pictures**: new attachment kind `DECK_CARD` (external id `id_deck_card`) for a story's
    own pictures on its deck cards, added the way `CARD_STOCK` was (own migration for the
    enum value; external-exists and same-story branches — the file's story is the deck's
    story; delete-for-parent trigger). This takes over what `CARD_STOCK` does today for story
    decks' cards. A design's cards keep face image addresses only, as shared decks' cards do
    today (`CARD_STOCK` stays, still refusing a card with no story). Uploaded pictures on
    designs — and copying them into copies — come with the re-planned deck-covers plan, which
    must then hold to this design: a no-story file used by a story's deck card is not
    claimed by that story; a no-story file in use survives the blob sweep; removing a
    picture from a design detaches it there and leaves copies showing it; adding, removing
    or replacing a design or deck card's picture raises the version like any other edit.
14. **Update bookkeeping** (what three-way comparison needs):
    - `card_stocks.added_in_version integer NOT NULL DEFAULT 1` and the same on a design's
      `s_card_types`: set on insert to the design's version after that save's bump.
    - `source_snapshot jsonb` on `decks` (the design's settings), `deck_cards` (the design
      card's content columns) and a deck's `s_card_types` (title, details, tags): what the
      source looked like when copied or last updated. NULL for the story's own cards and
      types. Card types inside a card snapshot are recorded by the design's type id and
      compared through the copy type's source.
    - A deck's `s_card_types` gets `id_card_type_source integer` (not a foreign key, like
      `deck_cards.id_card_stock`).
    - Comparison is a pure function in `lib/` (`deckUpdateItems(copy, design)` → the items
      above with their default ticks), unit-tested. `sa_getDeckUpdate` returns
      `{ designVersion, deckVersion, items, replaceLosses }`. The actions are
      `sa_updateDeckFromDesign(idDeck, designVersion, deckVersion, takeKeys)` and
      `sa_replaceDeckFromDesign(idDeck, designVersion, deckVersion)`; each runs in one
      transaction. Locks are taken design FOR SHARE → story → copy FOR UPDATE → rows. They
      refuse with "The design changed while you were looking; review it again." when the
      design's version is no longer `designVersion`, and with "This deck changed while you
      were looking; review it again." when the copy's version is no longer `deckVersion`.
      They set the snapshots of what they took — and of what was skipped — to the design's
      current content, and `deck_stock_version` to it. With nothing to take, Apply records
      the review, so the copy reaches the design's version. Update ignores card order: an
      applied change keeps the copy's order, a new card takes the design's, and Take
      everything copies it. The deck's usual rules hold (a kind change while cards are out,
      copies below the cards out): an item they refuse is reported and nothing is applied.
      Removing a card returns its dealt cards (the review says how many).
15. **Seeds**: `seed_decks.sql` → `seed_deck_stocks.sql`, `seed_card_stocks.sql` and
    `seed_s_card_types.sql` re-pointed to the design, a new `seed_system_deck_stocks.sql`
    (Basic D&D −122 ↔ Basic D&D Spells); negative ids and named DELETEs as before.

Drizzle: `deckStocks`, `cardStocks` (re-pointed), `systemDeckStocks`, `decks` (new
shape), `deckCards`, `cards` (re-pointed), `sCardTypes` (owner columns) in
`apps/web/src/db/schema.ts`, with relations.

## App

Standards as before (`apps/web/docs/standards.md`; `sa_*` actions start with
`requireAccount()` or `requireAdmin()`; client components import nothing from `@/db/`).

- **Who edits**: designs and system sets → administrators. A story's decks → its
  storyteller. Anyone signed in reads the list of designs (for Add a deck).
- **`DeckEditor`** stays one component, now for two owners: `{ design: true }` and
  `{ idStory }`. The deck form gains a **Card types** section (add, rename, remove; removing
  one clears it from the deck's cards after the existing warning with a count). The card
  dialog's card type picker lists the deck's types. The deck shows "v5 · edited 30 Nov
  2026"; a copy also shows its "Copied from …" line.
- **Admin → Decks** (`admin/decks`): the designs, edited with `DeckEditor`; each design says
  which systems' sets include it.
- **Admin → Systems → a system**: the Decks card lists the system's set (DeckCard per design,
  as now, counts per card type from the design), with **Add design** (pick from designs not
  in the set) and **Remove from set** (copies already made stay). The systems table's deck
  count counts the set. The system decks page (`admin/systems/[id]/decks`) goes; the card
  links to Admin → Decks for editing. The system's card types (their page or section, the
  card-type count in the systems table, `components/card-types` keyed by system) go: card
  types are edited on each deck.
- **Story → Decks** (`stories/[id]/decks`): the story's decks only (the read-only system and
  catalog sections go), each with its piles (In deck / In hands / Discard, Shuffle discard
  in, Reset deck) as now. **Add a deck** opens a dialog: "Blank deck" or a design list
  (the system's set first, under "<System>'s decks", then "All designs"), each with its
  version and card count; choosing one copies it. A story may hold more than one copy of a
  design: three copies of Basic D&D Spells each cut down to one class, or a copy cut down
  and renamed "Night elf spells". The storyteller may delete any of the story's decks,
  copies included (the existing warning says how many of its cards are out; they go with
  it).
- **New story**: `sa_createStory` calls the copy function for each design in the chosen
  system's set inside its transaction.
- **Edit story → "<System>'s decks"** (a section on the Edit story page, under the form):
  each design in the system's set — name, version, card count — and under it the story's
  copies of it ("Cleric spells · copied from v3"), each with **Update** when the design is
  past that version; **Import** adds another copy. A section with no system or an empty set
  says so.
- **Update dialog** (from the Edit story section, and from a copy's "Copied from … · now
  v5" line on the Decks page): the items grouped as Deck settings, Card types, New cards
  (by card type, with a group tick), Changed cards, Removed from the design; each changed
  item shows the fields that differ (design then → design now, and yours when it differs);
  **Apply** takes the ticked items; **Take everything** asks first, listing what of the
  storyteller's goes (counts of changed cards overwritten, cards "you removed or skipped"
  back, own cards gone, dealt cards returned).
- **Edit story, system change**: the deck-loss warning (`storySystemLosses`,
  `lib/story-system-losses.ts`, the story form's sentences) goes — nothing is lost.
- **Hands, Draw, Pick, piles, card actions**: read the story's decks and deck cards where
  they read decks and card stocks today. `Hand.decks` are story decks; `HandCard` comes from
  a deck card. Lock order rulings stand with "deck" meaning the story's deck (story FOR SHARE
  → decks FOR SHARE in id order → deck cards / cards FOR UPDATE in id order).
- **Card rolls (slice 4)**: every deck names stats by group and stat name (as the decks spec
  had for catalog decks), resolved against the story's template at the table.

## Effect on other plans

- **Slice 3** (`plans/2026-11-30-decks-slice-3-active-cards-and-slots.md`): unchanged in
  substance; it builds on `deck_cards` (`HandCard` / `isSelectable` come from there) and is
  re-checked for names before it runs.
- **Deck covers** (`plans/2026-11-30-deck-covers-and-shared-pictures.md`): covers go on
  designs and on story decks; a copy uses its design's cover the way its cards use the
  design's pictures. Re-planned after this lands.
- **ADR 0003** (later) records why a story's decks are copies and dealt cards are rows.

## Left to the builder

Exact migration split and names; the trigger mechanics for "once per transaction"
(comparing `edited_at` with `now()`, or a transaction id column); index choices beyond FKs;
component layout and copy within the words above; test file split.

## Calls made in this design (check these)

1. A design in a system's set is always copied into new stories (no optional mark); the
   story may delete any of them. *(Confirmed.)*
2. The migrations carry no story decks, dealt cards, hands or card pictures and don't guard
   against them (none exist anywhere). *(Confirmed.)*
3. Existing stories of a system get a copy of its set once, in the migration; designs added
   to a set later reach only new stories automatically — the Edit story page's system decks
   section imports them. *(Confirmed.)*
4. Changing a story's system copies nothing in and takes nothing away.
5. Removing a design from a set, or deleting a design, leaves copies alone ("Copied from a
   deleted design").
6. A story may hold several copies of one design.
7. Copies share the design's picture files; a storyteller's own pictures on a deck card are
   story files as usual.
8. Version counts saves to the deck, its cards and its card types, once per save; play never
   counts; a fresh copy is version 1.
9. Card rolls name stats by group and stat name for every deck.
10. The admin system decks page goes; designs are edited only under Admin → Decks.
11. Uploaded pictures on designs (and copying them) wait for the re-planned deck-covers
    work; until then designs use face image addresses, and story deck cards take pictures
    as story decks' cards do today.
12. When designs get pictures, picture changes count as edits for the version.
13. Update is per item (settings, card type, card), taken or left whole; it never merges
    fields within one card.
14. A skipped change or removal is offered again if the design changes it again. A skipped
    new card or card type stays dropped, like a card the storyteller removed, and comes
    back only through Take everything or a new copy.
15. Take everything also removes the story's own cards from that copy (it matches the
    design exactly), after saying so.
16. Update is also reachable from a copy's line on the Decks page, so copies made from
    designs outside the system's set can be updated too.
