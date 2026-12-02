import { describe, it } from "node:test";
import { expect } from "expect";
import { handSectionsFor } from "./run-hand-sections";

describe("handSectionsFor", () => {
  it("from a pill: the scene copy's hands above the element's", () => {
    expect(
      handSectionsFor({
        idSceneElement: 9,
        linkIdSceneElement: 9,
        idElement: 4,
        locked: false,
      }),
    ).toEqual([
      {
        owner: { idSceneElement: 9 },
        heading: "In this scene",
        canAdd: true,
        rollFrom: {},
      },
      {
        owner: { idElement: 4 },
        heading: "Always",
        canAdd: true,
        rollFrom: { idSceneElement: 9 },
      },
    ]);
  });

  it("from a pill in a complete scene: the copy cannot take a new hand", () => {
    const sections = handSectionsFor({
      idSceneElement: 9,
      linkIdSceneElement: 9,
      idElement: 4,
      locked: true,
    });
    expect(sections[0].canAdd).toBe(false);
  });

  it("from the library with an in-scene element: the element's alone", () => {
    expect(
      handSectionsFor({
        idSceneElement: null,
        linkIdSceneElement: 9,
        idElement: 4,
        locked: false,
      }),
    ).toEqual([
      { owner: { idElement: 4 }, heading: "Hands", canAdd: true, rollFrom: {} },
    ]);
  });

  it("from the library without a link: the element's alone", () => {
    expect(
      handSectionsFor({
        idSceneElement: undefined,
        linkIdSceneElement: null,
        idElement: 4,
        locked: false,
      }),
    ).toEqual([
      { owner: { idElement: 4 }, heading: "Hands", canAdd: true, rollFrom: {} },
    ]);
  });
});
