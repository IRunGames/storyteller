import { describe, it } from "node:test";
import { expect } from "expect";

import {
  drawSchema,
  LAYOUT_LABELS,
  OFFERED_LAYOUTS,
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
  const ok = { name: "Hand", layout: "grid", idDeck: null, slots: [] };

  it("accepts a valid hand", () => {
    expect(handFieldsSchema.safeParse(ok).success).toBe(true);
  });

  it("refuses a blank name", () => {
    const r = handFieldsSchema.safeParse({ ...ok, name: "   " });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("Name the hand.");
  });

  it("accepts all eight layouts", () => {
    expect(OFFERED_LAYOUTS).toHaveLength(8);
    for (const layout of OFFERED_LAYOUTS)
      expect(handFieldsSchema.safeParse({ ...ok, layout }).success).toBe(true);
  });

  it("names each offered layout", () => {
    expect(LAYOUT_LABELS).toEqual({
      grid: "Grid",
      block: "Row",
      "block-vertical": "Column",
      stack: "Stack",
      select: "Select",
      track: "Track",
      current: "Current effects",
      character: "Equipment",
    });
  });

  describe("slots", () => {
    const message = (slots: string[]) =>
      handFieldsSchema.safeParse({ ...ok, slots }).error?.issues[0].message;

    it("refuses a blank name", () => {
      expect(message([" "])).toBe("Name the slot.");
    });

    it("refuses a name over 40 characters", () => {
      expect(message(["x".repeat(41)])).toBe("A slot name is at most 40 characters.");
      expect(handFieldsSchema.safeParse({ ...ok, slots: ["x".repeat(40)] }).success).toBe(true);
    });

    it("refuses more than 12 slots", () => {
      const names = Array.from({ length: 13 }, (_, n) => `Slot ${n}`);
      expect(message(names)).toBe("A hand has at most 12 slots.");
    });

    it("refuses two names that are the same once trimmed", () => {
      const r = handFieldsSchema.safeParse({
        ...ok,
        slots: ["Head", " Head "],
      });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0].message).toBe("Each slot needs its own name.");
      expect(r.error?.issues[0].path).toEqual(["slots"]);
    });

    it("trims each name", () => {
      const r = handFieldsSchema.safeParse({ ...ok, slots: [" Belt "] });
      expect(r.success && r.data.slots).toEqual(["Belt"]);
    });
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

  it("takes a deck by its id, or none for the hand's home deck", () => {
    expect(drawSchema.safeParse({ count: 1, tag: null, idDeck: 5 }).success).toBe(true);
    expect(drawSchema.safeParse({ count: 1, tag: null }).success).toBe(true);
    expect(drawSchema.safeParse({ count: 1, tag: null, idDeck: 1.5 }).success).toBe(false);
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
    expect(pickSchema.safeParse({ idDeck: 1, deckCards: [], fromDiscard: [3] }).success).toBe(true);
  });

  it("names a deck card by idDeckCard, never by a design card's id", () => {
    expect(
      pickSchema.safeParse({
        idDeck: 1,
        deckCards: [{ idCardDesign: 2, quantity: 1 }],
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
