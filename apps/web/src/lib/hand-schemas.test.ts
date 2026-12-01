import { describe, it } from "node:test";
import { expect } from "expect";

import {
  drawSchema,
  handFieldsSchema,
  handOwnerSchema,
  HAND_LAYOUTS,
  pickSchema,
} from "./hand-schemas";

describe("HAND_LAYOUTS", () => {
  it("matches the seeded hand type ids", () => {
    expect(HAND_LAYOUTS).toEqual({
      grid: -1,
      block: -2,
      "block-vertical": -3,
      character: -4,
      select: -5,
      track: -6,
      current: -7,
      stack: -8,
    });
  });
});

describe("handFieldsSchema", () => {
  const ok = { name: "Hand", layout: "grid", idDeck: null };

  it("accepts a valid hand", () => {
    expect(handFieldsSchema.safeParse(ok).success).toBe(true);
  });

  it("refuses a blank name", () => {
    const r = handFieldsSchema.safeParse({ ...ok, name: "   " });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("Name the hand.");
  });

  it("refuses the select layout in this slice", () => {
    expect(
      handFieldsSchema.safeParse({ ...ok, layout: "select" }).success,
    ).toBe(false);
  });
});

describe("handOwnerSchema", () => {
  it("takes an element or a scene element", () => {
    expect(handOwnerSchema.safeParse({ idElement: 1 }).success).toBe(true);
    expect(handOwnerSchema.safeParse({ idSceneElement: 2 }).success).toBe(true);
    expect(handOwnerSchema.safeParse({}).success).toBe(false);
  });
});

describe("drawSchema", () => {
  it("accepts 1 to 20 cards", () => {
    expect(drawSchema.safeParse({ count: 1, tag: null }).success).toBe(true);
    expect(drawSchema.safeParse({ count: 20, tag: "x" }).success).toBe(true);
  });

  it("refuses 0 and 21", () => {
    expect(drawSchema.safeParse({ count: 0, tag: null }).success).toBe(false);
    expect(drawSchema.safeParse({ count: 21, tag: null }).success).toBe(false);
  });
});

describe("pickSchema", () => {
  it("refuses a pick with no cards", () => {
    const r = pickSchema.safeParse({
      idDeck: 1,
      deckCards: [],
      fromDiscard: [],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("Choose at least one card.");
  });

  it("accepts deck cards or discard cards", () => {
    expect(
      pickSchema.safeParse({
        idDeck: 1,
        deckCards: [{ idDeckCard: 2, quantity: 1 }],
        fromDiscard: [],
      }).success,
    ).toBe(true);
    expect(
      pickSchema.safeParse({ idDeck: 1, deckCards: [], fromDiscard: [3] })
        .success,
    ).toBe(true);
  });

  it("names a deck card by idDeckCard, never by a design card's id", () => {
    expect(
      pickSchema.safeParse({
        idDeck: 1,
        deckCards: [{ idCardStock: 2, quantity: 1 }],
        fromDiscard: [],
      }).success,
    ).toBe(false);
  });

  it("refuses a pick whose deck cards are not listed as deckCards", () => {
    expect(
      pickSchema.safeParse({
        idDeck: 1,
        stocks: [{ idDeckCard: 2, quantity: 1 }],
        fromDiscard: [],
      }).success,
    ).toBe(false);
  });
});
