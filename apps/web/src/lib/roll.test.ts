import { describe, it } from "node:test";
import { expect } from "expect";

import {
  exceedsDiceLimits,
  isRollNotation,
  libraryNotation,
  normalizeDice,
  rollText,
} from "./roll";

describe("isRollNotation", () => {
  it("wants a dice group and a short text", () => {
    expect(isRollNotation("2d6+1")).toBe(true);
    expect(isRollNotation("1d20")).toBe(true);
    expect(isRollNotation("d%")).toBe(true);
    expect(isRollNotation("12")).toBe(false);
    expect(isRollNotation("")).toBe(false);
    expect(isRollNotation("1d6+" + "1".repeat(100))).toBe(false);
  });
});

describe("normalizeDice", () => {
  it("reads x dice of y sides, counting one when the count is left off", () => {
    expect(normalizeDice("2d6")).toBe("2d6");
    expect(normalizeDice("d8")).toBe("1d8");
    expect(normalizeDice(" 1D20 ")).toBe("1d20");
    expect(normalizeDice("2d6+2")).toBe("2d6+2");
    expect(normalizeDice("d6 - 1")).toBe("1d6-1");
    expect(normalizeDice("2d6+0")).toBe("2d6");
    expect(normalizeDice("0d6")).toBeNull();
    expect(normalizeDice("2d0")).toBeNull();
    expect(normalizeDice("2d6+")).toBeNull();
    expect(normalizeDice("2d6+1d4")).toBeNull();
    expect(normalizeDice("six")).toBeNull();
    expect(normalizeDice("")).toBeNull();
  });

  it("reads dice multiplied by a number, written with an x, a × or a *", () => {
    expect(normalizeDice("2d4x10")).toBe("2d4x10");
    expect(normalizeDice("2D4 X 10")).toBe("2d4x10");
    expect(normalizeDice("d4×10")).toBe("1d4x10");
    expect(normalizeDice("2d4*10")).toBe("2d4x10");
    expect(normalizeDice("1d4x10+20")).toBe("1d4x10+20");
    expect(normalizeDice("3d6 x 10 - 5")).toBe("3d6x10-5");
    expect(normalizeDice("2d6x1")).toBe("2d6");
    expect(normalizeDice("2d6x0")).toBeNull();
    expect(normalizeDice("2d6x1001")).toBeNull();
    expect(normalizeDice("2d6x")).toBeNull();
    expect(normalizeDice("2d6+2x10")).toBeNull();
  });

  it("reads only what the roller rolls: up to 100 dice of up to 1000 sides", () => {
    expect(normalizeDice("100d1000")).toBe("100d1000");
    expect(normalizeDice("100d6+5")).toBe("100d6+5");
    expect(normalizeDice("101d6")).toBeNull();
    expect(normalizeDice("d1001")).toBeNull();
  });
});

describe("libraryNotation", () => {
  it("writes an x between two operands as the library's *", () => {
    expect(libraryNotation("2d4x10")).toBe("2d4*10");
    expect(libraryNotation("1d4 × 10+20")).toBe("1d4*10+20");
    expect(libraryNotation("(1d6+1)x(2)")).toBe("(1d6+1)*(2)");
    expect(libraryNotation("2d6+1")).toBe("2d6+1");
    expect(libraryNotation("4d6kh3")).toBe("4d6kh3");
  });
});

describe("exceedsDiceLimits", () => {
  it("says when dice are written right but are more than the roller rolls", () => {
    expect(exceedsDiceLimits("101d6")).toBe(true);
    expect(exceedsDiceLimits(" d1001 + 2 ")).toBe(true);
    expect(exceedsDiceLimits("101d6x10")).toBe(true);
    expect(exceedsDiceLimits("100d1000")).toBe(false);
    expect(exceedsDiceLimits("2d6")).toBe(false);
    expect(exceedsDiceLimits("six")).toBe(false);
    expect(exceedsDiceLimits("200d6+1d4")).toBe(false);
  });
});

describe("rollText", () => {
  it("says the total, then what it was for", () => {
    expect(rollText({ total: 6, label: "for initiative" })).toBe("6 for initiative");
    expect(rollText({ total: 6, label: null })).toBe("6");
  });
});
