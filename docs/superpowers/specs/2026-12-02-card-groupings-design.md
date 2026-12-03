# Card groupings, sorting and filtering — design

Status: draft for approval. Written against the names the rename gives the
schema (deck_designs, card_designs, system_deck_designs, id_deck_design,
id_card_design, deck_design_version); that rename lands first, as its own
change.

## Intent

A deck design should say how its cards are laid out: in groups, by one or
more of their fields in order, with headings, and sorted inside each group.
Basic D&D Spells groups by card type (Cleric, Magic-User, Druid) and then by
the spell's `level` property; Palladium's spells group by `level`. Today the
only grouping is "Sort by tags", which ranks cards by a list of tags and never
shows a heading, so a spell list is one long run of cards. Tags stop ordering
cards and are used only to filter.

People browsing a deck (the storyteller in the deck editor, a player in Pick)
also want to cut the list down: switch off values of a grouping (hide Druid,
hide levels 4 and up), search the cards' text including their properties, and
see the whole deck as one flat list when the groups get in the way.

## Goals

- A design and a story deck each hold an ordered list of groupings and one
  sort field; either may be a built-in field or a property of the card's JSON.
- Groups show as headings in the deck editor's card table, in Pick, and in
  hands.
- The deck editor's card table and Pick each get, in their upper right: an
  Ungroup/Group button, a Filter menu that switches grouping values off and
  on, and a search box.
- A card's search text also holds its property values, leaving out web
  addresses.
- Existing designs and their story copies move to the new settings without
  their version changing or Update offering anything.

## Non-goals

- Giving a heading its own label, or running one grouping in reverse.
- Nested property paths (`stats.level`); only top-level property keys.
- A card in several groups at once (an array-valued property).
- Grouping by tags.
- Ungroup, Filter or search on hands.

## Anti-goals (failures even if it works)

- A storyteller's own change to their copy's order silently replaced by the
  design's.
- The migration raising any deck's version, or Update then offering the
  grouping change as something to take.
- A property's name ("level", "source_link") or a fragment of a web address
  matching every card. *(Tags and shared values are another matter: the
  seeded spells keep their "level N" tags, which the tag filter uses, so
  "level" still finds them through their tags, as it does today; and a value
  every card of a deck shares, like "Wizard", matches every card of it. Both
  are fine. My call.)*
- The server and the browser disagreeing on the order (a track's next card,
  a Manual order move), which today's shared ordering code prevents.

## Approaches considered

- **A. Two plain columns (chosen by the user).** `group_by text[]` on
  deck_designs and decks, and `sort_column` widened to take a property. The
  database checks each entry as it checks `sort_column` today; Update offers
  a grouping change like any setting. Cannot give a heading its own label or
  direction.
- **B. One JSON setting** (`card_order: {groups: [{key, label, descending}],
  sort}`). Labels and directions per grouping, new options without a
  migration; the database checks little of it, and Update shows any change as
  one blob.
- **C. A table of groupings**, copied into story decks and offered one by one
  in Update, as hand templates are. Far more copying and Update work for a
  short list of fields.

A was chosen: it matches how the sort column works today and covers
everything asked for; moving to B later is cheap if headings need labels.

## Decided by the user

1. Groupings are an ordered list of fields, built-in or property; the sort
   field inside groups is one field, built-in or property.
2. Groups show as headings.
3. A button in the upper right of the deck editor's card table and of Pick
   switches between grouped and ungrouped. Not on hands.
4. A filter there switches values of each grouping off and on, and a search
   box filters the cards on their search text. Not on hands.
5. Search text includes the card's property values, leaving out web
   addresses.
6. Storage is approach A.
7. `sort_by_tags` and `sort_tags` are dropped from deck_designs and decks.
8. Tags are for filtering only.
9. The deck_stocks/card_stocks rename is its own change and lands first.

## The design

### Settings (schema)

- `group_by text[] NOT NULL DEFAULT '{}'` on deck_designs and decks: the
  groupings in order. An entry is `card_type`, `kind`, or `property:<key>`
  with `<key>` a top-level property key, 1 to 60 characters, not starting or
  ending with a space. At most 3 entries, no entry twice. A CHECK on each
  table enforces this; the zod schema in lib/deck-schemas.ts mirrors it.
  *(My call: card type and kind are the only built-in fields worth grouping
  by; title, copies, counter max and dates make a group per card. Three
  levels is plenty and keeps headings readable.)*
- `sort_column` keeps its seven values and also takes `property:<key>` (same
  key rule); its CHECK is widened. `sort_descending` stays.
- `sort_by_tags` and `sort_tags` are dropped (decision 7).
- `deck_settings_snapshot` (both overloads) carries `group_by` in place of
  `sort_by_tags` and `sort_tags`, so Update compares it like the other
  settings. `instantiate_deck_design` copies `group_by`.

### Values and order (lib/decks.ts)

The one ordering module stays the one order every list uses, on the server
and in the browser alike.

- A card's value for a field: card type → its title; kind → the kind;
  `property:<key>` → `properties[key]`. A number is a number; a string that is
  a plain decimal number (`"10"`) counts as that number; other strings are
  text; booleans count as the text `true`/`false`; null, arrays, objects and a
  missing key count as no value. *(My call: users type numbers into JSON as
  strings; treating them as numbers keeps 10 after 9.)*
- Values compare: numbers ascending, then text by the existing `en` collator,
  then no value last. Kind follows its own order (Static, Spendable,
  Tappable). Card types compare by title.
- Grouped order: by each grouping in turn (always ascending), then the sort
  field in its direction (no value last either way, as today), then id.
- Ungrouped order: the sort field in its direction, then id.
- A grouping function returns the groups in order, each with its values per
  grouping and its cards, for the lists to draw headings from.
- `sameSortGroup` becomes "same values for every grouping".

### Headings

- One heading per combination of values, its parts joined with ` › `:
  "Cleric › Level 1", "Level 10 › Fire". *(My call: flat headings keep a
  three-level grouping to one line per group.)*
- A part's label: card type → its title; kind → Static/Spendable/Tappable;
  a property's number → the key, first letter capitalised and underscores as
  spaces, then the number ("Level 1"); a property's text → the text as is
  ("Legend"); no value → "No " and the key or field in lower case
  ("No level", "No card type").
- A group whose cards are all filtered out shows no heading.
- In the deck editor's table a heading is a row across all columns; in Pick
  and hands it is a small heading above its cards.

### Ungroup, Filter and search (deck editor card table and Pick)

- Upper right, in this order: search box, Filter, Ungroup/Group.
- **Ungroup/Group** shows only when the deck has groupings. Ungrouped shows
  one flat list in the sort field's order, with no headings.
- **Filter** shows only when the deck has groupings. It opens a menu with one
  checklist per grouping, in grouping order, listing that grouping's values
  (as headings label them, with how many cards have each), and Show all. An
  unticked value hides every card with it, grouped or ungrouped. The button
  says how many values are hidden.
- **Search** filters to cards whose search text contains what was typed,
  ignoring case. The deck editor keeps its server search (sa_searchCards).
  Pick filters the cards it has loaded on their search text, sent with the
  pick list, since a player cannot use the editor's search. *(My call.)*
- The existing tag filter stays as it is in both places (a select: only cards
  with this tag). *(My call: earlier I suggested moving it into the Filter
  menu; a select is the better fit for "show only reversible spells", and it
  leaves a working control alone.)*
- **Remembered:** whether the deck is ungrouped and which values are switched
  off, per account and per deck, through the existing user preferences
  (useUserPreferences), shared by the deck editor and Pick for the same deck.
  A hidden value that no card has any more, or that belongs to a grouping the
  deck no longer has, is ignored. The search box starts empty. *(My call: the
  house rule is user preferences, not localStorage; it follows the person
  across browsers.)*

### Hands

- Wherever a hand lists a deck's cards (the shared GroupedCards in
  components/hands/layouts/layout-props.tsx), they sit under the deck's group
  headings: Grid, Row, Column, an opened Stack, the other cards of Select and
  Track, Current effects, and the Equipment layout's cards not in a slot.
  Equipment's slots and the single card Select or Track shows get no heading.
  *(My call: one rule for every list, rather than a list of layouts.)*
- No Ungroup, Filter or search. A track steps through its cards in the
  grouped order, which is what the server already computes.

### Manual order

- Grouped: the up/down buttons stop at a group's edge, as they stop at a tag
  group's edge today.
- Ungrouped: they move a card along the flat list. sa_moveCard is told
  whether the list is grouped and finds the neighbour in that order. *(My
  call.)*
- Filters and search treat moves as the tag filter does today.

### Pick and hidden cards

- Filter and search change what Pick shows, not what it deals: a quantity or
  tick given to a card stays while the card is hidden, and Pick deals it, as
  the tag filter works today. Searching for one spell, choosing it, then
  searching for the next is the point. The footer says how many cards are
  chosen, so a hidden choice is not a surprise. *(My call.)*
- The discard pile, which Pick lists apart, is not grouped, filtered or
  searched. *(My call.)*

### Deck form

- "Sort cards" becomes "Group and sort cards":
  - Groupings: a list in order, each a field (Card type, Kind, or Property
    with a key), with up, down and remove; "Add grouping" until there are 3.
    The property key field suggests the keys the deck's cards have.
  - Sort by: the seven built-in fields and "Property" with a key; Direction.
- The Sort by tags switch and SortTagsField go. SortTagsField is deleted,
  since nothing else uses it. *(Approved with this document.)*
- deckOrderSummary on deck cards reads "Grouped by Card type › Level, then
  Title" or "By Title, descending".

### Update

- `group_by` is a settings field, labelled "Groups" and shown as
  "Card type › Level" ("None" when empty). A `property:<key>` sort column
  shows as the key with "(property)". The sort_by_tags and sort_tags labels
  go.

### Search text

- `_p_update_tables_search_fields` accepts jsonb columns, through a new
  immutable helper that returns every scalar value at any depth as text
  (numbers and booleans included), joined by spaces, leaving out strings that
  start with `http://`, `https://` or `www.` (any case). Keys are not
  included.
- card_designs and deck_cards add `properties` to their search_fields recipe,
  after title, description and tags; their search_text is dropped and rebuilt
  (nothing depends on it). create_deck_cards_table.sql's check of the recipe
  follows.
- Rebuilding a generated column fires no row trigger, so no deck version
  moves.

### Migration (one-time)

1. Add `group_by` and its CHECK; widen the sort_column CHECKs.
2. Designs: Basic D&D Spells (-1) groups `{card_type, property:level}`,
   sorts by title. Palladium Wizard Spells (-2) groups `{property:level}`,
   sorts by title. Palladium Warlock Spells (-3) groups
   `{property:level, card_type}`, sorts by Manual order (the book's order,
   as its sort_order holds). Seeds follow.
3. Story copies of those three: a copy whose order settings still equal its
   source snapshot's (the storyteller never changed them) takes the design's
   new groups and sort; a copy whose order the storyteller changed keeps its
   sort column and gets no groups.
4. Every copy's source_snapshot drops `sort_by_tags` and `sort_tags` and gets
   `group_by` and `sort_column` as the migration set them on its design, so
   Update sees no change from the design.
5. Every other deck that sorted by tags keeps its sort column and gets no
   groups.
6. Drop `sort_by_tags` and `sort_tags`; recreate deck_settings_snapshot and
   instantiate_deck_design.
7. No deck's `version` or `edited_at` changes: the migration's updates must
   not count as edits (for example by disabling the version trigger around
   them, or writing version and edited_at back).

## Constraints

- House rules: Chakra UI v3; reads and writes through `sa_` server actions
  that check the account first; zod at the edges; prettier at width 100; no
  DROP … CASCADE; one-time migrations through `just new`; re-executable SQL in
  db/custom and db/functions; tests test behaviour, never static copy.
- The ordering stays one pure module used by server and browser with the
  `en` collator, so a track's next card and a Manual order move agree with
  the screen.
- Production deploys on push to main; the migration and the code meet for
  the length of a deploy.

## Left to the builder

- Component structure, the Filter menu's component, heading styling.
- The preference key format and how hidden values are stored in it.
- The exact CHECK expression and the helper's name.
- Test layout, within the house testing rules.
