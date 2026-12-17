import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { RunPlaySpace } from "@/lib/run";
import type { IntroState } from "@/components/run/actions";

const space: RunPlaySpace = {
  scene: { idStoryScene: 7, title: "Introduction", status: "ACTIVE" },
  tags: [],
  coverUrl: null,
  inPlay: [],
};

const sa_startIntroScene = mock.fn(async (_idStory: number, _input: { copyPrevious: boolean }) => ({
  ok: true as const,
  space,
}));
const sa_loadRunScene = mock.fn(async (_idStory: number, _idStoryScene: number) => ({
  ok: true as const,
  space,
}));

let RunIntroDialog: typeof import("./run-intro-dialog").RunIntroDialog;

describe("RunIntroDialog", () => {
  before(async () => {
    mock.module("@/components/run/actions", {
      namedExports: { sa_startIntroScene, sa_loadRunScene },
    });
    ({ RunIntroDialog } = await import("./run-intro-dialog"));
  });

  beforeEach(() => {
    sa_startIntroScene.mock.resetCalls();
    sa_loadRunScene.mock.resetCalls();
  });

  afterEach(clearToasts);

  function render(
    state: IntroState,
    { idCurrentScene = null as number | null } = {},
    onLoaded: (space: RunPlaySpace) => void = () => {},
  ) {
    return renderWithProviders(
      <>
        <RunIntroDialog
          idStory={-4}
          state={state}
          idCurrentScene={idCurrentScene}
          onClose={() => {}}
          onLoaded={onLoaded}
          onExisting={() => {}}
        />
        <Toaster />
      </>,
    );
  }

  const copyState: IntroState = {
    existing: null,
    previous: { idStoryScene: 5, elementCount: 3 },
  };

  it("Start copies when the box is left ticked and not when it is cleared", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    const first = render(copyState, {}, onLoaded);
    expect(await screen.findByRole("checkbox")).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_startIntroScene.mock.calls[0].arguments).toEqual([-4, { copyPrevious: true }]);
    first.unmount();

    render(copyState, {}, onLoaded);
    await user.click(await screen.findByRole("checkbox"));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sa_startIntroScene.mock.callCount()).toBe(2));
    expect(sa_startIntroScene.mock.calls[1].arguments).toEqual([-4, { copyPrevious: false }]);
  });

  it("Switch puts the table on the existing intro", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render({ existing: { idStoryScene: 7 }, previous: null }, { idCurrentScene: 2 }, onLoaded);
    await user.click(await screen.findByRole("button", { name: /^Switch/ }));
    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_loadRunScene.mock.calls[0].arguments).toEqual([-4, 7]);
    expect(sa_startIntroScene.mock.callCount()).toBe(0);
  });

  it("no switch when the table is already on it", async () => {
    render({ existing: { idStoryScene: 7 }, previous: null }, { idCurrentScene: 7 });
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: /^Switch/ })).not.toBeInTheDocument();
  });
});
