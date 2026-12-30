import { describe, it } from "node:test";
import { expect } from "expect";

import { statBlockSchema } from "@/lib/stat-block-schemas";
import {
  MULTIPLE,
  type StatBlock,
  type StatBlockSystem,
  type StatDefinition,
} from "@/lib/stat-blocks";
import { mergeValues, statTemplate } from "./stat-values";

const stat = (
  over: Partial<StatDefinition> & Pick<StatDefinition, "name" | "type">,
): StatDefinition => ({
  label: "",
  rack: [],
  computedAs: "",
  visible: true,
  format: "",
  description: "",
  sticky: false,
  static: false,
  roll: "",
  global: false,
  upDown: true,
  leftRight: false,
  initialRoll: "",
  initialFrom: "",
  ...over,
});

const system: StatBlockSystem = {
  idSystem: -5,
  label: "Fixture system",
  definition: {
    groups: [
      {
        name: "stats",
        label: "Stats",
        keyedBy: "",
        rollAll: false,
        canHaveMultiples: false,
        stats: [
          stat({ name: "ac", type: "display", format: "number" }),
          stat({ name: "hd", type: "dice" }),
          stat({ name: "hp", type: "computed", computedAs: "stats.hd.value" }),
          stat({ name: "al", type: "rack", rack: ["LG", "N", "CE"] }),
          stat({ name: "luck", type: "pool" }),
        ],
      },
      {
        name: "attack",
        label: "Attacks",
        keyedBy: "name",
        rollAll: false,
        canHaveMultiples: true,
        stats: [stat({ name: "name", type: "display" }), stat({ name: "damage", type: "dice" })],
      },
    ],
  },
};

/** The block a call's values make, which the app's own schema must take. */
function merged(stored: StatBlock | undefined, values: unknown, options = {}): StatBlock {
  const result = mergeValues(system, stored, values, options);
  if (!result.ok) throw new Error(result.error);
  expect(statBlockSchema(system.definition).safeParse(result.block).success).toBe(true);
  return result.block;
}

const refusal = (stored: StatBlock | undefined, values: unknown, options = {}) => {
  const result = mergeValues(system, stored, values, options);
  return result.ok ? null : result.error;
};

describe("stat block values as the MCP tools take them", () => {
  it("the template's example is a block the app takes as it is", () => {
    const template = statTemplate(system);

    expect(template.groups.map((group) => group.name)).toEqual(["stats", "attack"]);
    expect(template.groups[1]).toMatchObject({ repeats: true, rowKey: "name", multiples: true });
    // A computed stat is named, so it can be read, and is not in the example.
    expect(template.groups[0].stats.map((one) => one.name)).toContain("hp");
    expect(template.example.stats).not.toHaveProperty("hp");
    merged(undefined, template.example);
  });

  it("takes bare values, and a pool as a number or with its limits", () => {
    const block = merged(undefined, {
      stats: { ac: 6, hd: "3d8", al: "ce", luck: { value: 2, max: 5 } },
      attack: [{ name: "Bite", damage: "1d6", multiple: 2 }],
    });

    expect(block.stats).toMatchObject({
      ac: { value: 6 },
      hd: { value: "3d8" },
      // A choice is matched whatever its case, and stored as the system spells it.
      al: { value: "CE" },
      luck: { value: 2, max: 5 },
    });
    expect(block.attack).toEqual([
      { name: { value: "Bite" }, damage: { value: "1d6" }, [MULTIPLE]: { value: 2 } },
    ]);
  });

  it("keeps what a call leaves out, and matches a row by its key", () => {
    const first = merged(undefined, {
      stats: { ac: 6, hd: "3d8", al: "N" },
      attack: [
        { name: "Bite", damage: "1d6" },
        { name: "Claw", damage: "1d4" },
      ],
    });

    const next = merged(first, { stats: { ac: 4 }, attack: [{ name: "Claw", damage: "1d8" }] });

    expect(next.stats).toMatchObject({
      ac: { value: 4 },
      hd: { value: "3d8" },
      al: { value: "N" },
    });
    expect(next.attack).toMatchObject([
      { name: { value: "Bite" }, damage: { value: "1d6" } },
      { name: { value: "Claw" }, damage: { value: "1d8" } },
    ]);
  });

  it("takes rows out by key, and writes exactly what was sent when replacing", () => {
    const first = merged(undefined, {
      stats: { ac: 6, hd: "3d8", al: "N" },
      attack: [
        { name: "Bite", damage: "1d6" },
        { name: "Claw", damage: "1d4" },
      ],
    });

    const fewer = merged(first, {}, { removeRows: { attack: ["Bite"] } });
    expect(fewer.attack).toMatchObject([{ name: { value: "Claw" } }]);
    expect(fewer.stats).toMatchObject({ ac: { value: 6 } });

    const replaced = merged(first, { stats: { ac: 2, al: "LG" } }, { replace: true });
    expect(replaced).not.toHaveProperty("attack");
    expect(replaced.stats).toMatchObject({ ac: { value: 2 } });
    expect(replaced.stats).not.toMatchObject({ hd: { value: "3d8" } });
  });

  it("writes one group of a block whose other group holds blank dice", () => {
    // As the form stores a row whose dice were left empty: nothing at all.
    const stored: StatBlock = {
      stats: { ac: { value: 6 }, al: { value: "N" } },
      attack: [{ name: { value: "Bite" } }],
    };

    const next = merged(stored, { stats: { ac: 5 } });

    expect(next.stats).toMatchObject({ ac: { value: 5 }, al: { value: "N" } });
    expect(next.attack).toMatchObject([{ name: { value: "Bite" } }]);
  });

  it("refuses by name what the system does not have, and says what it does", () => {
    expect(refusal(undefined, { abilities: { str: 12 } })).toContain("stats, attack");
    expect(refusal(undefined, { stats: { al: "N", armour: 6 } })).toContain("armour");
    expect(refusal(undefined, { stats: { al: "Chaotic" } })).toContain("LG, N, CE");
    // A rack cannot be blank, so a new block that leaves it out is told the choices.
    expect(refusal(undefined, { stats: { ac: 6 } })).toContain("LG, N, CE");
    expect(refusal(undefined, { attack: [{ damage: "1d6" }] })).toContain("name");
    expect(refusal(undefined, { attack: { name: "Bite" } })).not.toBeNull();
    expect(refusal(undefined, {}, { removeRows: { stats: ["ac"] } })).not.toBeNull();
  });

  it("lets a computed stat that was read and sent back go", () => {
    const block = merged(undefined, { stats: { ac: 6, al: "N", hp: 14 } });

    expect(block.stats).not.toHaveProperty("hp");
  });
});
