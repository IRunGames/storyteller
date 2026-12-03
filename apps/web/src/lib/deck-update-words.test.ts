import { describe, it } from "node:test";
import { expect } from "expect";

import {
  dealtLine,
  fieldLabel,
  fieldValue,
  followingLine,
  replaceLossLines,
} from "./deck-update-words";

describe("fieldLabel", () => {
  it("names a field as the deck form and the card dialog do", () => {
    expect(fieldLabel("settings", "name")).toBe("Name");
    expect(fieldLabel("settings", "description")).toBe("Description");
    expect(fieldLabel("settings", "spent_returns_directly")).toBe("Spent cards return directly");
    expect(fieldLabel("settings", "sort_column")).toBe("Sort by");
    expect(fieldLabel("settings", "sort_descending")).toBe("Direction");
    expect(fieldLabel("settings", "group_by")).toBe("Groups");
    expect(fieldLabel("cardType", "type_title")).toBe("Title");
    expect(fieldLabel("changedCard", "description")).toBe("Text");
    expect(fieldLabel("removedCard", "card_type")).toBe("Card type");
    expect(fieldLabel("changedCard", "face_image_url")).toBe("Face image address");
    expect(fieldLabel("handTemplate", "name")).toBe("Name");
    expect(fieldLabel("handTemplate", "layout")).toBe("Layout");
    expect(fieldLabel("handTemplate", "starting_draw")).toBe("Starting cards");
  });

  it("names the stat blocks a deck needs", () => {
    expect(fieldLabel("settings", "stat_block_needs")).toBe("Stat blocks needed");
  });

  it("names a field it does not know from its key", () => {
    expect(fieldLabel("changedCard", "flavour_text")).toBe("Flavour text");
  });
});

describe("fieldValue", () => {
  it("shows the stat blocks a deck needs by name, and a card's rolls by what they roll", () => {
    expect(
      fieldValue("stat_block_needs", [
        { idSystem: 3, group: "stats" },
        { idSystem: 3, group: "attack" },
      ]),
    ).toBe("stats, attack");
    expect(
      fieldValue("rolls", [
        { label: "Heal", dice: "1d6+1", stat: "" },
        { label: "Damage", dice: "2d6", stat: "stats.str" },
      ]),
    ).toBe("Heal: 1d6+1; Damage: 2d6 + stats.str");
    expect(fieldValue("stat_block_needs", [])).toBe("None");
    expect(fieldValue("rolls", [])).toBe("None");
  });

  it("shows kinds, the card order and yes or no in words", () => {
    expect(fieldValue("kind", "SUPPLY")).toBe("Supply");
    expect(fieldValue("kind", "TAPPABLE")).toBe("Tappable");
    expect(fieldValue("sort_column", "sort_order")).toBe("Manual order");
    expect(fieldValue("sort_column", "property:spell_level")).toBe("Spell level (property)");
    expect(fieldValue("group_by", ["card_type", "property:level"])).toBe("Card type › Level");
    expect(fieldValue("group_by", [])).toBe("None");
    expect(fieldValue("sort_descending", true)).toBe("Descending");
    expect(fieldValue("sort_descending", false)).toBe("Ascending");
    expect(fieldValue("is_selectable", false)).toBe("No");
  });

  it("shows nothing as None, a card without a limit as Unlimited, and lists joined", () => {
    expect(fieldValue("description", null)).toBe("None");
    expect(fieldValue("description", "")).toBe("None");
    expect(fieldValue("tags", [])).toBe("None");
    expect(fieldValue("tags", ["Cleric", "Level 1"])).toBe("Cleric, Level 1");
    expect(fieldValue("copies", null)).toBe("Unlimited");
    expect(fieldValue("copies", 3)).toBe("3");
    expect(fieldValue("properties", { range: "touch" })).toBe('{"range":"touch"}');
  });
});

describe("replaceLossLines", () => {
  it("says each loss plainly, one or many", () => {
    expect(
      replaceLossLines({
        overwritten: 1,
        restored: 1,
        ownCards: 1,
        dealtReturned: 1,
        handsLetGo: 0,
      }),
    ).toEqual([
      "1 card you changed is overwritten with the design's.",
      "1 card you removed or skipped comes back.",
      "1 card of your own is deleted.",
      "1 dealt card goes back to the deck.",
    ]);
    expect(
      replaceLossLines({
        overwritten: 3,
        restored: 2,
        ownCards: 4,
        dealtReturned: 5,
        handsLetGo: 0,
      }),
    ).toEqual([
      "3 cards you changed are overwritten with the design's.",
      "2 cards you removed or skipped come back.",
      "4 cards of your own are deleted.",
      "5 dealt cards go back to the deck.",
    ]);
  });

  it("says how many hands stop following a template that goes", () => {
    expect(
      replaceLossLines({
        overwritten: 0,
        restored: 0,
        ownCards: 0,
        dealtReturned: 0,
        handsLetGo: 1,
      }),
    ).toEqual(["1 hand stops following a hand template that goes, and keeps its cards."]);
    expect(
      replaceLossLines({
        overwritten: 0,
        restored: 0,
        ownCards: 0,
        dealtReturned: 0,
        handsLetGo: 3,
      }),
    ).toEqual(["3 hands stop following a hand template that goes, and keep their cards."]);
  });

  it("leaves out a count that is 0", () => {
    expect(
      replaceLossLines({
        overwritten: 0,
        restored: 2,
        ownCards: 0,
        dealtReturned: 0,
        handsLetGo: 0,
      }),
    ).toEqual(["2 cards you removed or skipped come back."]);
    expect(
      replaceLossLines({
        overwritten: 0,
        restored: 0,
        ownCards: 0,
        dealtReturned: 0,
        handsLetGo: 0,
      }),
    ).toEqual([]);
  });
});

describe("dealtLine", () => {
  it("says how many dealt cards taking a removal returns", () => {
    expect(dealtLine(1)).toBe("returns 1 dealt card");
    expect(dealtLine(2)).toBe("returns 2 dealt cards");
  });
});

describe("followingLine", () => {
  it("says how many hands taking a template's removal lets go", () => {
    expect(followingLine(1)).toBe("1 hand follows it");
    expect(followingLine(2)).toBe("2 hands follow it");
  });
});
