import { describe, it } from "node:test";
import { expect } from "expect";

import type { DeckOrder } from "./deck-schemas";
import type { SortableCard } from "./decks";
import {
  chooseDraw,
  groupHandCards,
  otherGroups,
  stackTop,
  trackOrder,
  trackStep,
  type HandDeck,
} from "./hands";

// A small seeded source so the weighting check is stable.
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("chooseDraw", () => {
  const zero = () => 0;

  it("walks the deck cards, each leaving at 0", () => {
    const deckCards = [
      { idDeckCard: 1, left: 2 },
      { idDeckCard: 2, left: 1 },
    ];
    expect(chooseDraw(deckCards, 3, zero)).toEqual([1, 1, 2]);
  });

  it("gives fewer than asked when the deck runs out", () => {
    const deckCards = [
      { idDeckCard: 1, left: 2 },
      { idDeckCard: 2, left: 1 },
    ];
    expect(chooseDraw(deckCards, 5, zero)).toHaveLength(3);
  });

  it("never exhausts an unlimited deck card", () => {
    expect(chooseDraw([{ idDeckCard: 7, left: null }], 4, zero)).toEqual([
      7, 7, 7, 7,
    ]);
  });

  it("never chooses a deck card with none left", () => {
    const deckCards = [
      { idDeckCard: 1, left: 0 },
      { idDeckCard: 2, left: 2 },
    ];
    expect(chooseDraw(deckCards, 2, zero)).toEqual([2, 2]);
    expect(chooseDraw(deckCards, 2, () => 0.999)).toEqual([2, 2]);
  });

  it("does not change the deck cards it is given", () => {
    const deckCards = [{ idDeckCard: 1, left: 2 }];
    chooseDraw(deckCards, 2, zero);
    expect(deckCards[0].left).toBe(2);
  });

  it("weights each pick by copies left", () => {
    const random = mulberry32(12345);
    let heavy = 0;
    let light = 0;
    for (let i = 0; i < 3000; i++) {
      const [id] = chooseDraw(
        [
          { idDeckCard: 1, left: 3 },
          { idDeckCard: 2, left: 1 },
        ],
        1,
        random,
      );
      if (id === 1) heavy++;
      else light++;
    }
    const ratio = heavy / light;
    expect(ratio).toBeGreaterThan(3 * 0.9);
    expect(ratio).toBeLessThan(3 * 1.1);
  });
});

let nextId = 1;
type C = SortableCard & { idCard: number; idDeck: number };
const card = (title: string, idDeck: number): C => ({
  idCard: nextId,
  id: nextId++,
  idDeck,
  title,
  tags: [],
  sortOrder: null,
  kind: "STATIC",
  cardTypeTitle: null,
  copies: null,
  counterMax: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
});

const order = (over: Partial<DeckOrder> = {}): DeckOrder => ({
  sortByTags: false,
  sortTags: [],
  sortColumn: "title",
  sortDescending: false,
  ...over,
});

const deck = (idDeck: number, name: string, o = order()): HandDeck => ({
  idDeck,
  name,
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: o,
});

describe("groupHandCards", () => {
  it("puts the home deck first even when its name sorts last", () => {
    const decks = [deck(1, "Alpha"), deck(2, "Zulu")];
    const groups = groupHandCards([card("a", 1), card("z", 2)], decks, 2);
    expect(groups.map((g) => g.deck.name)).toEqual(["Zulu", "Alpha"]);
  });

  it("orders the others by deck name", () => {
    const decks = [deck(1, "Mid"), deck(2, "Zulu"), deck(3, "Alpha")];
    const groups = groupHandCards(
      [card("a", 1), card("b", 2), card("c", 3)],
      decks,
      null,
    );
    expect(groups.map((g) => g.deck.name)).toEqual(["Alpha", "Mid", "Zulu"]);
  });

  it("follows each deck's card order", () => {
    const decks = [deck(1, "D", order({ sortDescending: true }))];
    const groups = groupHandCards([card("Bolt", 1), card("Zap", 1)], decks, 1);
    expect(groups[0].cards.map((c) => c.title)).toEqual(["Zap", "Bolt"]);
  });

  it("leaves out an empty home deck", () => {
    const decks = [deck(1, "Home"), deck(2, "Other")];
    const groups = groupHandCards([card("x", 2)], decks, 1);
    expect(groups.map((g) => g.deck.idDeck)).toEqual([2]);
  });
});

describe("stackTop", () => {
  it("is the card with the highest id", () => {
    const cards = [{ idCard: 3 }, { idCard: 9 }, { idCard: 5 }];
    expect(stackTop(cards)).toEqual({ idCard: 9 });
  });

  it("is null for an empty stack", () => {
    expect(stackTop([])).toBeNull();
  });
});

describe("trackStep", () => {
  const order = (active?: number) =>
    [1, 2, 3].map((idCard) => ({ idCard, isSelected: idCard === active }));

  it("starts at the first card going forward and the last going back", () => {
    expect(trackStep(order(), 1)).toBe(1);
    expect(trackStep(order(), -1)).toBe(3);
  });

  it("steps one card from the active one", () => {
    expect(trackStep(order(2), 1)).toBe(3);
    expect(trackStep(order(2), -1)).toBe(1);
  });

  it("stops at either end", () => {
    expect(trackStep(order(3), 1)).toBeNull();
    expect(trackStep(order(1), -1)).toBeNull();
  });

  it("has nowhere to go with no cards", () => {
    expect(trackStep([], 1)).toBeNull();
    expect(trackStep([], -1)).toBeNull();
  });
});

describe("trackOrder and otherGroups", () => {
  const c = (idCard: number, isSelectable: boolean) => ({
    idCard,
    isSelectable,
  });
  const groups = [
    { deck: deck(1, "One"), cards: [c(1, true), c(2, false), c(3, true)] },
    { deck: deck(2, "Two"), cards: [c(4, false)] },
    { deck: deck(3, "Three"), cards: [c(5, true)] },
  ];

  it("lists the selectable cards in the order the groups show them", () => {
    expect(trackOrder(groups).map((x) => x.idCard)).toEqual([1, 3, 5]);
  });

  it("keeps only the other cards, and drops a group left empty", () => {
    const others = otherGroups(groups);
    expect(others.map((g) => g.deck.idDeck)).toEqual([1, 2]);
    expect(others.map((g) => g.cards.map((x) => x.idCard))).toEqual([[2], [4]]);
  });
});
