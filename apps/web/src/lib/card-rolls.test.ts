import { describe, it } from "node:test";
import { expect } from "expect";

import {
  cardRollLabel,
  cardRollNotation,
  cardRollSchema,
  cardRollsSchema,
  groupRollStats,
  missingNeeds,
  needLabel,
  nothingToRoll,
  readCardRolls,
  readStatBlockNeeds,
  rollFormula,
  rollProblems,
  rollStatFrom,
  statBlockNeedSchema,
  statBlockNeedsSchema,
  type CardRoll,
  type NeedStats,
  type RollStat,
} from "./card-rolls";
import type {
  StatBlock,
  StatBlockDefinition,
  StatDefinition,
} from "./stat-blocks";

function stat(
  overrides: Partial<StatDefinition> & Pick<StatDefinition, "name">,
): StatDefinition {
  return {
    label: "",
    description: "",
    type: "display",
    rack: [],
    computedAs: "",
    visible: true,
    format: "",
    sticky: false,
    static: false,
    roll: "",
    global: false,
    upDown: false,
    leftRight: false,
    initialRoll: "",
    initialFrom: "",
    ...overrides,
  };
}

const template: StatBlockDefinition = {
  groups: [
    {
      name: "stats",
      label: "",
      keyedBy: "",
      rollAll: false,
      canHaveMultiples: false,
      stats: [
        stat({
          name: "str",
          label: "Strength",
          format: "number",
          roll: "1d20",
        }),
        stat({ name: "ac", label: "AC", format: "number" }),
        stat({ name: "hd", type: "dice" }),
        stat({ name: "notes", format: "" }),
        stat({ name: "hp", type: "pool", format: "number" }),
        stat({ name: "mod", type: "computed", computedAs: "stats.str - 10" }),
        stat({ name: "die", type: "rack", rack: ["d4", "d8", 3] }),
        stat({ name: "words", type: "rack", rack: ["low", "high"] }),
      ],
    },
    {
      name: "attack",
      label: "",
      keyedBy: "weapon",
      rollAll: false,
      canHaveMultiples: false,
      stats: [stat({ name: "weapon" }), stat({ name: "damage", type: "dice" })],
    },
  ],
};

describe("cardRollSchema", () => {
  it("trims the label and normalizes the dice", () => {
    expect(
      cardRollSchema.parse({
        label: " Damage ",
        dice: "2D6",
        stat: "stats.str",
      }),
    ).toEqual({ label: "Damage", dice: "2d6", stat: "stats.str" });
    expect(
      cardRollSchema.parse({ label: "A", dice: "d8", stat: "" }).dice,
    ).toBe("1d8");
    expect(
      cardRollSchema.parse({ label: "A", dice: "1d6 + 1", stat: "" }).dice,
    ).toBe("1d6+1");
  });

  it("refuses each bad field on its own path", () => {
    const refusal = (roll: object) => {
      const result = cardRollSchema.safeParse(roll);
      return result.success ? null : result.error.issues[0];
    };
    expect(refusal({ label: "", dice: "1d6", stat: "" })).toMatchObject({
      path: ["label"],
      message: "Name the roll.",
    });
    expect(
      refusal({ label: "x".repeat(61), dice: "1d6", stat: "" }),
    ).toMatchObject({
      path: ["label"],
      message: "Keep the label under 60 characters.",
    });
    for (const dice of ["2d", "1d6+1d4"]) {
      expect(refusal({ label: "A", dice, stat: "" })).toMatchObject({
        path: ["dice"],
        message: "Write dice like 2d6 or 1d8+1, or leave them blank.",
      });
    }
    for (const dice of ["101d6", "1d1001"]) {
      expect(refusal({ label: "A", dice, stat: "" })).toMatchObject({
        path: ["dice"],
        message: "Keep a roll to 100 dice of up to 1000 sides each.",
      });
    }
    expect(refusal({ label: "A", dice: "1d6", stat: "str" })?.path).toEqual([
      "stat",
    ]);
  });

  it("needs dice, a stat, or both", () => {
    const result = cardRollSchema.safeParse({
      label: "A",
      dice: " ",
      stat: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toMatchObject([
      { path: ["dice"], message: "Give the roll dice, a stat, or both." },
    ]);
  });

  it("keeps a card to 10 rolls", () => {
    const roll = { label: "A", dice: "1d6", stat: "" };
    expect(cardRollsSchema.safeParse(Array(10).fill(roll)).success).toBe(true);
    const result = cardRollsSchema.safeParse(Array(11).fill(roll));
    expect(result.error?.issues[0].message).toBe("Keep a card to 10 rolls.");
  });
});

describe("readCardRolls", () => {
  it("reads leniently", () => {
    expect(readCardRolls(null)).toEqual([]);
    expect(readCardRolls([{ label: "Heal", dice: "1d6+1" }])).toEqual([
      { label: "Heal", dice: "1d6+1", stat: "" },
    ]);
    expect(
      readCardRolls([{ dice: "1d6" }, "x", null, { label: "Ok", stat: "a.b" }]),
    ).toEqual([{ label: "Ok", dice: "", stat: "a.b" }]);
  });
});

describe("rollFormula", () => {
  it("joins the non-blank parts", () => {
    expect(rollFormula({ dice: "2d6", stat: "stats.str" })).toBe(
      "2d6 + stats.str",
    );
    expect(rollFormula({ dice: "", stat: "stats.hd" })).toBe("stats.hd");
    expect(rollFormula({ dice: "1d6+1", stat: "" })).toBe("1d6+1");
  });
});

describe("statBlockNeedsSchema", () => {
  it("strips other keys", () => {
    expect(
      statBlockNeedSchema.parse({ idSystem: 3, group: "stats", label: "x" }),
    ).toEqual({
      idSystem: 3,
      group: "stats",
    });
  });

  it("refuses a group that is not an identifier", () => {
    expect(
      statBlockNeedSchema.safeParse({ idSystem: 3, group: "Stats" }).success,
    ).toBe(false);
  });

  it("refuses a repeated group on the repeat", () => {
    const result = statBlockNeedsSchema.safeParse([
      { idSystem: 3, group: "stats" },
      { idSystem: 4, group: "stats" },
    ]);
    expect(result.error?.issues).toMatchObject([
      {
        path: [1, "group"],
        message: "This deck already needs a stat block named stats.",
      },
    ]);
  });

  it("refuses 11 needs", () => {
    const needs = Array.from({ length: 11 }, (_, i) => ({
      idSystem: 1,
      group: `g${i}`,
    }));
    const result = statBlockNeedsSchema.safeParse(needs);
    expect(result.error?.issues[0].message).toBe(
      "Keep a deck to 10 stat blocks.",
    );
  });
});

describe("readStatBlockNeeds", () => {
  it("keeps only readable needs", () => {
    expect(
      readStatBlockNeeds([
        { idSystem: 3, group: "stats" },
        { group: "x" },
        "y",
      ]),
    ).toEqual([{ idSystem: 3, group: "stats" }]);
    expect(readStatBlockNeeds(null)).toEqual([]);
  });
});

describe("needLabel", () => {
  it("names the system and the stat block", () => {
    expect(needLabel("Dungeons & Dragons (Basic)", "stats")).toBe(
      "Dungeons & Dragons (Basic) · stats",
    );
    expect(needLabel(null, "stats")).toBe("A deleted system · stats");
  });
});

describe("groupRollStats", () => {
  it("lists the stats that add dice or a number, in order", () => {
    expect(groupRollStats(template, "stats")).toEqual([
      {
        ref: "stats.str",
        statLabel: "Strength",
        yields: "number",
        die: "1d20",
      },
      { ref: "stats.ac", statLabel: "AC", yields: "number", die: "" },
      { ref: "stats.hd", statLabel: "hd", yields: "dice", die: "" },
      { ref: "stats.hp", statLabel: "hp", yields: "number", die: "" },
      { ref: "stats.mod", statLabel: "mod", yields: "number", die: "" },
      { ref: "stats.die", statLabel: "die", yields: "dice", die: "" },
    ]);
    expect(groupRollStats(template, "attack")).toEqual([
      { ref: "attack.damage", statLabel: "damage", yields: "dice", die: "" },
    ]);
    expect(groupRollStats(template, "magic")).toBeNull();
  });
});

describe("rollProblems", () => {
  const needs: Pick<NeedStats, "group" | "stats">[] = [
    { group: "stats", stats: groupRollStats(template, "stats") },
    { group: "attack", stats: groupRollStats(template, "attack") },
  ];
  const roll = (dice: string, stat: string) => ({ label: "R", dice, stat });

  it("asks for dice where the stat has no die", () => {
    expect(rollProblems([roll("", "stats.ac")], needs)).toEqual({
      "rolls.0.dice": "AC has no die of its own, so give the roll dice.",
    });
  });

  it("passes what is workable", () => {
    expect(
      rollProblems(
        [roll("", "stats.str"), roll("", "stats.hd"), roll("1d4", "stats.ac")],
        needs,
      ),
    ).toEqual({});
  });

  it("refuses a stat of a stat block the deck does not need", () => {
    expect(
      rollProblems(
        [roll("1d4", ""), roll("1d4", "stats.str"), roll("", "magic.bolt")],
        needs,
      ),
    ).toEqual({
      "rolls.2.stat": "Pick a stat of a stat block this deck needs, or none.",
    });
  });

  it("lets a stat the template no longer has stand", () => {
    expect(rollProblems([roll("", "stats.gone")], needs)).toEqual({});
  });
});

describe("rollStatFrom", () => {
  const needs = ["stats", "attack"];
  const block: StatBlock = {
    stats: {
      str: { value: 3 },
      ac: { value: 5 },
      hd: { value: "2d8" },
      notes: { value: "brave" },
      hp: { value: 7, max: 9 },
      die: { value: "d8" },
    },
    attack: [
      { weapon: { value: "Sword" }, damage: { value: "1d8" } },
      { weapon: { value: "Bow" }, damage: { value: "1d6" } },
    ],
  };
  const from = (
    stat: string,
    options: {
      needs?: string[];
      definition?: StatBlockDefinition | null;
      block?: StatBlock;
    } = {},
  ) =>
    rollStatFrom(
      { label: "Hit", dice: "", stat },
      options.needs ?? needs,
      options.definition === undefined ? template : options.definition,
      options.block ?? block,
    );

  it("is none for a roll with no stat", () => {
    expect(from("")).toEqual({ kind: "none" });
  });

  it("reads a number with the die the stat rolls", () => {
    expect(from("stats.str")).toEqual({
      kind: "number",
      label: "Strength",
      value: 3,
      die: "1d20",
    });
    expect(from("stats.ac")).toEqual({
      kind: "number",
      label: "AC",
      value: 5,
      die: "",
    });
  });

  it("reads a Computed stat from the stored block", () => {
    expect(from("stats.mod")).toMatchObject({ kind: "number", value: -7 });
  });

  it("reads dice from a Dice stat and a Rack holding a die", () => {
    expect(from("stats.hd")).toEqual({
      kind: "dice",
      label: "hd",
      dice: "2d8",
    });
    expect(from("stats.die")).toEqual({
      kind: "dice",
      label: "die",
      dice: "1d8",
    });
    expect(
      from("stats.die", { block: { stats: { die: { value: 3 } } } }),
    ).toEqual({ kind: "number", label: "die", value: 3, die: "" });
  });

  it("reads the first row of a repeating stat block", () => {
    expect(from("attack.damage")).toEqual({
      kind: "dice",
      label: "damage",
      dice: "1d8",
    });
  });

  it("adds 0 for a number stat with nothing stored", () => {
    expect(from("stats.hp", { block: { stats: {} } })).toMatchObject({
      kind: "number",
      value: 0,
    });
  });

  it("is missing what the holder or the template cannot give", () => {
    expect(from("stats.notes")).toEqual({ kind: "missing", label: "notes" });
    expect(from("attack.damage", { block: { attack: [] } })).toEqual({
      kind: "missing",
      label: "damage",
    });
    expect(from("stats.str", { block: { attack: [] } })).toEqual({
      kind: "missing",
      label: "Strength",
    });
    expect(from("stats.hd", { block: { stats: {} } })).toEqual({
      kind: "missing",
      label: "hd",
    });
    expect(from("stats.luck")).toEqual({ kind: "missing", label: "luck" });
    expect(from("stats.str", { needs: ["attack"] })).toEqual({
      kind: "missing",
      label: "Strength",
    });
    expect(from("stats.str", { definition: null })).toEqual({
      kind: "missing",
      label: "str",
    });
  });

  it("is missing a stat when the holder has no block", () => {
    expect(
      rollStatFrom(
        { label: "Hit", dice: "", stat: "stats.str" },
        needs,
        template,
        undefined,
      ),
    ).toEqual({ kind: "missing", label: "Strength" });
  });
});

describe("cardRollNotation", () => {
  const roll = (dice: string): CardRoll => ({ label: "Hit", dice, stat: "" });
  const number = (value: number, die = ""): RollStat => ({
    kind: "number",
    label: "Strength",
    value,
    die,
  });
  const none: RollStat = { kind: "none" };
  const missing: RollStat = { kind: "missing", label: "Strength" };

  it("rolls the card's dice as they are with no stat", () => {
    expect(cardRollNotation(roll("2d6"), none)).toBe("2d6");
  });

  it("folds a number into the card's modifier", () => {
    expect(cardRollNotation(roll("2d6"), number(3))).toBe("2d6+3");
    expect(cardRollNotation(roll("2d6"), number(-1))).toBe("2d6-1");
    expect(cardRollNotation(roll("2d6"), number(0))).toBe("2d6");
    expect(cardRollNotation(roll("1d6+1"), number(3))).toBe("1d6+4");
    expect(cardRollNotation(roll("1d6+1"), number(-1))).toBe("1d6");
  });

  it("rolls the stat's own die when the card has no dice", () => {
    expect(cardRollNotation(roll(""), number(3, "1d20"))).toBe("1d20+3");
    expect(cardRollNotation(roll(""), number(0, "1d20"))).toBe("1d20");
    expect(cardRollNotation(roll(""), number(-2, "1d20"))).toBe("1d20-2");
    expect(cardRollNotation(roll(""), number(3))).toBe("");
    expect(cardRollNotation(roll(""), number(3, "d20"))).toBe("1d20+3");
    expect(cardRollNotation(roll(""), number(3, "1d6 + 1"))).toBe("1d6+4");
  });

  it("appends the number to a stat die that is not one dice group", () => {
    expect(cardRollNotation(roll(""), number(2, "1d20+1d4"))).toBe(
      "1d20+1d4+2",
    );
    expect(cardRollNotation(roll(""), number(-2, "1d20+1d4"))).toBe(
      "1d20+1d4-2",
    );
    expect(cardRollNotation(roll(""), number(0, "1d20+1d4"))).toBe("1d20+1d4");
  });

  it("joins dice with the card's dice", () => {
    const dice: RollStat = { kind: "dice", label: "hd", dice: "1d8" };
    expect(cardRollNotation(roll("2d6"), dice)).toBe("2d6+1d8");
    expect(cardRollNotation(roll(""), dice)).toBe("1d8");
  });

  it("rolls the card's own dice when the stat is missing", () => {
    expect(cardRollNotation(roll("2d6"), missing)).toBe("2d6");
    expect(cardRollNotation(roll(""), missing)).toBe("");
  });

  it("counts card dice that are not dice as blank", () => {
    expect(cardRollNotation(roll("junk"), none)).toBe("");
  });
});

describe("cardRollLabel", () => {
  const damage: CardRoll = { label: "Damage", dice: "2d6", stat: "" };

  it("names the holder, card and roll", () => {
    expect(
      cardRollLabel("Goblin 1", "Fireball", damage, {
        kind: "number",
        label: "Strength",
        value: 1,
        die: "",
      }),
    ).toBe("for Goblin 1: Fireball, Damage");
  });

  it("says which stat is missing", () => {
    expect(
      cardRollLabel("Goblin 1", "Fireball", damage, {
        kind: "missing",
        label: "Strength",
      }),
    ).toBe("for Goblin 1: Fireball, Damage (no Strength)");
  });
});

describe("nothingToRoll", () => {
  it("names a missing stat", () => {
    expect(nothingToRoll({ kind: "missing", label: "hd" })).toBe(
      "There is nothing to roll: no hd.",
    );
  });

  it("is the plain refusal otherwise", () => {
    expect(
      nothingToRoll({ kind: "number", label: "AC", value: 1, die: "" }),
    ).toBe("There is nothing to roll.");
  });
});

describe("missingNeeds", () => {
  const decks = [
    {
      statBlockNeeds: [
        { idSystem: 1, group: "stats" },
        { idSystem: 1, group: "attack" },
      ],
    },
    {
      statBlockNeeds: [
        { idSystem: 1, group: "attack" },
        { idSystem: 1, group: "magic" },
      ],
    },
  ];

  it("lists each need the holder lacks once, in order", () => {
    expect(missingNeeds(decks, ["stats"])).toEqual(["attack", "magic"]);
  });

  it("is empty when the holder carries them all", () => {
    expect(missingNeeds(decks, ["stats", "attack", "magic"])).toEqual([]);
  });
});
