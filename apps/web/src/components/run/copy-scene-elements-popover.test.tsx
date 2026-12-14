import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import type { CopySourceScene } from "@/lib/copy-scene-elements";
import type { SceneItem } from "@/lib/scene-elements";

const STORY = -4;
const CURRENT = -15;

const scenesPage = (from: number, length: number): CopySourceScene[] =>
  Array.from({ length }, (_, index) => ({
    idStoryScene: 100 + from + index,
    title: `Scene ${from + index}`,
    status: "PENDING",
  }));

const person = (idSceneElement: number, label: string, tag: string): SceneItem => ({
  key: `PERSON:${idSceneElement}:${idSceneElement}`,
  idSceneElement,
  kind: "PERSON",
  label,
  detail: null,
  imageUrl: null,
  sceneTags: [tag],
  sceneStatus: "READY",
});

const goblin = person(1, "Goblin", "foes");
const ogre = person(2, "Ogre", "foes");
const chest = person(3, "Chest", "loot");

// How many scenes the story has beside the current one; each test sets it.
let total = 3;
const sa_listCopySourceScenes = mock.fn(async (_story: number, _scene: number, offset: number) =>
  scenesPage(offset, Math.max(0, Math.min(10, total - offset))),
);
const sa_listSceneLinks = mock.fn(async (_story: number, _scene: number) => ({
  tags: ["scene", "foes", "loot"],
  items: [goblin, ogre, chest],
}));
type CopyResult = { ok: true; items: SceneItem[] } | { ok: false; error: string };
const sa_copySceneElements = mock.fn(
  async (_story: number, _scene: number, _source: number, ids: number[]): Promise<CopyResult> => ({
    ok: true,
    items: [goblin, ogre, chest]
      .filter((item) => ids.includes(item.idSceneElement!))
      .map((item) => ({
        ...item,
        key: `${item.key}:copy`,
        idSceneElement: item.idSceneElement! + 50,
      })),
  }),
);

// jsdom has no IntersectionObserver: this one remembers what watches it, so
// a test can say the end of the list has been scrolled into view.
const observers = new Set<{ callback: IntersectionObserverCallback }>();
class FakeIntersectionObserver {
  callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}
async function reachEnd() {
  await act(async () => {
    for (const observer of [...observers]) {
      observer.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    }
  });
}

// Zag only selects the highlighted item, and opens with its input modality
// "virtual", so a lone synthetic hover is ignored: the nudge loop
// run-scene-stacks-menu.test.tsx uses.
async function choose(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  let step = 0;
  await waitFor(async () => {
    step += 1;
    await user.pointer({ target: element, coords: { clientX: step, clientY: step } });
    expect(element).toHaveAttribute("data-highlighted");
  });
  await user.click(element);
}

let CopySceneElementsPopover: typeof import("./copy-scene-elements-popover").CopySceneElementsPopover;
let SceneItemsProvider: typeof import("@/components/table-shell/scene-items-context").SceneItemsProvider;
let useSceneItems: typeof import("@/components/table-shell/use-scene-items").useSceneItems;
let useSceneItemsContext: typeof import("@/components/table-shell/scene-items-context").useSceneItemsContext;
let Toaster: typeof import("@/components/ui/toaster").Toaster;

describe("CopySceneElementsPopover", () => {
  const realObserver = globalThis.IntersectionObserver;

  before(async () => {
    // jsdom's elements have no scrollTo, which zag's select calls on its
    // list to bring the highlighted option into view.
    Element.prototype.scrollTo ??= () => {};
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    mock.module("@/components/scene-elements/actions", {
      namedExports: { sa_listCopySourceScenes, sa_listSceneLinks, sa_copySceneElements },
    });
    ({ CopySceneElementsPopover } = await import("./copy-scene-elements-popover"));
    ({ SceneItemsProvider, useSceneItemsContext } =
      await import("@/components/table-shell/scene-items-context"));
    ({ useSceneItems } = await import("@/components/table-shell/use-scene-items"));
    ({ Toaster } = await import("@/components/ui/toaster"));
  });

  after(() => {
    globalThis.IntersectionObserver = realObserver;
  });

  beforeEach(() => {
    total = 3;
    observers.clear();
    sa_listCopySourceScenes.mock.resetCalls();
    sa_listSceneLinks.mock.resetCalls();
    sa_copySceneElements.mock.resetCalls();
    sa_copySceneElements.mock.restore();
  });

  afterEach(clearToasts);

  /** The table's items, counted, so a test sees what the copy put in play. */
  function Probe() {
    return <output data-testid="in-play">{useSceneItemsContext().items.length}</output>;
  }
  function Table() {
    const sceneItems = useSceneItems([]);
    return (
      <SceneItemsProvider value={sceneItems}>
        <CopySceneElementsPopover idStory={STORY} idStoryScene={CURRENT} />
        <Probe />
        <Toaster />
      </SceneItemsProvider>
    );
  }

  const trigger = () => screen.getByRole("button", { name: "Copy elements from another scene" });
  const ok = () => screen.getByRole("button", { name: "OK" });

  /** Opens the popover and waits for its first scenes. */
  async function open(user: ReturnType<typeof userEvent.setup>) {
    renderWithProviders(<Table />);
    await user.click(trigger());
    await screen.findByRole("dialog");
    await waitFor(() => expect(sa_listCopySourceScenes.mock.callCount()).toBeGreaterThan(0));
  }

  /** Chooses a scene from the select, and waits for its checklist. */
  async function chooseScene(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole("combobox", { name: "Scene" }));
    await choose(user, await screen.findByRole("option", { name: new RegExp(name) }));
    await screen.findByRole("checkbox", { name: "Goblin" });
  }

  it("asks for the first scenes on opening and offers them", async () => {
    const u = userEvent.setup();
    await open(u);

    expect(sa_listCopySourceScenes.mock.calls[0].arguments).toEqual([STORY, CURRENT, 0]);
    await u.click(screen.getByRole("combobox", { name: "Scene" }));
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    expect(ok()).toBeDisabled();
  });

  it("enables OK only while something is ticked", async () => {
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");

    expect(sa_listSceneLinks.mock.calls[0].arguments).toEqual([STORY, 101]);
    expect(ok()).toBeDisabled();
    await u.click(screen.getByRole("checkbox", { name: "Goblin" }));
    expect(ok()).toBeEnabled();
    await u.click(screen.getByRole("checkbox", { name: "Goblin" }));
    expect(ok()).toBeDisabled();
  });

  it("ticks and clears a whole stack from the stack's own checkbox, and leaves empty stacks out", async () => {
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");

    expect(screen.queryByRole("checkbox", { name: "scene" })).toBeNull();
    await u.click(screen.getByRole("checkbox", { name: "foes" }));
    expect(screen.getByRole("checkbox", { name: "Goblin" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Ogre" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Chest" })).not.toBeChecked();

    await u.click(screen.getByRole("checkbox", { name: "foes" }));
    expect(screen.getByRole("checkbox", { name: "Goblin" })).not.toBeChecked();
    expect(ok()).toBeDisabled();
  });

  it("clears the ticks when another scene is chosen", async () => {
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");
    await u.click(screen.getByRole("checkbox", { name: "Goblin" }));

    await chooseScene(u, "Scene 2");

    await waitFor(() => expect(sa_listSceneLinks.mock.callCount()).toBe(2));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Goblin" })).not.toBeChecked());
    expect(ok()).toBeDisabled();
  });

  it("copies the ticked elements, puts them in play and closes", async () => {
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");
    await u.click(screen.getByRole("checkbox", { name: "foes" }));
    await u.click(screen.getByRole("checkbox", { name: "Ogre" }));
    await u.click(screen.getByRole("checkbox", { name: "Chest" }));

    await u.click(ok());

    await waitFor(() => expect(sa_copySceneElements.mock.callCount()).toBe(1));
    const [story, scene, source, ids] = sa_copySceneElements.mock.calls[0].arguments;
    expect([story, scene, source]).toEqual([STORY, CURRENT, 101]);
    expect([...ids].sort()).toEqual([1, 3]);
    await waitFor(() => expect(screen.getByTestId("in-play")).toHaveTextContent("2"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says why a copy was refused and stays open", async () => {
    sa_copySceneElements.mock.mockImplementation(async () => ({
      ok: false,
      error: "That scene is complete, so nothing in it can change.",
    }));
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");
    await u.click(screen.getByRole("checkbox", { name: "Goblin" }));

    await u.click(ok());

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("in-play")).toHaveTextContent("0");
  });

  it("reads the next scenes when the end of the list is reached, until a page comes back short", async () => {
    total = 14;
    const u = userEvent.setup();
    await open(u);
    await u.click(screen.getByRole("combobox", { name: "Scene" }));
    await waitFor(async () => expect(await screen.findAllByRole("option")).toHaveLength(10));

    await reachEnd();
    await waitFor(() => expect(sa_listCopySourceScenes.mock.callCount()).toBe(2));
    expect(sa_listCopySourceScenes.mock.calls[1].arguments).toEqual([STORY, CURRENT, 10]);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(14));

    // The second page was short, so there is nothing more to ask for.
    await reachEnd();
    expect(sa_listCopySourceScenes.mock.callCount()).toBe(2);
  });

  it("closes on Cancel without copying", async () => {
    const u = userEvent.setup();
    await open(u);
    await chooseScene(u, "Scene 1");
    await u.click(screen.getByRole("checkbox", { name: "Goblin" }));

    await u.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sa_copySceneElements.mock.callCount()).toBe(0);
  });
});
