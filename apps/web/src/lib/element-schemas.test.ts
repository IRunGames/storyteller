import { describe, it } from "node:test";
import { expect } from "expect";

import {
  elementFormSchema,
  elementSchema,
  runElementSchema,
  runStoryElementSchema,
} from "./element-schemas";

const blank = {
  initialName: "",
  title: "",
  description: "",
  notes: "",
  privateNotes: "",
  url: "",
  urlText: "",
};

describe("elementSchema", () => {
  it("trims what was typed and keeps the kind", () => {
    const result = elementSchema.safeParse({
      ...blank,
      kind: "PLACE",
      name: "  The vault  ",
      title: " Under the dun ",
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      ...blank,
      kind: "PLACE",
      name: "The vault",
      title: "Under the dun",
      audioMode: null,
    });
  });

  it("takes a web address as the link, or nothing, and refuses anything else", () => {
    const parse = (url: string) =>
      elementSchema.safeParse({ ...blank, kind: "THING", name: "The blade", url });
    expect(parse(" https://example.com/blade ").data?.url).toBe("https://example.com/blade");
    expect(parse("").success).toBe(true);
    for (const bad of ["example.com/blade", "javascript:alert(1)", "not a url"]) {
      expect(parse(bad).error?.issues[0].message).toBe(
        "Please enter a full web address, starting with http:// or https://.",
      );
    }
  });

  it("refuses an element with no name", () => {
    const result = elementSchema.safeParse({ ...blank, kind: "PERSON", name: "  " });
    expect(result.error?.issues[0].message).toBe("Please give the element a name.");
  });

  it("refuses a kind the enum does not have", () => {
    const result = elementSchema.safeParse({ ...blank, kind: "MONSTER", name: "Grendel" });
    expect(result.error?.issues[0].message).toBe("Choose what kind of element this is.");
  });

  it("holds an audio element to playing as an effect or as background", () => {
    const audio = { ...blank, kind: "AUDIO", name: "Thunder" };
    const unset = elementSchema.safeParse({ ...audio, audioMode: null });
    expect(unset.success).toBe(false);
    expect(unset.error?.issues.map((issue) => issue.path)).toEqual([["audioMode"]]);
    expect(elementSchema.safeParse(audio).success).toBe(false);
    expect(elementSchema.safeParse({ ...audio, audioMode: "LOUD" }).success).toBe(false);
    expect(elementSchema.safeParse({ ...audio, audioMode: "BACKGROUND" }).data?.audioMode).toBe(
      "BACKGROUND",
    );
  });

  it("gives every other kind no audio mode, whatever was posted", () => {
    const result = elementSchema.safeParse({
      ...blank,
      kind: "PERSON",
      name: "Zed",
      audioMode: "EFFECT",
    });
    expect(result.success).toBe(true);
    expect(result.data?.audioMode).toBeNull();
  });

  it("holds the board's form and the run page's to the same rule", () => {
    const run = {
      ...blank,
      status: "READY",
      sceneStatus: "READY",
      sceneUrl: "",
      sceneUrlText: "",
      sceneLabel: "",
      scenePrivateNotes: "",
    };
    for (const schema of [elementFormSchema([]), runElementSchema, runStoryElementSchema]) {
      const values = { ...run, statBlocks: {}, name: "Thunder" };
      expect(schema.safeParse({ ...values, kind: "AUDIO", audioMode: null }).success).toBe(false);
      expect(schema.safeParse({ ...values, kind: "AUDIO", audioMode: "EFFECT" }).success).toBe(
        true,
      );
      const thing = schema.safeParse({ ...values, kind: "THING", audioMode: "BACKGROUND" });
      expect(thing.data?.audioMode).toBeNull();
      // The extension's own fields come through the rule untouched.
      expect(thing.data?.name).toBe("Thunder");
    }
  });
});
