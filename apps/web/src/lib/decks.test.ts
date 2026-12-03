import { describe, it } from "node:test";
import { expect } from "expect";

import type { DeckOrder } from "./deck-schemas";
import {
  cardFieldValue,
  cardTags,
  deckOrderSummary,
  designLabel,
  groupCards,
  groupingChoices,
  hideValues,
  propertyKeys,
  sameSortGroup,
  sortCards,
  valueLabel,
  valueToken,
  type SortableCard,
} from "./decks";

let nextId = 1;
const card = (title: string, over: Partial<SortableCard> = {}): SortableCard => ({
  id: nextId++,
  title,
  tags: [],
  sortOrder: null,
  kind: "STATIC",
  cardTypeTitle: null,
  copies: null,
  counterMax: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  properties: {},
  ...over,
});

const order = (over: Partial<DeckOrder> = {}): DeckOrder => ({
  groupBy: [],
  sortColumn: "title",
  sortDescending: false,
  ...over,
});

const titles = (cards: SortableCard[]) => cards.map((c) => c.title);

// A spell list: two classes, levels as numbers, one level typed as text, one
// spell of legend and one with no level at all.
const spells = () => [
  card("Sleep", { cardTypeTitle: "Magic-User", properties: { level: 1 } }),
  card("Bless", { cardTypeTitle: "Cleric", properties: { level: 2 } }),
  card("Wish", { cardTypeTitle: "Magic-User", properties: { level: "10" } }),
  card("Cure Light Wounds", { cardTypeTitle: "Cleric", properties: { level: 1 } }),
  card("Light", { cardTypeTitle: "Cleric", properties: { level: 1 } }),
  card("Gate", { cardTypeTitle: "Magic-User", properties: { level: "Legend" } }),
  card("Cantrip", { cardTypeTitle: "Magic-User" }),
  card("Fireball", { cardTypeTitle: "Magic-User", properties: { level: 3 } }),
];

describe("cardFieldValue", () => {
  it("reads numbers, numeric text as numbers, other text, and no value", () => {
    const value = (properties: Record<string, unknown>) =>
      cardFieldValue(card("x", { properties }), "property:level");
    expect(value({ level: 3 })).toBe(3);
    expect(value({ level: "10" })).toBe(10);
    expect(value({ level: " 2.5 " })).toBe(2.5);
    expect(value({ level: "Legend" })).toBe("Legend");
    expect(value({ level: true })).toBe("true");
    expect(value({ level: null })).toBeNull();
    expect(value({ level: [1] })).toBeNull();
    expect(value({ level: { n: 1 } })).toBeNull();
    expect(value({})).toBeNull();
    expect(value({ level: "" })).toBeNull();
  });

  it("reads a card's type by its title and its kind", () => {
    const one = card("x", { cardTypeTitle: "Cleric", kind: "TAPPABLE" });
    expect(cardFieldValue(one, "card_type")).toBe("Cleric");
    expect(cardFieldValue(one, "kind")).toBe("TAPPABLE");
    expect(cardFieldValue(card("y"), "card_type")).toBeNull();
  });
});

describe("sortCards", () => {
  it("groups by card type then a property, then sorts by title", () => {
    const sorted = sortCards(spells(), order({ groupBy: ["card_type", "property:level"] }));
    expect(titles(sorted)).toEqual([
      "Cure Light Wounds",
      "Light",
      "Bless",
      "Sleep",
      "Fireball",
      "Wish",
      "Gate",
      "Cantrip",
    ]);
  });

  it("orders property values: numbers, numeric text with them, other text, then none", () => {
    const sorted = sortCards(spells(), order({ groupBy: ["property:level"] }));
    expect(titles(sorted)).toEqual([
      "Cure Light Wounds",
      "Light",
      "Sleep",
      "Bless",
      "Fireball",
      "Wish",
      "Gate",
      "Cantrip",
    ]);
  });

  it("ungrouped, sorts by the sort field alone", () => {
    const sorted = sortCards(spells(), order({ groupBy: ["card_type"] }), { grouped: false });
    expect(titles(sorted)).toEqual([
      "Bless",
      "Cantrip",
      "Cure Light Wounds",
      "Fireball",
      "Gate",
      "Light",
      "Sleep",
      "Wish",
    ]);
  });

  it("sorts by a property with no value last, whichever way it runs", () => {
    const up = sortCards(spells(), order({ sortColumn: "property:level" }));
    expect(titles(up).slice(-3)).toEqual(["Wish", "Gate", "Cantrip"]);
    const down = sortCards(spells(), order({ sortColumn: "property:level", sortDescending: true }));
    expect(titles(down).slice(0, 3)).toEqual(["Gate", "Wish", "Fireball"]);
    expect(titles(down).at(-1)).toBe("Cantrip");
  });

  it("groups kinds as Static, Spendable, Tappable", () => {
    const cards = [
      card("A", { kind: "TAPPABLE" }),
      card("B", { kind: "STATIC" }),
      card("C", { kind: "SPENDABLE" }),
    ];
    expect(titles(sortCards(cards, order({ groupBy: ["kind"] })))).toEqual(["B", "C", "A"]);
  });

  it("keeps nulls last in both directions and falls back to the id", () => {
    const cards = [
      card("No copies"),
      card("Two", { copies: 2 }),
      card("Five", { copies: 5 }),
      card("Also two", { copies: 2 }),
    ];
    expect(titles(sortCards(cards, order({ sortColumn: "copies" })))).toEqual([
      "Two",
      "Also two",
      "Five",
      "No copies",
    ]);
    expect(titles(sortCards(cards, order({ sortColumn: "copies", sortDescending: true })))).toEqual(
      ["Five", "Two", "Also two", "No copies"],
    );
  });

  it("returns a new array", () => {
    const cards = spells();
    const before = titles(cards);
    expect(sortCards(cards, order())).not.toBe(cards);
    expect(titles(cards)).toEqual(before);
  });
});

describe("groupCards", () => {
  it("heads each run of sorted cards with its values", () => {
    const by = order({ groupBy: ["card_type", "property:level"] });
    const groups = groupCards(sortCards(spells(), by), by);
    expect(groups.map((g) => [g.heading, titles(g.cards)])).toEqual([
      ["Cleric › Level 1", ["Cure Light Wounds", "Light"]],
      ["Cleric › Level 2", ["Bless"]],
      ["Magic-User › Level 1", ["Sleep"]],
      ["Magic-User › Level 3", ["Fireball"]],
      ["Magic-User › Level 10", ["Wish"]],
      ["Magic-User › Legend", ["Gate"]],
      ["Magic-User › No level", ["Cantrip"]],
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
  });

  it("is one unheaded group when the deck has no groupings", () => {
    const groups = groupCards(sortCards(spells(), order()), order());
    expect(groups).toHaveLength(1);
    expect(groups[0].heading).toBe("");
    expect(groups[0].cards).toHaveLength(8);
    expect(groupCards([], order())).toEqual([]);
  });
});

describe("groups whose values differ only in case or accents", () => {
  it("keeps one contiguous group per exact value, which sameSortGroup agrees with", () => {
    const by = order({ groupBy: ["property:school"] });
    const cards = [
      card("C", { properties: { school: "Fire" } }),
      card("A", { properties: { school: "fire" } }),
      card("B", { properties: { school: "Fire" } }),
      card("D", { properties: { school: "Évocation" } }),
      card("E", { properties: { school: "Evocation" } }),
    ];
    const groups = groupCards(sortCards(cards, by), by);
    expect(groups.map((g) => [g.heading, titles(g.cards)])).toEqual([
      ["Evocation", ["E"]],
      ["Évocation", ["D"]],
      ["Fire", ["B", "C"]],
      ["fire", ["A"]],
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
    const [fireC, fireA, fireB] = cards;
    expect(sameSortGroup(fireC, fireB, by)).toBe(true);
    expect(sameSortGroup(fireC, fireA, by)).toBe(false);
    expect(sameSortGroup(cards[3], cards[4], by)).toBe(false);
    expect(groupingChoices(cards, by)[0].values.map((v) => [v.label, v.count])).toEqual([
      ["Evocation", 1],
      ["Évocation", 1],
      ["Fire", 2],
      ["fire", 1],
    ]);
  });
});

describe("valueLabel", () => {
  it("names each kind of value as a heading part", () => {
    expect(valueLabel("property:spell_level", 3)).toBe("Spell level 3");
    expect(valueLabel("property:level", "Legend")).toBe("Legend");
    expect(valueLabel("property:spell_level", null)).toBe("No spell level");
    expect(valueLabel("card_type", "Cleric")).toBe("Cleric");
    expect(valueLabel("card_type", null)).toBe("No card type");
    expect(valueLabel("kind", "SPENDABLE")).toBe("Spendable");
  });
});

describe("sameSortGroup", () => {
  it("is one group with no groupings, and otherwise compares every grouping", () => {
    const [sleep, bless, wish, cure, light] = spells();
    expect(sameSortGroup(sleep, bless, order())).toBe(true);
    const by = order({ groupBy: ["card_type", "property:level"] });
    expect(sameSortGroup(cure, light, by)).toBe(true);
    expect(sameSortGroup(cure, bless, by)).toBe(false);
    expect(sameSortGroup(sleep, cure, by)).toBe(false);
    expect(
      sameSortGroup(
        wish,
        card("x", { cardTypeTitle: "Magic-User", properties: { level: 10 } }),
        by,
      ),
    ).toBe(true);
  });
});

describe("hideValues", () => {
  it("leaves out cards with a hidden value, and a token no card has hides nothing", () => {
    const by = order({ groupBy: ["card_type", "property:level"] });
    const cards = spells();
    expect(titles(hideValues(cards, by, { card_type: [valueToken("Cleric")] })).sort()).toEqual([
      "Cantrip",
      "Fireball",
      "Gate",
      "Sleep",
      "Wish",
    ]);
    expect(
      titles(hideValues(cards, by, { "property:level": [valueToken(1), valueToken(null)] })).sort(),
    ).toEqual(["Bless", "Fireball", "Gate", "Wish"]);
    expect(hideValues(cards, by, { card_type: [valueToken("Druid")] })).toHaveLength(8);
    // A grouping the deck no longer has hides nothing.
    expect(hideValues(cards, order(), { card_type: [valueToken("Cleric")] })).toHaveLength(8);
  });
});

describe("groupingChoices", () => {
  it("lists each grouping's values in order with how many cards have each", () => {
    const by = order({ groupBy: ["card_type", "property:level"] });
    expect(groupingChoices(spells(), by)).toEqual([
      {
        field: "card_type",
        label: "Card type",
        values: [
          { token: valueToken("Cleric"), label: "Cleric", count: 3 },
          { token: valueToken("Magic-User"), label: "Magic-User", count: 5 },
        ],
      },
      {
        field: "property:level",
        label: "Level",
        values: [
          { token: valueToken(1), label: "Level 1", count: 3 },
          { token: valueToken(2), label: "Level 2", count: 1 },
          { token: valueToken(3), label: "Level 3", count: 1 },
          { token: valueToken(10), label: "Level 10", count: 1 },
          { token: valueToken("Legend"), label: "Legend", count: 1 },
          { token: valueToken(null), label: "No level", count: 1 },
        ],
      },
    ]);
  });
});

describe("propertyKeys", () => {
  it("lists every top-level key the cards' properties have once, sorted", () => {
    expect(
      propertyKeys([
        { properties: { level: 1, range: "Touch" } },
        { properties: {} },
        { properties: { level: 2, class: "Cleric" } },
      ]),
    ).toEqual(["class", "level", "range"]);
  });
});

describe("deckOrderSummary", () => {
  it("names the groupings, then the sort field", () => {
    expect(deckOrderSummary(order({ groupBy: ["card_type", "property:level"] }))).toBe(
      "Grouped by Card type › Level, then Title",
    );
    expect(
      deckOrderSummary(
        order({ groupBy: ["kind"], sortColumn: "property:spell_level", sortDescending: true }),
      ),
    ).toBe("Grouped by Kind, then Spell level, descending");
  });

  it("names the sort field alone with no groupings", () => {
    expect(deckOrderSummary(order())).toBe("By Title");
    expect(deckOrderSummary(order({ sortColumn: "card_type", sortDescending: true }))).toBe(
      "By Card type, descending",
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
