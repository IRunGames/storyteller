import { describe, it } from "node:test";
import { expect } from "expect";

import type { DeckOrder } from "./deck-schemas";
import {
  cardTags,
  deckOrderSummary,
  designLabel,
  sameSortGroup,
  sortCards,
  type SortableCard,
} from "./decks";

let nextId = 1;
const card = (title: string, tags: string[], over: Partial<SortableCard> = {}): SortableCard => ({
  id: nextId++,
  title,
  tags,
  sortOrder: null,
  kind: "STATIC",
  cardTypeTitle: null,
  copies: null,
  counterMax: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

const order = (over: Partial<DeckOrder> = {}): DeckOrder => ({
  sortByTags: true,
  sortTags: [],
  sortColumn: "title",
  sortDescending: false,
  ...over,
});

const titles = (cards: SortableCard[]) => cards.map((c) => c.title);

describe("sortCards", () => {
  const cards = () => [
    card("Lucky Coin", []),
    card("Ward", ["magic"]),
    card("Flame Blade", ["combat", "magic"]),
    card("Parry", ["combat"]),
    card("Cleave", ["combat"]),
  ];

  it("groups by each card's own sorted tags when no tags are listed", () => {
    expect(titles(sortCards(cards(), order()))).toEqual([
      "Cleave",
      "Parry",
      "Flame Blade",
      "Ward",
      "Lucky Coin",
    ]);
  });

  it("puts cards carrying a listed tag first", () => {
    expect(titles(sortCards(cards(), order({ sortTags: ["magic"] })))).toEqual([
      "Flame Blade",
      "Ward",
      "Cleave",
      "Parry",
      "Lucky Coin",
    ]);
  });

  it("orders cards inside a listed-tag group by the sort column, not their own tags", () => {
    const group = () => [card("Zap", ["magic"]), card("Arc", ["magic", "zeta"])];
    const base = order({ sortTags: ["magic"], sortColumn: "title" });
    expect(titles(sortCards(group(), base))).toEqual(["Arc", "Zap"]);
    expect(titles(sortCards(group(), { ...base, sortDescending: true }))).toEqual(["Zap", "Arc"]);
  });

  it("sorts by the column alone when not sorting by tags", () => {
    expect(titles(sortCards(cards(), order({ sortByTags: false })))).toEqual([
      "Cleave",
      "Flame Blade",
      "Lucky Coin",
      "Parry",
      "Ward",
    ]);
  });

  it("keeps nulls last in both directions", () => {
    const list = [
      card("A", [], { copies: 3 }),
      card("B", [], { copies: null }),
      card("C", [], { copies: 1 }),
    ];
    const base = { sortByTags: false, sortColumn: "copies" } as const;
    expect(titles(sortCards(list, order(base)))).toEqual(["C", "A", "B"]);
    expect(titles(sortCards(list, order({ ...base, sortDescending: true })))).toEqual([
      "A",
      "C",
      "B",
    ]);
  });

  it("falls back to the card's id on equal keys and returns a new array", () => {
    const list = [card("Same", [], { id: 9 }), card("Same", [], { id: 2 })];
    const sorted = sortCards(list, order({ sortByTags: false }));
    expect(sorted.map((c) => c.id)).toEqual([2, 9]);
    expect(sorted).not.toBe(list);
    expect(list[0].id).toBe(9);
  });
});

describe("sameSortGroup", () => {
  const fire = card("Fire", ["fire"]);
  const fire2 = card("Fire 2", ["fire", "x"]);
  const ice = card("Ice", ["ice"]);
  const none = card("None", []);

  it("is one group when Sort by tags is off", () => {
    expect(sameSortGroup(fire, ice, order({ sortByTags: false }))).toBe(true);
  });

  it("groups cards by the first listed tag they carry", () => {
    const listed = order({ sortTags: ["fire", "ice"] });
    expect(sameSortGroup(fire, fire2, listed)).toBe(true);
    expect(sameSortGroup(fire, ice, listed)).toBe(false);
  });

  it("puts every card with none of the listed tags together only when their own tags match", () => {
    const listed = order({ sortTags: ["fire"] });
    expect(sameSortGroup(ice, none, listed)).toBe(false);
    expect(sameSortGroup(ice, card("Ice 2", ["ice"]), listed)).toBe(true);
    expect(sameSortGroup(none, card("Bare", []), listed)).toBe(true);
  });

  it("groups by each card's own tags when no tags are listed", () => {
    expect(sameSortGroup(fire, ice, order())).toBe(false);
    expect(sameSortGroup(fire, card("Fire 3", ["fire"]), order())).toBe(true);
  });
});

describe("deckOrderSummary", () => {
  it("says the tags come first when they do, then the column", () => {
    expect(deckOrderSummary(order())).toBe("By tags, then Title");
    expect(deckOrderSummary(order({ sortTags: ["level 1", "level 2"] }))).toBe(
      "By tags (level 1, level 2), then Title",
    );
  });

  it("names at most three sort tags", () => {
    expect(
      deckOrderSummary(order({ sortTags: ["a", "b", "c", "d"], sortColumn: "sort_order" })),
    ).toBe("By tags (a, b, c…), then Manual order");
  });

  it("names the column alone with tags off, and says when it runs backwards", () => {
    expect(deckOrderSummary(order({ sortByTags: false, sortColumn: "card_type" }))).toBe(
      "By Card type",
    );
    expect(deckOrderSummary(order({ sortByTags: false, sortDescending: true }))).toBe(
      "By Title, descending",
    );
    expect(deckOrderSummary(order({ sortDescending: true }))).toBe(
      "By tags, then Title, descending",
    );
  });
});

describe("designLabel", () => {
  it("names a design with its version and how many cards it has", () => {
    expect(designLabel({ name: "Basic D&D Spells", version: 3, cardCount: 201 })).toBe(
      "Basic D&D Spells · v3 · 201 cards",
    );
    expect(designLabel({ name: "Relic", version: 1, cardCount: 1 })).toBe("Relic · v1 · 1 card");
    expect(designLabel({ name: "Empty", version: 2, cardCount: 0 })).toBe("Empty · v2 · 0 cards");
  });
});

describe("cardTags", () => {
  it("lists every tag the cards carry once, sorted", () => {
    expect(
      cardTags([{ tags: ["level 2", "arcane"] }, { tags: [] }, { tags: ["arcane", "level 1"] }]),
    ).toEqual(["arcane", "level 1", "level 2"]);
  });
});
