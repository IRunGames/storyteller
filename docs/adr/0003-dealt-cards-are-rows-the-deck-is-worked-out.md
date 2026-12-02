# ADR 0003: Dealt cards are rows, the deck is worked out, and every story deals from its own copy

Date: 2026-12-01. Status: accepted.

## Context

The storyteller deals cards from decks into hands at the table: a Standard
deck holds one of each card, a Supply a number of each or no limit. A card
must never be dealt twice in one story, even when two draws land at once,
and what one story deals must never leave another story's deck. Nothing
needs the deck's order: a draw is blind, and nothing peeks or puts a card
back on top.

Decks were first built shared: a system's decks and catalog decks were
played by every story, each story keeping its own piles of them. That left
no room for house rules (a storyteller adding spells to the D&D spell deck
would add them for every story of D&D) and let an administrator's edit
change a deck in the middle of someone's game.

## Decision

- **Only the cards that have left a deck are rows.** A deck card
  (`deck_cards`) says what the deck can deal and how many copies; a card
  (`cards`) is one dealt copy, in a hand or, with no hand, in the deck's
  discard pile. What is still in the deck is worked out: copies less the
  cards out. Returning a card deletes its row. No order is stored; a draw
  picks at random from what is left, weighted by copies left.
- **The database keeps the count.** `tr_cards_within_copies` locks the
  deck card and refuses a deal past its copies, so two simultaneous draws
  cannot deal one card twice. Every write takes the story, then the deck,
  then its rows, in that order.
- **Every story deals from its own decks.** Administrators keep deck
  designs (`deck_stocks`, `card_stocks`), which nothing deals from. A
  system lists a set of designs, and a new story gets a copy of each
  (`instantiate_deck_stock`); a storyteller may add copies of any design,
  several of one included, and change them freely. A design's later edits
  reach a copy only when its storyteller takes them with Update or Take
  everything. A copy keeps the design's version and a snapshot of each
  thing it copied, so Update can tell the design's changes from the
  storyteller's.

## Considered options

- One row per physical copy wherever it is, the draw pile included, with
  positions: a real deck order, but a full set of rows for every story,
  and an unlimited supply has no number of rows.
- Piles kept as JSON on the deck and hand rows: fewer tables, but the
  count and concurrent draws would fall to application code.
- Shared live decks with piles per story: built first (decks slices 1 and
  2), replaced on 2026-11-30 for the reasons above.

## Consequences

- No deck order: peeking, putting a card on top or bottom, or "the next
  card" would need positions added.
- Every copy repeats its design's rows (Basic D&D Spells: 201 cards per
  story), and each copy has its own card types.
- Deleting a design leaves its copies, which then say "Copied from a
  deleted design"; taking a design out of a system's set leaves the copies
  stories already have.
- Shuffle discard in and Reset deck are deletes of card rows, scoped to
  one deck of one story.
