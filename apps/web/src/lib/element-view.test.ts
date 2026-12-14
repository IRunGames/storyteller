import { describe, it } from "node:test";
import { expect } from "expect";
import {
  elementViewOf,
  playerChoiceOf,
  sceneElementViewSchema,
  withPlayerChoice,
} from "./element-view";

describe("elementViewOf", () => {
  it("reads the scene's columns, and the defaults for anything it does not know", () => {
    expect(elementViewOf("CARD", "LARGE")).toEqual({ view: "CARD", size: "LARGE" });
    expect(elementViewOf("BIG", "HUGE")).toEqual({ view: "PILL", size: "MEDIUM" });
    expect(elementViewOf(null, undefined)).toEqual({ view: "PILL", size: "MEDIUM" });
  });
});

describe("sceneElementViewSchema", () => {
  it("takes Pills or Cards with or without a size, and nothing else", () => {
    expect(sceneElementViewSchema.safeParse({ view: "CARD", size: "SMALL" }).success).toBe(true);
    expect(sceneElementViewSchema.safeParse({ view: "PILL" }).success).toBe(true);
    expect(sceneElementViewSchema.safeParse({ view: "CARD", size: "XLARGE" }).success).toBe(true);
    // Big text is a player's view, never the scene's.
    expect(sceneElementViewSchema.safeParse({ view: "TEXT" }).success).toBe(false);
    expect(sceneElementViewSchema.safeParse({ view: "CARD", size: "HUGE" }).success).toBe(false);
  });
});

describe("playerChoiceOf", () => {
  const stored = { "4": { view: "CARD", size: "LARGE" }, "9": { view: "TEXT", size: "MEDIUM" } };

  it("answers the story's entry", () => {
    expect(playerChoiceOf(stored, 4)).toEqual({ view: "CARD", size: "LARGE" });
    expect(playerChoiceOf(stored, 9)).toEqual({ view: "TEXT", size: "MEDIUM" });
  });

  it("answers null for a story with none, so the player follows the storyteller", () => {
    expect(playerChoiceOf(stored, 5)).toBeNull();
    expect(playerChoiceOf(undefined, 4)).toBeNull();
  });

  it("answers null for anything it cannot read", () => {
    expect(playerChoiceOf("x", 4)).toBeNull();
    expect(playerChoiceOf([{ view: "CARD", size: "LARGE" }], 0)).toBeNull();
    expect(playerChoiceOf({ "4": { view: "CARD" } }, 4)).toBeNull();
    expect(playerChoiceOf({ "4": { view: "BIG", size: "MEDIUM" } }, 4)).toBeNull();
    expect(playerChoiceOf({ "4": null }, 4)).toBeNull();
  });
});

describe("withPlayerChoice", () => {
  const stored = { "4": { view: "CARD", size: "LARGE" } };

  it("sets one story's entry and keeps the others", () => {
    expect(withPlayerChoice(stored, 9, { view: "PILL", size: "MEDIUM" })).toEqual({
      "4": { view: "CARD", size: "LARGE" },
      "9": { view: "PILL", size: "MEDIUM" },
    });
  });

  it("takes the story's entry out for null", () => {
    expect(withPlayerChoice(stored, 4, null)).toEqual({});
  });

  it("starts afresh from anything it cannot read, dropping entries that are not choices", () => {
    expect(withPlayerChoice("x", 4, { view: "TEXT", size: "MEDIUM" })).toEqual({
      "4": { view: "TEXT", size: "MEDIUM" },
    });
    expect(withPlayerChoice({ "2": "junk", ...stored }, 9, null)).toEqual(stored);
  });
});
