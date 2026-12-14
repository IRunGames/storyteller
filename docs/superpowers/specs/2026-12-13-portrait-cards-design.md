# Portrait cards in the play space

## Intent

An alternative to the pill for an element in the play space: a portrait card
that gives the element's picture room, in four sizes. The storyteller
chooses pills or cards for a scene as a suggestion to the table. A signed-in
player sees the scene that way until they choose a view of their own: big
text, pills or cards.

## Goals

- A portrait card for the storyteller's pill (`RunPlayPill`) and the players'
  pill (`PlayPill`).
- The storyteller's switch, in the upper right of the play area on the scene
  builder and the run page: Pills or Cards, and beside Cards four sizes,
  Small, Medium, Large and Extra large, Medium chosen when Cards is first picked. It is
  saved on the scene: set in the scene builder, it is how the scene opens on
  the run page and what the players are suggested.
- The player's switch, in the upper right of a signed-in player's play area:
  Big text, Pills or Cards with the same sizes. It starts on the
  storyteller's suggestion and follows it, at once, while the player has not
  chosen.
- A player's own choice is sticky: it stays, whatever the storyteller then
  suggests, until the player changes it. The suggested view is marked in the
  player's switch, and choosing it again goes back to following the
  storyteller.

## Non-goals

- Changing the pill: every site keeps it, as it looks and behaves now, while
  its table is on Pills.
- A card for the display table. Big text is the display table as it is
  today, one of the player's three views.
- A switch for guests, who stay on the display table as now.
- The storyteller suggesting Big text, or seeing which view each player is
  on.

## Anti-goals

- A card that drops something the pill can do. Every button a pill has is on
  its card.
- A card that shows the players anything the pill keeps back (title, link,
  info and other pictures still go with `show_info`).
- A player moved off a view they chose, by anything but their own press.

## Approaches

For the storyteller's suggestion:

1. **Saved on the scene** (chosen). Two columns on `story_scenes`, read into
   every table's scene and written by one action that then says the scene
   changed, exactly as widened stacks are (`wide_tags`, `sa_setStackWide`).
   The players need nothing new to follow.
2. **A user preference** for the storyteller plus a realtime message to the
   players. No migration, but a table opened later would not know the view,
   and the scene builder's choice could not be the scene's default.

For a player's own choice when the suggestion changes:

1. **Sticky** (chosen by the storyteller of this project). The player's pick
   stays until they change it; the suggestion moves only players who have
   not chosen. Someone on Big text because they need it is never pulled off.
2. **Storyteller wins.** Every change on the run page moves every player,
   who may then switch again. Closer to "changing it changes the players'
   view", but it overrides people again and again.

For Big text:

1. **The display page as it is** (chosen), `/stories/[id]/table`, reached
   from the switch. Its layout differs all round (large type, nothing to
   press, its own header), which is why it is a page of its own.
2. **A third drawing inside the play page.** One page, but the display
   table's whole layout would be rebuilt inside the players' table.

## Design

### Data

A one-time migration (`just new add_story_scenes_element_view`):

- `story_scenes.element_view varchar NOT NULL DEFAULT 'PILL'`, CHECK in
  (`'PILL'`, `'CARD'`).
- `story_scenes.card_size varchar NOT NULL DEFAULT 'MEDIUM'`, CHECK in
  (`'SMALL'`, `'MEDIUM'`, `'LARGE'`, `'XLARGE'`, the last added by a third
  migration). Kept while the scene is on Pills, so
  going back to Cards finds the size last used; Medium until one is chosen.
- `v_story_scenes` repeats every column of `story_scenes` (a test holds it to
  that), so it is rebuilt with both in a second migration (`just view`).
- `schema.ts` gains both; `ownedScene`, `spaceFor` and the players' scene
  read (`components/play/actions.ts`) carry them as `elementView` and
  `cardSize`, on `RunPlaySpace` and the players' `PlayScene`.

Duplicate scene copies both.

A player's own choice needs no table: it is a user preference
(`useUserPreferences`), one new key in `preference-keys.ts` whose value maps
a story's id to `{ view: "TEXT" | "PILL" | "CARD", size }`. A story with no
entry follows the storyteller. Per story, since a suggestion is a story's
storyteller's and a player may want different things at different tables.

### Storyteller's action

`sa_setSceneElementView(idStory, idStoryScene, { view, size? })` in
`components/run/actions.ts`, beside `sa_setStackWide` and shaped like it:
storyteller only, a complete scene takes it (how a scene is shown is not what
is in it), then `publishSceneChanged`. A hook `useElementView` beside
`useWideStacks` shows the change at once and puts it back on a refusal.

### The switches

One component, `ElementViewSwitch`, in `components/table-shell/` since the
storyteller's tables and the players' both draw it: icon buttons as a radio
group, and while Cards is chosen a second radio group S, M, L after it. On
the play space's top line at its right end, on the same glass as the title;
on the scene builder before the cover icon.

- Storyteller's: Pills, Cards. Writes the scene.
- Player's: Big text, Pills, Cards. Writes the player's preference. The
  option the storyteller suggests carries a mark and a tooltip saying so;
  pressing the suggested option (with the suggested size, for Cards) clears
  the player's entry, so they follow the storyteller again.
- Big text: the player's switch saves the choice and goes to the display
  page; the play page sends a player whose choice is Big text straight
  there. The display page shows the same switch to a signed-in player (not
  to a guest, nor to the storyteller putting it on a screen), and choosing
  Pills or Cards there saves that and comes back to the play page. The
  header's Display mode button goes from the players' table, since the
  switch does its work; the storyteller's own way to the display page stays.
  On the display page the switch also takes the place of a player's "Back
  to the play table" button: while their view is Big text that link would
  only be sent straight back.

### The cards

Portrait, 5:7. Widths: Small 8rem, Medium 11rem, Large 15rem, Extra large 20rem.

- The element's picture fills the card; over it a very light tint of the
  panel colour. With no picture, the tinted card alone.
- Upper right, inlaid on a small glass plate: the name the pill shows, and
  under it the sub-title (the pill's detail line). Long text is cut off with
  the whole of it as a tooltip, as on the pill.
- Lower left, on a glass strip: the pill's buttons, in the pill's order,
  wrapping onto a second row when the card is small.
- The scene status looks carry over: hidden has the highlight border and
  glow, tapped is dimmer, disabled is grey italics.
- Pressing the picture opens the full-size preview, as the pill's thumbnail
  does. The storyteller's tack, picture count and fog mark sit at the card's
  upper left.

The storyteller's card (`RunPlayCard`) shares the pill's state and handlers,
moved into a hook (`useRunPlayPill`) both draw from, so the two cannot drift.
Its element panel and stat blocks, which the pill opens underneath itself,
open in a popover beside the card: a portrait card is too narrow to hold
them. (My call; the alternative is a full-width strip under the card's row.)

The players' card (`PlayCard`) takes the same face with the players' buttons.
A scene's preview page draws the scene's own view, with no switch.

### Stacks

In card view a stack lays its cards left to right, wrapping, in place of the
column of pills. A stack widened to the whole space wraps across it.

### Tests

- Action: writes both columns, refuses another's scene and a bad value, takes
  a complete scene, says the scene changed.
- Storyteller's switch: choosing Cards shows the sizes with Medium checked;
  choosing a size or Pills calls the action; a refusal puts it back.
- Player's switch: starts on the suggestion and follows a change to it; a
  pick is saved and survives a change of suggestion; picking the suggested
  option clears the entry; Big text saves and goes to the display page, and
  the display page's switch comes back.
- Cards: each card offers what its pill offers (found by role and name);
  the players' card keeps back what `show_info` keeps back.
- Tables: a scene on Cards draws cards on the run page and the scene
  builder; the players' table draws the suggestion, or the player's choice.

## Left to the builder

Exact tints, plate sizes and spacing; the icons for the switch and the mark
on the suggested option; how the buttons wrap at Small.
