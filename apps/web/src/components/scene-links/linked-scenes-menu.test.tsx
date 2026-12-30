import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { RunScene } from "@/lib/run";
import type { SceneLinksResult } from "./actions";

const scene: RunScene = { idStoryScene: 9, title: "The docks", status: "ACTIVE" };
const vault: RunScene = { idStoryScene: 12, title: "The vault", status: "PENDING" };
const rooftop: RunScene = { idStoryScene: 14, title: "Rooftop chase", status: "COMPLETE" };
const cellar: RunScene = { idStoryScene: 20, title: "The cellar", status: "PENDING" };
const statusOptions = [
  { key: "PENDING", label: "Pending", next: [] },
  { key: "ACTIVE", label: "Active", next: [] },
  { key: "COMPLETE", label: "Complete", next: [] },
];

const sa_listLinkedScenes = mock.fn(async (): Promise<RunScene[]> => [vault, rooftop]);
const sa_searchLinkableScenes = mock.fn(async (): Promise<RunScene[]> => [cellar]);
const sa_linkScenes = mock.fn(async (): Promise<SceneLinksResult> => ({
  ok: true,
  linked: [cellar, vault, rooftop],
}));
const sa_unlinkScenes = mock.fn(async (): Promise<SceneLinksResult> => ({
  ok: true,
  linked: [rooftop],
}));

const sa_getStoryScene = mock.fn(async (_idStoryScene: number) => null);

let LinkedScenesMenu: typeof import("./linked-scenes-menu").LinkedScenesMenu;

describe("LinkedScenesMenu", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_listLinkedScenes,
        sa_searchLinkableScenes,
        sa_linkScenes,
        sa_unlinkScenes,
      },
    });
    // The info button on each row is the scene's own panel
    // (SceneInfoPopover), which reads the scene and its workflows itself.
    mock.module("@/components/prep/actions", { namedExports: { sa_getStoryScene } });
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions: async () => [], sa_setRowStatus: mock.fn() },
    });
    mock.module("@/components/uploads/actions", {
      namedExports: { sa_attachToHolder: mock.fn(), sa_listAttachments: async () => [] },
    });
    ({ LinkedScenesMenu } = await import("./linked-scenes-menu"));
  });

  beforeEach(() => {
    for (const action of [
      sa_listLinkedScenes,
      sa_searchLinkableScenes,
      sa_linkScenes,
      sa_unlinkScenes,
    ]) {
      action.mock.resetCalls();
    }
    sa_getStoryScene.mock.resetCalls();
    sa_listLinkedScenes.mock.mockImplementation(async () => [vault, rooftop]);
  });

  afterEach(clearToasts);

  function render(
    props: { alwaysShown?: boolean; canLink?: boolean } = {},
    onChoose: (target: RunScene) => void = () => {},
  ) {
    return renderWithProviders(
      <>
        <LinkedScenesMenu
          idStory={7}
          scene={scene}
          statusOptions={statusOptions as never}
          onChoose={onChoose}
          {...props}
        />
        <Toaster />
      </>,
    );
  }

  const trigger = () => screen.findByRole("button", { name: /^Linked scenes/ });

  it("draws nothing for a scene with no links", async () => {
    sa_listLinkedScenes.mock.mockImplementation(async () => []);
    render();
    await waitFor(() => expect(sa_listLinkedScenes.mock.callCount()).toBe(1));
    expect(sa_listLinkedScenes.mock.calls[0].arguments).toEqual([7, 9]);
    expect(screen.queryByRole("button", { name: /^Linked scenes/ })).toBeNull();
  });

  it("is drawn with no links where it is always shown", async () => {
    sa_listLinkedScenes.mock.mockImplementation(async () => []);
    render({ alwaysShown: true });
    expect(await trigger()).toBeTruthy();
  });

  it("hands the scene pressed to the page", async () => {
    const user = userEvent.setup();
    const onChoose = mock.fn<(target: RunScene) => void>();
    render({}, onChoose);

    await user.click(await trigger());
    await user.click(await screen.findByRole("button", { name: /^The vault/ }));

    expect(onChoose.mock.calls.map((call) => call.arguments[0])).toEqual([vault]);
  });

  it("offers to link a scene only where links are made", async () => {
    const user = userEvent.setup();
    const first = render();
    await user.click(await trigger());
    await screen.findByRole("button", { name: /^The vault/ });
    expect(screen.queryByRole("button", { name: /Link a scene/ })).toBeNull();
    first.unmount();

    render({ canLink: true });
    await user.click(await trigger());
    expect(await screen.findByRole("button", { name: /Link a scene/ })).toBeTruthy();
  });

  it("links the scene chosen from the search and lists it", async () => {
    const user = userEvent.setup();
    render({ alwaysShown: true, canLink: true });
    await user.click(await trigger());
    await user.click(await screen.findByRole("button", { name: /Link a scene/ }));

    await user.click(await screen.findByRole("button", { name: /^The cellar/ }));

    await waitFor(() => expect(sa_linkScenes.mock.callCount()).toBe(1));
    expect(sa_linkScenes.mock.calls[0].arguments).toEqual([7, 9, 20]);
    // Back in the list of linked scenes, with its trashcan beside it.
    expect(
      await screen.findByRole("button", { name: /Remove the link to The cellar/ }),
    ).toBeTruthy();
  });

  it("opens a linked scene's own panel from its info button, without choosing it", async () => {
    const user = userEvent.setup();
    const onChoose = mock.fn<(target: RunScene) => void>();
    render({}, onChoose);
    await user.click(await trigger());
    await screen.findByRole("button", { name: /^The vault/ });

    await user.click(screen.getAllByRole("button", { name: "Scene info" })[0]);

    // The list is in the order the action gave it, the vault first.
    await waitFor(() => expect(sa_getStoryScene.mock.callCount()).toBe(1));
    expect(sa_getStoryScene.mock.calls[0].arguments).toEqual([12]);
    expect(onChoose.mock.callCount()).toBe(0);
  });

  it("removes a link only once the question is answered", async () => {
    const user = userEvent.setup();
    const onChoose = mock.fn<(target: RunScene) => void>();
    render({}, onChoose);
    await user.click(await trigger());

    await user.click(await screen.findByRole("button", { name: /Remove the link to The vault/ }));
    expect(sa_unlinkScenes.mock.callCount()).toBe(0);
    await user.click(await screen.findByRole("button", { name: "Remove link" }));

    await waitFor(() => expect(sa_unlinkScenes.mock.callCount()).toBe(1));
    expect(sa_unlinkScenes.mock.calls[0].arguments).toEqual([7, 9, 12]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Remove the link to The vault/ })).toBeNull(),
    );
    // Pressing the trashcan was not choosing the scene.
    expect(onChoose.mock.callCount()).toBe(0);
  });
});
