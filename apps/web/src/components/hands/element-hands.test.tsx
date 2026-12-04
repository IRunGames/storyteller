import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { RollFrom } from "@/lib/card-rolls";
import type { HandOwner } from "@/lib/hand-schemas";
import type { Hand } from "./actions";
import type { LoadedHands } from "./use-hands";

const hand = (idHand: number) => ({ idHand }) as Hand;

// None in the scene yet, two on the element.
const sa_listHands = mock.fn(async (owner: HandOwner) =>
  "idSceneElement" in owner ? [] : [hand(1), hand(2)],
);

// HandsSection's own suite covers the hands; here, what each section is
// handed, and a hand added through it.
type Shown = {
  owner: HandOwner;
  heading: string;
  canAdd: boolean;
  rollFrom: RollFrom;
  startTitlesOnly?: boolean;
  loaded?: LoadedHands;
};
const shown: Shown[] = [];
function HandsSection(props: Shown) {
  shown.push(props);
  return (
    <>
      <h3>{props.heading}</h3>
      <button
        type="button"
        onClick={() => props.loaded?.update((list) => [...list, hand(list.length + 10)])}
      >
        {`Add to ${props.heading}`}
      </button>
    </>
  );
}

let ElementHands: typeof import("./element-hands").ElementHands;

describe("ElementHands", () => {
  before(async () => {
    mock.module("./actions", { namedExports: { sa_listHands } });
    mock.module("./hands-section", { namedExports: { HandsSection } });
    ({ ElementHands } = await import("./element-hands"));
  });
  beforeEach(() => {
    sa_listHands.mock.resetCalls();
    shown.length = 0;
  });
  afterEach(() => cleanup());

  it("from a pill, counts each owner's hands on a closed line, then opens on the copy's and the element's, read once", async () => {
    renderWithProviders(
      <ElementHands idStory={3} owner={{ idSceneElement: 9 }} canAdd element={{ idElement: 4 }} />,
    );
    // Only the owner with hands is counted.
    const fold = await screen.findByRole("button", { name: "Hands Story: 2" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(shown).toEqual([]);

    await userEvent.click(fold);
    expect(await screen.findByRole("heading", { name: "In this scene" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Story" })).toBeInTheDocument();
    const [scene, story] = shown.slice(-2);
    expect(scene).toMatchObject({ owner: { idSceneElement: 9 }, canAdd: true, rollFrom: {} });
    expect(scene.loaded?.hands).toEqual([]);
    // The element's hands roll from the scene element's stats.
    expect(story).toMatchObject({
      owner: { idElement: 4 },
      canAdd: true,
      rollFrom: { idSceneElement: 9 },
    });
    expect(story.loaded?.hands).toHaveLength(2);
    expect(shown.every((props) => props.startTitlesOnly === true)).toBe(true);
    // The sections draw the lists the line counted, not read again.
    expect(sa_listHands.mock.callCount()).toBe(2);
  });

  it("counts a hand added under the line", async () => {
    renderWithProviders(
      <ElementHands idStory={3} owner={{ idSceneElement: 9 }} canAdd element={{ idElement: 4 }} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Hands Story: 2" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add to In this scene" }));
    expect(
      await screen.findByRole("button", { name: "Hands Scene: 1 Story: 2" }),
    ).toBeInTheDocument();
  });

  it("in a complete scene, offers the copy no new hand, and the element still one", async () => {
    renderWithProviders(
      <ElementHands
        idStory={3}
        owner={{ idSceneElement: 9 }}
        canAdd={false}
        element={{ idElement: 4 }}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Hands Story: 2" }));
    await screen.findByRole("heading", { name: "Story" });
    const [scene, story] = shown.slice(-2);
    expect(scene.canAdd).toBe(false);
    expect(story.canAdd).toBe(true);
  });

  it("from the library, opens on the element's hands alone", async () => {
    renderWithProviders(<ElementHands idStory={3} owner={{ idElement: 4 }} canAdd />);
    await userEvent.click(await screen.findByRole("button", { name: "Hands Story: 2" }));
    expect(await screen.findByRole("heading", { name: "Hands" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "In this scene" })).toBeNull();
    expect(shown.at(-1)).toMatchObject({ owner: { idElement: 4 }, canAdd: true, rollFrom: {} });
    expect(sa_listHands.mock.callCount()).toBe(1);
  });
});
