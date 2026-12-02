import { describe, it } from "node:test";
import { expect } from "expect";
import {
  elementIdOf,
  pillText,
  playStacks,
  rollTitle,
  withShowing,
  type SceneItem,
} from "./scene-elements";

describe("playStacks", () => {
  const item = (key: string, sceneTags?: string[]): SceneItem => ({
    key,
    kind: "PERSON",
    label: key,
    detail: null,
    imageUrl: null,
    sceneTags,
  });
  const keys = (stacks: ReturnType<typeof playStacks>) =>
    stacks.map((stack) => [stack.title, stack.items.map((i) => i.key)]);

  it("makes one stack per scene tag and files each item under every tag it carries", () => {
    const stacks = playStacks(
      ["elements", "scene"],
      [item("a", ["scene"]), item("b", ["elements", "scene"])],
    );
    expect(stacks.map((stack) => stack.tag)).toEqual(["elements", "scene"]);
    expect(keys(stacks)).toEqual([
      ["elements", ["b"]],
      ["scene", ["a", "b"]],
    ]);
  });

  it("puts an untagged item, one tagged off the scene's list, or an unlinked one in the first stack", () => {
    const stacks = playStacks(
      ["elements", "scene"],
      [item("a", []), item("b", ["other"]), item("c")],
    );
    expect(keys(stacks)).toEqual([
      ["elements", ["a", "b", "c"]],
      ["scene", []],
    ]);
  });

  it("makes a single Default stack, with no tag, for a scene with none", () => {
    const stacks = playStacks([], [item("a", ["scene"])]);
    expect(stacks).toEqual([{ tag: null, title: "Default", items: [item("a", ["scene"])] }]);
  });
});

describe("elementIdOf", () => {
  it("reads the element id out of an item's key, negative ids included", () => {
    const item = (key: string): SceneItem => ({
      key,
      kind: "PERSON",
      label: "x",
      detail: null,
      imageUrl: null,
    });
    expect(elementIdOf(item("PERSON:5"))).toBe(5);
    expect(elementIdOf(item("EPHEMERA:-12"))).toBe(-12);
    // A linked element's key carries its link's id after the element's.
    expect(elementIdOf(item("PERSON:5:9"))).toBe(5);
  });
});

describe("pillText", () => {
  const fields = {
    initial_name: "A hooded figure",
    name: "Dafydd",
    title: "Shell seller",
    label: null,
  };

  it("labels the pill with the chosen field, highlighted unless it is the name", () => {
    expect(pillText(fields, "initial_name")).toEqual({
      label: "A hooded figure",
      detail: "Shell seller",
      highlighted: true,
    });
    expect(pillText(fields, "name")).toEqual({
      label: "Dafydd",
      detail: "Shell seller",
      highlighted: false,
    });
    // The title is not repeated underneath itself.
    expect(pillText(fields, "title")).toEqual({
      label: "Shell seller",
      detail: null,
      highlighted: true,
    });
  });

  it("falls back to the name, unhighlighted, for a field left empty", () => {
    expect(
      pillText({ initial_name: null, name: "Dafydd", title: null, label: null }, "initial_name"),
    ).toEqual({
      label: "Dafydd",
      detail: null,
      highlighted: false,
    });
  });
});

describe("rollTitle", () => {
  const fields = {
    initial_name: "A hooded figure",
    name: "Dafydd",
    title: "Shell seller",
    label: "Goblin 1",
  };

  it("is the words the pill shows for the field chosen", () => {
    expect(rollTitle(fields, "label")).toBe("Goblin 1");
    expect(rollTitle(fields, "title")).toBe("Shell seller");
  });

  it("is the name when the chosen field is empty", () => {
    expect(rollTitle({ ...fields, label: null }, "label")).toBe("Dafydd");
  });

  it("is the name for a showing that is not one", () => {
    expect(rollTitle(fields, "nonsense")).toBe("Dafydd");
    expect(rollTitle(fields, null)).toBe("Dafydd");
  });
});

describe("withShowing", () => {
  it("relabels a linked element's item, and leaves anything else alone", () => {
    const item: SceneItem = {
      key: "PERSON:5",
      kind: "PERSON",
      label: "A hooded figure",
      detail: "Shell seller",
      imageUrl: null,
      fields: {
        initial_name: "A hooded figure",
        name: "Dafydd",
        title: "Shell seller",
        label: null,
      },
      showing: "initial_name",
    };
    expect(withShowing(item, "name")).toMatchObject({ label: "Dafydd", showing: "name" });
    const loose = { ...item, fields: undefined, showing: undefined };
    expect(withShowing(loose, "name")).toBe(loose);
  });
});
