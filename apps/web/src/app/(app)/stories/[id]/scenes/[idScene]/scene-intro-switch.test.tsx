import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { RunPlaySpace, RunScene } from "@/lib/run";

const standard: RunScene = { idStoryScene: -15, title: "The docks", status: "PENDING" };

type KindSet = { ok: true; space: RunPlaySpace } | { ok: false; error: string };
const sa_setSceneIntro = mock.fn(
  async (_idStory: number, _idStoryScene: number, intro: boolean): Promise<KindSet> => ({
    ok: true,
    space: {
      scene: { ...standard, kind: intro ? "INTRO" : "STANDARD" },
      tags: [],
      coverUrl: null,
      inPlay: [],
    },
  }),
);

let SceneIntroSwitch: typeof import("./scene-intro-switch").SceneIntroSwitch;

describe("SceneIntroSwitch", () => {
  before(async () => {
    mock.module("@/components/run/actions", { namedExports: { sa_setSceneIntro } });
    ({ SceneIntroSwitch } = await import("./scene-intro-switch"));
  });

  beforeEach(() => sa_setSceneIntro.mock.resetCalls());
  afterEach(clearToasts);

  function render(
    scene: RunScene,
    onChange = mock.fn<(scene: RunScene) => void>(),
    locked = false,
  ) {
    renderWithProviders(
      <>
        <SceneIntroSwitch idStory={-4} scene={scene} locked={locked} onChange={onChange} />
        <Toaster />
      </>,
    );
    return onChange;
  }

  it("is off for a standard scene, and turning it on makes the scene an introduction", async () => {
    const user = userEvent.setup();
    const onChange = render(standard);
    const intro = screen.getByRole("switch", { name: "Intro" });
    expect(intro).not.toBeChecked();

    await user.click(intro);

    await waitFor(() => expect(onChange.mock.callCount()).toBe(1));
    expect(sa_setSceneIntro.mock.calls[0].arguments).toEqual([-4, -15, true]);
    expect(onChange.mock.calls[0].arguments[0]).toMatchObject({ kind: "INTRO" });
  });

  it("is on for an introduction, and turning it off makes the scene standard again", async () => {
    const user = userEvent.setup();
    const onChange = render({ ...standard, kind: "INTRO" });
    const intro = screen.getByRole("switch", { name: "Intro" });
    expect(intro).toBeChecked();

    await user.click(intro);

    await waitFor(() => expect(onChange.mock.callCount()).toBe(1));
    expect(sa_setSceneIntro.mock.calls[0].arguments).toEqual([-4, -15, false]);
  });

  it("changes nothing when the action refuses", async () => {
    const user = userEvent.setup();
    sa_setSceneIntro.mock.mockImplementationOnce(async () => ({ ok: false, error: "Refused." }));
    const onChange = render(standard);

    await user.click(screen.getByRole("switch", { name: "Intro" }));
    await waitFor(() => expect(sa_setSceneIntro.mock.callCount()).toBe(1));
    expect(onChange.mock.callCount()).toBe(0);
  });

  it("is disabled on a complete scene", () => {
    render({ ...standard, status: "COMPLETE" }, undefined, true);
    expect(screen.getByRole("switch", { name: "Intro" })).toBeDisabled();
  });
});
