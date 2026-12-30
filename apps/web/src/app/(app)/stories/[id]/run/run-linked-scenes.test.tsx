import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { RunPlaySpace, RunScene } from "@/lib/run";
import type { LoadRunSceneResult } from "@/components/run/actions";

const scene: RunScene = { idStoryScene: 9, title: "The docks", status: "ACTIVE" };
const vault: RunScene = { idStoryScene: 12, title: "The vault", status: "PENDING" };
const space: RunPlaySpace = {
  scene: { ...vault, status: "ACTIVE" },
  tags: [],
  coverUrl: null,
  inPlay: [],
};
const statusOptions = [
  { key: "PENDING", label: "Pending", next: [] },
  { key: "ACTIVE", label: "Active", next: [] },
];

const sa_transitionRunScene = mock.fn(
  async (_idStory: number, _from: number, _to: number): Promise<LoadRunSceneResult> => ({
    ok: true,
    space,
  }),
);

let RunLinkedScenes: typeof import("./run-linked-scenes").RunLinkedScenes;

describe("RunLinkedScenes", () => {
  before(async () => {
    mock.module("@/components/run/actions", { namedExports: { sa_transitionRunScene } });
    mock.module("@/components/scene-links/actions", {
      namedExports: {
        sa_listLinkedScenes: async () => [vault],
        sa_searchLinkableScenes: async () => [],
        sa_linkScenes: mock.fn(),
        sa_unlinkScenes: mock.fn(),
      },
    });
    // The info button on each row is the scene's own panel
    // (SceneInfoPopover), which reads the scene and its workflows itself.
    mock.module("@/components/prep/actions", {
      namedExports: { sa_getStoryScene: async () => null },
    });
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions: async () => [], sa_setRowStatus: mock.fn() },
    });
    mock.module("@/components/uploads/actions", {
      namedExports: { sa_attachToHolder: mock.fn(), sa_listAttachments: async () => [] },
    });
    ({ RunLinkedScenes } = await import("./run-linked-scenes"));
  });

  beforeEach(() => {
    sa_transitionRunScene.mock.resetCalls();
    sa_transitionRunScene.mock.mockImplementation(async () => ({ ok: true, space }));
  });

  afterEach(clearToasts);

  function render(onLoaded: (space: RunPlaySpace) => void = () => {}) {
    return renderWithProviders(
      <>
        <RunLinkedScenes
          idStory={7}
          scene={scene}
          statusOptions={statusOptions as never}
          onLoaded={onLoaded}
        />
        <Toaster />
      </>,
    );
  }

  /** Opens the dropdown and presses the linked scene, which opens the question. */
  async function choose(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: /^Linked scenes/ }));
    await user.click(await screen.findByRole("button", { name: /^The vault/ }));
    return screen.findByRole("alertdialog");
  }

  it("moves the table only once the storyteller confirms", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render(onLoaded);

    const dialog = await choose(user);
    expect(sa_transitionRunScene.mock.callCount()).toBe(0);
    const buttons = [...dialog.querySelectorAll("button")];
    // Cancel at the start, the move at the end, the close button after them.
    await user.click(buttons[1]);

    await waitFor(() => expect(onLoaded.mock.callCount()).toBe(1));
    expect(sa_transitionRunScene.mock.calls[0].arguments).toEqual([7, 9, 12]);
    expect(onLoaded.mock.calls[0].arguments).toEqual([space]);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("moves nothing when the storyteller cancels", async () => {
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render(onLoaded);

    const dialog = await choose(user);
    await user.click(dialog.querySelectorAll("button")[0]);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(sa_transitionRunScene.mock.callCount()).toBe(0);
    expect(onLoaded.mock.callCount()).toBe(0);
  });

  it("keeps the question open and the table where it is on a refusal", async () => {
    sa_transitionRunScene.mock.mockImplementation(async () => ({
      ok: false,
      error: "Refused for the test.",
    }));
    const user = userEvent.setup();
    const onLoaded = mock.fn<(space: RunPlaySpace) => void>();
    render(onLoaded);

    const dialog = await choose(user);
    await user.click(dialog.querySelectorAll("button")[1]);

    await waitFor(() => expect(sa_transitionRunScene.mock.callCount()).toBe(1));
    expect(onLoaded.mock.callCount()).toBe(0);
    expect(screen.queryByRole("alertdialog")).not.toBeNull();
  });
});
