# Hand templates

Date: 2026-12-02. Status: agreed in conversation, awaiting plan review.

## What it is

A deck says which hands it deals into. A **hand template** belongs to one
deck and describes a hand: its name, its layout, its slots (Equipment), and
how many cards it is dealt when it is made. A deck design carries templates;
a story's copy of the design gets copies of them, which are the story's to
keep, change or delete, and the storyteller can add their own to any of the
story's decks. An element is given a hand by picking one of the templates its
story's decks hold, the way an element is given a stat block group by picking
it. The hand then follows its template: when the template's name, layout or
slots change, every hand made from it changes with it. The cards in a hand
are the hand's own and no template change touches them, except where a hand
edit would (below).

## Decisions

1. **Two owners, one table.** `hand_templates` rows belong to exactly one of
   a deck design (`id_deck_stock`, kept by administrators on the design's
   page) or a story deck (`id_deck`, kept by the story's storyteller on the
   story's Decks page). This is how `s_card_types` is owned.
2. **A copy gets copies.** Copying a design into a story
   (`instantiate_deck_stock`: a new story's set, Add deck, Import) copies the
   design's templates into the story deck, each remembering the design
   template it came from (`id_hand_template_source`, not a foreign key) and
   what it looked like then (`source_snapshot`), as card types do. From then
   on they are the story's: the storyteller changes or deletes any of them.
   Every template comes with the copy; the storyteller deletes the ones they
   do not want.
3. **Templates are part of a deck's version and of Update.** Saving, adding
   or deleting a template is an edit of its deck and raises its version; a
   design's new template records the version it was added in
   (`added_in_version`). Update offers each template the design added,
   changed or removed since the copy's version as its own item, ticked or
   not, under "Hand templates", so the storyteller picks which to take. A
   template the storyteller deleted is not offered back, and one they changed
   is not ticked by default, as with card types. Take everything makes the
   copy's templates the design's exactly, deleting the story's own.
4. **Stories add their own.** A storyteller may add templates to any of their
   story's decks, copied or not.
5. **A hand made from a template** (`hands.id_hand_template`) belongs to an
   element (not a scene element or a player in this plan), and its home deck
   is the story deck that owns the template. The database holds both rules.
   One element has at most one hand per template.
6. **Following.** The hand keeps its own `name`, `id_hand_type` and `slots`
   columns, written from the template when it is made and rewritten whenever
   the template changes (the storyteller saves it, or Update overwrites it),
   with the clean-up a hand's own settings save does today: a card in a slot
   the hand no longer has is unequipped, a changed layout clears selections,
   and a Stack's open state resets. Readers of `hands` are unchanged. A
   template belongs to one story deck, so every hand following it is in that
   story; an administrator's edit to a design never touches a story's hands.
   A template-made hand's settings cannot be changed on the hand; its
   settings dialog says which template it follows.
7. **Starting cards.** A template has `starting_draw`, 0 to 20: that many
   cards are drawn at random from the home deck when the hand is made, as
   the hand's Draw does. A Standard deck that runs short deals what it has
   and says how many it could not. Changing `starting_draw` later deals
   nothing to hands already made. Particular starting cards are not in this
   plan.
8. **Letting go.** Deleting a template (by the storyteller, by taking its
   removal in Update, or by Take everything) or deleting its deck leaves the
   hands made from it, with their cards, as ordinary hands
   (`ON DELETE SET NULL`); their settings become editable again. The delete
   popover, a removal's Update item and Take everything's warning each say
   how many hands would stop following. Deleting a design leaves its copies'
   templates alone: they are the stories' own.

## Not in this plan

- Hands from templates on scene elements or story players.
- Particular starting cards (a list of the deck's cards to deal).
- Choosing which templates come along when a deck is added (all come;
  delete the ones not wanted).
- Copying existing story decks' templates: the table is new, so no design
  has templates yet, and a design's first templates reach existing copies
  through Update as new items.
