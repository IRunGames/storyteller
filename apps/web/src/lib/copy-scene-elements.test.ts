import { describe, it } from "node:test";
import { expect } from "expect";
import { copiedTags } from "./copy-scene-elements";

describe("copiedTags", () => {
  const source = ["scene", "foes", "loot", "gone"];

  it("keeps the stack the scene being copied into also has", () => {
    expect(copiedTags(["foes"], source, ["scene", "foes", "loot"])).toEqual(["foes"]);
  });

  it("takes the first of the link's stacks that the scene has", () => {
    expect(copiedTags(["gone", "loot", "foes"], source, ["scene", "foes", "loot"])).toEqual([
      "loot",
    ]);
  });

  it("falls to the scene's last stack when none is shared", () => {
    expect(copiedTags(["gone"], source, ["scene", "foes"])).toEqual(["foes"]);
  });

  it("takes a link filed under none of its scene's stacks as standing in the first", () => {
    expect(copiedTags([], source, ["foes", "scene", "loot"])).toEqual(["scene"]);
    expect(copiedTags(["stale"], source, ["foes", "scene", "loot"])).toEqual(["scene"]);
    expect(copiedTags([], source, ["foes", "loot"])).toEqual(["loot"]);
    expect(copiedTags([], [], ["foes", "loot"])).toEqual(["loot"]);
  });

  it("files under nothing in a scene with no stacks", () => {
    expect(copiedTags(["foes"], source, [])).toEqual([]);
  });
});
