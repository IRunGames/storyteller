import { describe, it } from "node:test";
import { expect } from "expect";

import {
  SORT_COLUMNS,
  cardFieldsSchema,
  cardFormSchema,
  deckFieldsSchema,
  deckOwnerSchema,
  sameDeckOwner,
} from "./deck-schemas";

const validCard = {
  title: "Cleave",
  description: "",
  kind: "STATIC",
  idCardType: null,
  isSelectable: true,
  tags: ["combat"],
  copies: null,
  counterMax: null,
  faceImageUrl: null,
  properties: {},
  rolls: [],
};

const validDeck = {
  name: "Martial",
  description: "",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  groupBy: [],
  sortColumn: "title",
  sortDescending: false,
  statBlockNeeds: [],
};

describe("deck schemas", () => {
  it("a face image must be http(s)", () => {
    expect(cardFieldsSchema.safeParse(validCard).success).toBe(true);
    for (const faceImageUrl of ["javascript:alert(1)", "data:image/png;base64,AA"]) {
      expect(cardFieldsSchema.safeParse({ ...validCard, faceImageUrl }).success).toBe(false);
    }
    expect(
      cardFieldsSchema.safeParse({
        ...validCard,
        faceImageUrl: "https://x.example/a.png",
      }).success,
    ).toBe(true);
  });

  it("a card's rolls are tidied and checked as a roll is", () => {
    const rolls = [{ label: " Damage ", dice: "2D6", stat: "stats.str" }];
    expect(cardFieldsSchema.parse({ ...validCard, rolls }).rolls).toEqual([
      { label: "Damage", dice: "2d6", stat: "stats.str" },
    ]);
    expect(
      cardFieldsSchema.safeParse({
        ...validCard,
        rolls: [{ label: "Nothing", dice: "", stat: "" }],
      }).error?.issues[0].path,
    ).toEqual(["rolls", 0, "dice"]);
  });

  it("a card's tags are kept once each, in first-seen order, case-sensitively", () => {
    const result = cardFieldsSchema.parse({
      ...validCard,
      tags: ["fire", " ice ", "fire", "Fire", "ice"],
    });
    expect(result.tags).toEqual(["fire", "ice", "Fire"]);
  });

  it("a deck needs a name", () => {
    const result = deckFieldsSchema.safeParse({ ...validDeck, name: "   " });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe("Give the deck a name.");
  });

  it("sort column must be one of SORT_COLUMNS", () => {
    for (const sortColumn of SORT_COLUMNS) {
      expect(deckFieldsSchema.safeParse({ ...validDeck, sortColumn }).success).toBe(true);
    }
    expect(deckFieldsSchema.safeParse({ ...validDeck, sortColumn: "id_deck" }).success).toBe(false);
  });

  it("sorts by a property named by a key of 1 to 60 characters", () => {
    const sorts = (sortColumn: string) =>
      deckFieldsSchema.safeParse({ ...validDeck, sortColumn }).success;
    expect(sorts("property:level")).toBe(true);
    expect(sorts("property:spell school")).toBe(true);
    expect(sorts(`property:${"x".repeat(60)}`)).toBe(true);
    expect(sorts(`property:${"x".repeat(61)}`)).toBe(false);
    expect(sorts("property:")).toBe(false);
    expect(sorts("property: level")).toBe(false);
    expect(sorts("property:level ")).toBe(false);
  });

  it("groups by card type, kind or a property, at most three and none twice", () => {
    const groups = (groupBy: string[]) =>
      deckFieldsSchema.safeParse({ ...validDeck, groupBy }).success;
    expect(groups([])).toBe(true);
    expect(groups(["card_type", "property:level", "kind"])).toBe(true);
    expect(groups(["title"])).toBe(false);
    expect(groups(["property:"])).toBe(false);
    expect(groups(["kind", "card_type", "property:a", "property:b"])).toBe(false);
    expect(groups(["kind", "kind"])).toBe(false);
  });
});

describe("a deck's stat block needs", () => {
  it("are checked with the deck", () => {
    const needs = [
      { idSystem: 3, group: "stats" },
      { idSystem: 4, group: "attack" },
    ];
    expect(deckFieldsSchema.parse({ ...validDeck, statBlockNeeds: needs }).statBlockNeeds).toEqual(
      needs,
    );
    expect(deckFieldsSchema.safeParse({ ...validDeck, statBlockNeeds: undefined }).success).toBe(
      false,
    );
    const twice = deckFieldsSchema.safeParse({
      ...validDeck,
      statBlockNeeds: [needs[0], { idSystem: 4, group: "stats" }],
    });
    expect(twice.error?.issues[0]).toMatchObject({
      path: ["statBlockNeeds", 1, "group"],
      message: "This deck already needs a stat block named stats.",
    });
  });
});

describe("deck owners", () => {
  it("are the designs or one story", () => {
    expect(deckOwnerSchema.parse({ design: true })).toEqual({ design: true });
    expect(deckOwnerSchema.parse({ idStory: 7 })).toEqual({ idStory: 7 });
    // A system and the catalog no longer own decks: designs belong to no one.
    for (const owner of [
      { idSystem: 7 },
      { catalog: true },
      { design: false },
      { idStory: 2 ** 40 },
      {},
    ]) {
      expect(deckOwnerSchema.safeParse(owner).success).toBe(false);
    }
  });

  it("are the same when both are the designs or both the same story", () => {
    expect(sameDeckOwner({ design: true }, { design: true })).toBe(true);
    expect(sameDeckOwner({ idStory: 3 }, { idStory: 3 })).toBe(true);
    expect(sameDeckOwner({ idStory: 3 }, { idStory: 4 })).toBe(false);
    expect(sameDeckOwner({ design: true }, { idStory: 3 })).toBe(false);
    expect(sameDeckOwner({ idStory: 3 }, { design: true })).toBe(false);
  });
});

describe("cardFormSchema", () => {
  const form = {
    title: "Cleave",
    description: "",
    kind: "STATIC",
    idCardType: "",
    isSelectable: true,
    tags: "combat, melee,",
    copies: "",
    counterMax: "  ",
    faceImageUrl: "",
    properties: " ",
    rolls: [],
  };

  it("turns blanks into null and the tag text into tags", () => {
    expect(cardFormSchema.parse(form)).toMatchObject({
      idCardType: null,
      copies: null,
      counterMax: null,
      faceImageUrl: null,
      properties: {},
      tags: ["combat", "melee"],
    });
  });

  it("takes the rolls as they are, and reports a bad one on its field", () => {
    const rolls = [{ label: " Damage ", dice: "2D6", stat: "stats.str" }];
    expect(cardFormSchema.parse({ ...form, rolls }).rolls).toEqual([
      { label: "Damage", dice: "2d6", stat: "stats.str" },
    ]);
    const bad = cardFormSchema.safeParse({
      ...form,
      rolls: [{ label: "", dice: "1d6", stat: "" }],
    });
    expect(bad.error?.issues[0]).toMatchObject({
      path: ["rolls", 0, "label"],
      message: "Name the roll.",
    });
  });

  it("reads properties as a JSON object, and says so on the field when they are not one", () => {
    expect(
      cardFormSchema.parse({
        ...form,
        properties: '{ "range": "120\'", "level": 1, "reversible": true }',
      }).properties,
    ).toEqual({ range: "120'", level: 1, reversible: true });
    for (const properties of ["[1, 2]", '"text"', "null", "{range: 1}", "12"]) {
      const result = cardFormSchema.safeParse({ ...form, properties });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({
        path: ["properties"],
        message: expect.stringMatching(/JSON object/),
      });
    }
    const huge = JSON.stringify({ text: "x".repeat(10_001) });
    expect(
      cardFormSchema.safeParse({ ...form, properties: huge }).error?.issues[0].message,
    ).toMatch(/under 10,000 characters/);
  });

  it("reads whole numbers", () => {
    expect(cardFormSchema.parse({ ...form, copies: "4", idCardType: "9" })).toMatchObject({
      copies: 4,
      idCardType: 9,
    });
  });

  it("says what is wrong with a non-numeric entry, on its field", () => {
    const result = cardFormSchema.safeParse({
      ...form,
      copies: "abc",
      counterMax: "1.5",
    });
    const messages = Object.fromEntries(
      result.error?.issues.map((issue) => [issue.path.join("."), issue.message]) ?? [],
    );
    expect(messages).toEqual({
      copies: "Enter a whole number, or leave it blank.",
      counterMax: "Enter a whole number, or leave it blank.",
    });
  });

  it("keeps a repeated tag once", () => {
    expect(cardFormSchema.parse({ ...form, tags: "a, b, a ,a" }).tags).toEqual(["a", "b"]);
  });

  it("puts a bad tag on the tags field itself", () => {
    const result = cardFormSchema.safeParse({
      ...form,
      tags: `ok, ${"x".repeat(41)}`,
    });
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(["tags"]);
  });
});
