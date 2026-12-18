import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { RunPlaySpace, RunScene } from "@/lib/run";
import type { IntroState } from "@/components/run/actions";
import type { StatusOption } from "@/lib/status";

const options: StatusOption[] = [
  { key: "PENDING", label: "Pending", description: null, from: null },
  { key: "ACTIVE", label: "Active", description: null, from: null },
  { key: "COMPLETE", label: "Complete", description: null, from: null },
];

const scenes: RunScene[] = [
  { idStoryScene: 1, title: "The docks", status: "ACTIVE" },
  { idStoryScene: 2, title: "The abbey", status: "PENDING" },
  { idStoryScene: 3, title: "The crossing", status: "COMPLETE", sessionHeading: "3. Kildealg" },
];

const spaceFor = (scene: RunScene): RunPlaySpace => ({
  scene: { ...scene, status: "ACTIVE" },
  tags: [],
  coverUrl: null,
  inPlay: [],
});

const sa_listRunScenes = mock.fn(async (_idStory: number) => scenes);
const sa_loadRunScene = mock.fn(async (_idStory: number, idStoryScene: number) => ({
  ok: true as const,
  space: spaceFor(scenes.find((scene) => scene.idStoryScene === idStoryScene)!),
}));
const sa_createRunScene = mock.fn(
  async (
    _idStory: number,
    input: { title: string; description: string },
  ): Promise<
    { ok: true; space: RunPlaySpace } | { ok: false; errors: Record<string, string> }
  > => ({
    ok: true,
    space: spaceFor({ idStoryScene: 9, title: input.title, status: "ACTIVE" }),
  }),
);

const sa_getIntroState = mock.fn(async (_idStory: number): Promise<IntroState | null> => ({
  existing: null,
  previous: null,
}));
const sa_startIntroScene = mock.fn(
  async (
    _idStory: number,
    _input: { copyPrevious: boolean },
  ): Promise<
    | { ok: true; space: RunPlaySpace }
    | { ok: false; existing: number }
    | { ok: false; error: string }
  > => ({
    ok: true,
    space: spaceFor({ idStoryScene: 8, title: "Introduction", status: "ACTIVE" }),
  }),
);

let RunSceneSelect: typeof import("./run-scene-select").RunSceneSelect;

// The menu selects only the highlighted item, and a single synthetic hover
// does not reliably highlight it; see the logout test in app-header.test.tsx.
const sa_setSceneIntro = mock.fn(
  async (
    _idStory: number,
    idStoryScene: number,
    intro: boolean,
  ): Promise<{ ok: true; space: RunPlaySpace } | { ok: false; error: string }> => ({
    ok: true,
    space: spaceFor({
      idStoryScene,
      title: "The docks",
      status: "ACTIVE",
      kind: intro ? "INTRO" : "STANDARD",
    }),
  }),
);

async function choose(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  const item = await screen.findByRole("menuitem", { name });
  let step = 0;
  await waitFor(async () => {
    step += 1;
    await user.pointer({ target: item, coords: { clientX: step, clientY: step } });
    expect(item).toHaveAttribute("data-highlighted");
  });
  await user.click(item);
}

describe("RunSceneSelect", () => {
  before(async () => {
    mock.module("@/components/live/actions", { namedExports: { sa_createLiveScene: mock.fn() } });
    mock.module("@/components/run/actions", {
      namedExports: {
        sa_listRunScenes,
        sa_loadRunScene,
        sa_createRunScene,
        sa_getIntroState,
        sa_startIntroScene,
        sa_setSceneIntro,
      },
    });
    ({ RunSceneSelect } = await import("./run-scene-select"));
  });

  beforeEach(() => {
    sa_listRunScenes.mock.resetCalls();
    sa_loadRunScene.mock.resetCalls();
    sa_createRunScene.mock.resetCalls();
    sa_getIntroState.mock.resetCalls();
    sa_startIntroScene.mock.resetCalls();
    sa_setSceneIntro.mock.resetCalls();
  });

  afterEach(clearToasts);

  function render(
    { hasSession = true, scene = scenes[0] as RunScene | null } = {},
    onLoaded: (space: RunPlaySpace) => void = () => {},
  ) {
    return renderWithProviders(
      <>
        <RunSceneSelect
          idStory={-4}
          scene={scene}
          hasSession={hasSession}
          statusOptions={options}
          onLoaded={onLoaded}
        />
        <Toaster />
      </>,
    );
  }

  it("names the scene the table is on, in its tooltip rather than on the button", async () => {
    const user = userEvent.setup();
    render();
    const button = screen.getByRole("button", { name: "Scene: The docks" });
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent(/^Scene$/);
    await user.hover(button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("The docks");
  });

  it("with no session being played, lists the scenes without letting one be chosen, but makes a new one", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({ hasSession: false, scene: null }, onLoaded);

    await user.click(screen.getByRole("button", { name: "Scene: None" }));
    const docks = await screen.findByRole("menuitem", { name: /The docks/ });
    expect(docks).toHaveAttribute("data-disabled");
    expect(screen.getByRole("menuitem", { name: "Create new scene" })).not.toHaveAttribute(
      "data-disabled",
    );

    await choose(user, "Create new scene");
    const dialog = await screen.findByRole("dialog", { name: "New scene" });
    await user.type(within(dialog).getByRole("textbox", { name: /^Title/ }), "Between sessions");
    await user.click(within(dialog).getByRole("button", { name: "Create scene" }));
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_loadRunScene.mock.callCount()).toBe(0);
  });

  it("offers Create new scene first, then the recent scenes with their status", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));

    await waitFor(() => expect(screen.getAllByRole("menuitem")).toHaveLength(6));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Create new scene",
      "Intro mode",
      "Make this an intro scene",
      "The docksActive",
      "The abbeyPending",
      // The sitting it was played in, under its title.
      "The crossing3. KildealgComplete",
    ]);
    expect(sa_listRunScenes.mock.calls[0].arguments).toEqual([-4]);
  });

  it("offers a preview of each scene in another tab, apart from choosing it", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await waitFor(() => expect(screen.getAllByRole("menuitem")).toHaveLength(6));

    const previews = screen.getAllByRole("link", { name: /^Preview / });
    expect(previews.map((link) => link.getAttribute("aria-label"))).toEqual([
      "Preview The docks",
      "Preview The abbey",
      "Preview The crossing",
    ]);
    expect(previews.map((link) => link.getAttribute("href"))).toEqual([
      "/stories/-4/scenes/1/preview",
      "/stories/-4/scenes/2/preview",
      "/stories/-4/scenes/3/preview",
    ]);
    for (const link of previews) expect(link).toHaveAttribute("target", "_blank");
    // Beside the item, not in it, so the item's own name is the scene's.
    expect(screen.getByRole("menuitem", { name: /^The abbey/ })).not.toContainElement(previews[1]);
    await user.hover(previews[1]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Preview in a new tab");
    expect(sa_loadRunScene.mock.callCount()).toBe(0);
  });

  it("marks the scene the table is on in the list", async () => {
    const user = userEvent.setup();
    render({ scene: scenes[1] });

    await user.click(screen.getByRole("button", { name: "Scene: The abbey" }));

    await waitFor(() => expect(screen.getAllByRole("menuitem")).toHaveLength(6));
    const current = screen
      .getAllByRole("menuitem")
      .filter((item) => item.getAttribute("aria-current") === "true");
    expect(current.map((item) => item.textContent)).toEqual(["The abbeyPending"]);
  });

  it("loads a pending scene straight away", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({}, onLoaded);

    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, /^The abbey/);

    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_loadRunScene.mock.calls[0].arguments).toEqual([-4, 2]);
    expect(onLoaded.mock.calls[0].arguments[0].scene?.title).toBe("The abbey");
  });

  it("loads a complete scene straight away, without asking", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({}, onLoaded);

    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, /^The crossing/);

    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_loadRunScene.mock.calls[0].arguments).toEqual([-4, 3]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates a new scene from a dialog and loads it", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({}, onLoaded);

    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Create new scene");

    const dialog = await screen.findByRole("dialog", { name: "New scene" });
    await user.click(within(dialog).getByRole("button", { name: "Create scene" }));
    expect(await within(dialog).findByText("Please give the scene a title.")).toBeInTheDocument();
    expect(sa_createRunScene.mock.callCount()).toBe(0);

    await user.type(within(dialog).getByRole("textbox", { name: /^Title/ }), "The ambush");
    await user.click(within(dialog).getByRole("button", { name: "Create scene" }));

    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_createRunScene.mock.calls[0].arguments).toEqual([
      -4,
      { title: "The ambush", description: "" },
    ]);
    expect(onLoaded.mock.calls[0].arguments[0].scene?.title).toBe("The ambush");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New scene" })).not.toBeInTheDocument(),
    );
  });

  it("Intro mode stands between Create new scene and the scene list", async () => {
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await waitFor(() => expect(screen.getAllByRole("menuitem")).toHaveLength(6));
    const names = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(names.slice(0, 2)).toEqual(["Create new scene", "Intro mode"]);
    expect(names[3]).toBe("The docksActive");
  });

  it("makes the scene the table is on an introduction, and an introduction standard again", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    const view = render({}, onLoaded);
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Make this an intro scene");
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_setSceneIntro.mock.calls[0].arguments).toEqual([-4, scenes[0].idStoryScene, true]);
    view.unmount();

    render({ scene: { ...scenes[0], kind: "INTRO" } }, onLoaded);
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Make this a standard scene");
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(2));
    expect(sa_setSceneIntro.mock.calls[1].arguments).toEqual([-4, scenes[0].idStoryScene, false]);
  });

  it("Intro mode cannot be chosen with no session", async () => {
    const user = userEvent.setup();
    render({ hasSession: false, scene: null });
    await user.click(screen.getByRole("button", { name: "Scene: None" }));
    expect(await screen.findByRole("menuitem", { name: "Intro mode" })).toHaveAttribute(
      "data-disabled",
    );
  });

  it("starts an intro at once when there is none and nothing to copy", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({}, onLoaded);
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Intro mode");
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_startIntroScene.mock.calls[0].arguments).toEqual([-4, { copyPrevious: false }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before copying the previous intro's elements", async () => {
    sa_getIntroState.mock.mockImplementationOnce(async () => ({
      existing: null,
      previous: { idStoryScene: 5, elementCount: 3 },
    }));
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Intro mode");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(sa_startIntroScene.mock.callCount()).toBe(0);
  });

  it("offers the existing intro when the session has one", async () => {
    sa_getIntroState.mock.mockImplementationOnce(async () => ({
      existing: { idStoryScene: 7 },
      previous: null,
    }));
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Intro mode");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Switch/ })).toBeInTheDocument();
    expect(sa_startIntroScene.mock.callCount()).toBe(0);
  });

  it("the copy dialog's Start, finding an intro already made, offers to switch to it", async () => {
    sa_getIntroState.mock.mockImplementationOnce(async () => ({
      existing: null,
      previous: { idStoryScene: 5, elementCount: 3 },
    }));
    sa_startIntroScene.mock.mockImplementationOnce(async () => ({ ok: false, existing: 2 }));
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({}, onLoaded);
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Intro mode");
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Start" }));

    const switchTo = await within(dialog).findByRole("button", { name: /^Switch/ });
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(switchTo);
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_loadRunScene.mock.calls.map((call) => call.arguments)).toEqual([[-4, 2]]);
    expect(sa_startIntroScene.mock.callCount()).toBe(1);
  });

  it("offers the existing intro when the start finds one", async () => {
    sa_startIntroScene.mock.mockImplementationOnce(async () => ({ ok: false, existing: 7 }));
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Scene: The docks" }));
    await choose(user, "Intro mode");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Switch/ })).toBeInTheDocument();
  });
});
