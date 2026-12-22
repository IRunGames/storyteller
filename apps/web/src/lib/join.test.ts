import { describe, it } from "node:test";
import { expect } from "expect";

import { JOIN_CAP_PAID, JOIN_CAP_UNPAID, joinCap, newJoinCode } from "./join";
import { joinCodeSchema, nicknameSchema } from "./join-schemas";
import { USER_TYPES } from "./user-types";

describe("joinCap", () => {
  it("lets an unpaid storyteller seat 3 from the link and a paid one 10", () => {
    expect(JOIN_CAP_UNPAID).toBe(3);
    expect(JOIN_CAP_PAID).toBe(10);
    expect(joinCap(USER_TYPES.unpaidPlayer)).toBe(3);
    expect(joinCap(USER_TYPES.unpaidStoryteller)).toBe(3);
    expect(joinCap(USER_TYPES.paidStoryteller)).toBe(10);
    expect(joinCap(USER_TYPES.administrator)).toBe(10);
  });
});

describe("nicknameSchema", () => {
  it("trims, and refuses an empty or overlong name", () => {
    expect(nicknameSchema.parse("  Sleepy Otter ")).toBe("Sleepy Otter");
    expect(nicknameSchema.safeParse("   ").success).toBe(false);
    expect(nicknameSchema.safeParse("x".repeat(41)).success).toBe(false);
  });
});

describe("newJoinCode", () => {
  it("makes a 12-character base64url code, a different one each time", () => {
    const codes = new Set(Array.from({ length: 50 }, () => newJoinCode()));
    expect(codes.size).toBe(50);
    for (const code of codes) expect(code).toMatch(/^[A-Za-z0-9_-]{12}$/);
  });

  it("makes codes the join code field accepts", () => {
    const code = newJoinCode();
    expect(joinCodeSchema.parse(code)).toBe(code);
  });
});

describe("joinCodeSchema", () => {
  it("trims a code, and turns an empty one into null", () => {
    expect(joinCodeSchema.parse("  dragons-den ")).toBe("dragons-den");
    expect(joinCodeSchema.parse("")).toBeNull();
    expect(joinCodeSchema.parse("   ")).toBeNull();
  });

  it("refuses a code too short to be hard to guess, too long to look up, or with other characters", () => {
    expect(joinCodeSchema.safeParse("abcde").success).toBe(false);
    expect(joinCodeSchema.safeParse("abcdef").success).toBe(true);
    expect(joinCodeSchema.safeParse("x".repeat(64)).success).toBe(true);
    expect(joinCodeSchema.safeParse("x".repeat(65)).success).toBe(false);
    expect(joinCodeSchema.safeParse("dragon den").success).toBe(false);
    expect(joinCodeSchema.safeParse("dragons/den").success).toBe(false);
    expect(joinCodeSchema.safeParse("dragöns").success).toBe(false);
  });
});
