import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, settle } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import { UserProvider } from "@/components/auth/user-provider";
import type { SceneItem } from "@/lib/scene-elements";
import type { RunScene } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import { currentUser, mockHeader, mockNavigation, mockRouter } from "@/test/mocks";
import { installFakeAudio } from "@/test/fake-audio";

const user = currentUser();

const scene: RunScene = {
  idStoryScene: -15,
  title: "Strangers in the morning",
  status: "ACTIVE",
  text: { description: "Fog on the water.", notes: null },
};

const dafydd: SceneItem = {
  key: "PERSON:5:9",
  idSceneElement: 9,
  kind: "PERSON",
  label: "Dafydd",
  detail: "Shell seller",
  imageUrl: "https://x.test/dafydd.png",
  sceneTags: ["scene"],
  sceneStatus: "READY",
};

const sessions = [
  { idStorySession: -31, label: "Session 1" },
  { idStorySession: -30, label: "3. Kildealg" },
];

// The scene workflow's shape: each status may move to any other.
const sceneStatusOptions: StatusOption[] = ["PENDING", "ACTIVE", "COMPLETE"].map((key) => ({
  key,
  label: key.charAt(0) + key.slice(1).toLowerCase(),
  description: null,
  from: null,
}));

type SessionResult = { ok: true; idStorySession: number | null } | { ok: false; error: string };
const sa_setLiveSceneSession = mock.fn(
  async (
    _story: number,
    _scene: number,
    idStorySession: number | null,
  ): Promise<SessionResult> => ({
    ok: true,
    idStorySession,
  }),
);
const sa_setLiveSceneText = mock.fn(
  async (
    _story: number,
    _scene: number,
    values: { title?: string; description: string; notes: string },
  ) => ({
    ok: true as const,
    text: { description: values.description || null, notes: values.notes || null },
    title: values.title,
  }),
);
// The header's selector: its search, and what its + writes; the selector's
// own test file covers both.
const sa_searchLiveScenes = mock.fn(
  async (
    _idStory: number,
    _search: { query: string; statuses: string[]; sessions: number[] },
  ) => [],
);
const sa_createLiveScene = mock.fn(async (_idStory: number, values: { title: string }) => ({
  ok: true as const,
  space: {
    scene: { idStoryScene: -17, title: values.title, status: "PENDING" },
    tags: [],
    coverUrl: null,
    inPlay: [],
  },
}));
const push = mock.fn((_href: string) => {});
type Cleared = { ok: true } | { ok: false; error: string };
const sa_clearLiveSceneCover = mock.fn(
  async (_story: number, _scene: number): Promise<Cleared> => ({ ok: true }),
);

// The library's Attachments tab reads these; counted to see it read again.
const sa_listAttachments = mock.fn(async (_kind: string, _idExternal: number) => []);

const sa_setRowStatus = mock.fn(async (_table: string, _id: number, status: string) => ({
  ok: true as const,
  status,
}));

const sa_setSceneElementView = mock.fn(
  async (
    _story: number,
    _scene: number,
    input: { view: "PILL" | "CARD"; size?: "SMALL" | "MEDIUM" | "LARGE" },
  ) => ({
    ok: true as const,
    elementView: { view: input.view, size: input.size ?? ("MEDIUM" as const) },
  }),
);

// What an Audio element's controls would send if this page reached the table; it never does.
const sa_setSceneElementAudio = mock.fn();

let LiveTable: typeof import("./live-table").LiveTable;
type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];

function renderTable(
  start: RunScene = scene,
  idStorySession: number | null = -30,
  coverUrl: string | null = null,
  inPlay: SceneItem[] = [dafydd],
) {
  return renderWithProviders(
    <UserProvider user={user}>
      <UserPreferencesProvider preferences={{}}>
        <LiveTable
          idStory={-4}
          title="Psychoneira"
          scene={start}
          initialTags={["scene"]}
          initialCoverUrl={coverUrl}
          initialInPlay={inPlay}
          sessions={sessions}
          idStorySession={idStorySession}
          sceneStatusOptions={sceneStatusOptions}
        />
        <Toaster />
      </UserPreferencesProvider>
    </UserProvider>,
  );
}

describe("LiveTable", () => {
  before(async () => {
    Element.prototype.scrollIntoView = () => {};
    mock.module("@/components/sessions/actions", {
      namedExports: {
        sa_listUnfinishedSessions: async () => [],
        sa_startPlaying: async () => ({ error: "Not in this test." }),
      },
    });
    mockNavigation({ router: { ...mockRouter(), push }, pathname: "/stories/-4/scenes/-15" });
    mockHeader();
    mock.module("@/components/uploads/actions", {
      namedExports: {
        sa_listAttachments,
        sa_searchAttachments: async () => [],
        sa_attachToHolder: mock.fn(),
        sa_moveStoryAttachmentToSceneCover: mock.fn(),
        sa_moveStoryAttachmentsToScene: mock.fn(),
        sa_moveSceneAttachmentsToStory: mock.fn(),
      },
    });
    mock.module("@/components/elements/actions", {
      namedExports: {
        sa_listElementHistory: mock.fn(async () => ({ rows: [], hasMore: false })),
        sa_getElementDetail: mock.fn(async () => null),
        sa_updateStoryElement: mock.fn(),
        sa_listSceneLibraryElements: mock.fn(async () => []),
        sa_setElementTags: mock.fn(),
      },
    });
    // The Linked scenes dropdown beside the title reads its own list; nothing
    // is linked in these tests.
    mock.module("@/components/scene-links/actions", {
      namedExports: {
        sa_listLinkedScenes: async () => [],
        sa_searchLinkableScenes: async () => [],
        sa_linkScenes: mock.fn(),
        sa_unlinkScenes: mock.fn(),
      },
    });
    mock.module("@/components/scene-elements/actions", {
      namedExports: {
        sa_linkSceneElement: mock.fn(),
        sa_createSceneElement: mock.fn(),
        sa_setSceneElementShowing: mock.fn(),
        sa_setSceneElementStatus: mock.fn(),
        sa_setSceneElementShowInfo: mock.fn(),
        sa_pulseSceneElement: mock.fn(),
        sa_setSceneElementAudio,
        sa_unlinkSceneElement: mock.fn(),
        sa_updateSceneElement: mock.fn(),
        sa_moveSceneElement: mock.fn(),
        sa_listCopySourceScenes: mock.fn(async () => []),
        sa_listSceneLinks: mock.fn(async () => null),
        sa_copySceneElements: mock.fn(),
      },
    });
    mock.module("@/components/run/actions", {
      namedExports: {
        sa_createRunScene: mock.fn(),
        sa_setSceneStacks: mock.fn(),
        sa_setStackWide: mock.fn(),
        sa_setSceneElementView,
      },
    });
    mock.module("@/components/play/actions", { namedExports: { sa_setPlaySceneText: mock.fn() } });
    mock.module("@/components/live/actions", {
      namedExports: {
        sa_createLiveScene,
        sa_getLiveSceneSession: async () => null,
        sa_setLiveSceneSession,
        sa_setLiveSceneText,
        sa_searchLiveScenes,
        sa_duplicateLiveScene: mock.fn(),
        sa_clearLiveSceneCover,
      },
    });
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions: mock.fn(async () => []), sa_setRowStatus },
    });
    mock.module("@/components/prep/actions", {
      namedExports: {
        sa_listStoryElements: mock.fn(async () => []),
        sa_getStoryScene: mock.fn(async () => null),
      },
    });

    ({ LiveTable } = await import("./live-table"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(() => {
    sa_setLiveSceneSession.mock.resetCalls();
    sa_setLiveSceneText.mock.resetCalls();
    sa_setRowStatus.mock.resetCalls();
    sa_createLiveScene.mock.resetCalls();
    push.mock.resetCalls();
  });

  afterEach(clearToasts);

  it("has the library and the scene's stacks, but none of the table's panels, toggles, scene select or reload", async () => {
    renderTable();
    await settle();

    expect(screen.getByRole("region", { name: "Library" })).toBeInTheDocument();
    const space = screen.getByRole("region", { name: "Play space" });
    expect(within(space).getByRole("region", { name: "scene" })).toHaveTextContent("Dafydd");

    // The run page's panel toggles, its reload and its scene select.
    for (const name of ["Library", "Character", "Chat", "Diagnostics", "Reload the scene"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
    // The pill's picture opens to look at, with no tack to put it up for the players.
    expect(within(space).getByRole("button", { name: "Preview Dafydd" })).toBeInTheDocument();
    expect(within(space).queryByRole("button", { name: /picture to the players/ })).toBeNull();
  });

  it("puts the scene's status chip beside its title in the play space, and SCENE BUILDER on the same line", async () => {
    renderTable();
    await settle();

    const space = screen.getByRole("region", { name: "Play space" });
    const title = within(space).getByRole("heading", { name: scene.title });
    const chip = within(space).getByRole("button", { name: "Active" });
    expect(chip).toHaveAttribute("aria-haspopup", "menu");
    // On the title's own line, after it.
    expect(title.parentElement).toHaveTextContent(scene.title);
    expect(title.parentElement).toContainElement(chip);
    expect(title.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The word is on the line the title pill is on, after the pill.
    const builder = within(space).getByText("SCENE BUILDER");
    expect(title.parentElement!.parentElement).toContainElement(builder);
    expect(chip.compareDocumentPosition(builder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The header's "Active" is a filter pill of the scene selector, a toggle;
    // the scene's chip, a menu, is not up there any more.
    const headerChips = within(screen.getByRole("banner"))
      .queryAllByRole("button", { name: "Active" })
      .filter((button) => button.getAttribute("aria-haspopup") === "menu");
    expect(headerChips).toHaveLength(0);
  });

  // Skipped while the header's session select is switched off (live-table.tsx).
  it.skip("sets the sitting the scene was played in from the header's session select, none included", async () => {
    const u = userEvent.setup();
    renderTable();

    const select = within(screen.getByRole("banner")).getByRole("combobox", { name: "Session" });
    expect(select).toHaveValue("-30");

    await u.selectOptions(select, "Session 1");
    await waitFor(() => expect(sa_setLiveSceneSession.mock.callCount()).toBe(1));
    expect(sa_setLiveSceneSession.mock.calls[0].arguments).toEqual([-4, -15, -31]);

    await u.selectOptions(select, "Not played yet");
    await waitFor(() => expect(sa_setLiveSceneSession.mock.callCount()).toBe(2));
    expect(sa_setLiveSceneSession.mock.calls[1].arguments).toEqual([-4, -15, null]);
    expect(select).toHaveValue("");
  });

  // Skipped while the header's session select is switched off (live-table.tsx).
  it.skip("does not offer Not played yet for a complete scene", async () => {
    renderTable({ ...scene, status: "COMPLETE" });
    await settle();

    const select = within(screen.getByRole("banner")).getByRole("combobox", { name: "Session" });
    expect(within(select).getByRole("option", { name: "Not played yet" })).toBeDisabled();
  });

  // Skipped while the header's session select is switched off (live-table.tsx).
  it.skip("puts the session back and says why when the select is refused", async () => {
    const u = userEvent.setup();
    sa_setLiveSceneSession.mock.mockImplementationOnce(async () => ({
      ok: false as const,
      error: "That session is not part of this story.",
    }));
    renderTable();

    const select = within(screen.getByRole("banner")).getByRole("combobox", { name: "Session" });
    await u.selectOptions(select, "Session 1");
    expect(await screen.findByText("That session is not part of this story.")).toBeInTheDocument();
    expect(select).toHaveValue("-30");
  });

  it("renames the scene from the panel behind its title, which says the players write the notes too", async () => {
    const u = userEvent.setup();
    renderTable();

    const space = screen.getByRole("region", { name: "Play space" });
    await u.click(within(space).getByRole("button", { name: scene.title }));
    const panel = await screen.findByRole("dialog", { name: scene.title });
    expect(within(panel).getByText("The players can edit this box too.")).toBeInTheDocument();
    // The scene's pictures under the fields, in one grid behind an upload
    // button: no area apart for the cover.
    expect(within(panel).getByRole("heading", { name: "Pictures" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Upload a picture" })).toBeInTheDocument();
    expect(within(panel).queryByRole("region", { name: "Cover" })).toBeNull();
    expect(within(panel).queryByRole("region", { name: "Other pictures" })).toBeNull();

    const title = within(panel).getByRole("textbox", { name: /Title/ });
    expect(title).toHaveValue(scene.title);
    await u.clear(title);
    await u.type(title, "Strangers at noon");
    await u.click(within(panel).getByRole("button", { name: "Save scene" }));

    await waitFor(() => expect(sa_setLiveSceneText.mock.callCount()).toBe(1));
    expect(sa_setLiveSceneText.mock.calls[0].arguments).toEqual([
      -4,
      -15,
      { title: "Strangers at noon", description: "Fog on the water.", notes: "" },
    ]);
    expect(
      await within(space).findByRole("heading", { name: "Strangers at noon" }),
    ).toBeInTheDocument();
  });

  it("has its own scene selector in the header's middle: pills, a Sessions filter, a search box and a +", async () => {
    renderTable();

    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("group", { name: "Filter Scenes by status" }),
    ).toBeInTheDocument();
    expect(
      within(header).getByRole("button", { name: "Sessions: 0 selected" }),
    ).toBeInTheDocument();
    expect(within(header).getByRole("combobox", { name: "Scene" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "New scene" })).toBeInTheDocument();
    // The run page's selector is not here.
    expect(within(header).queryByRole("button", { name: /^Scene: / })).toBeNull();
    // It searches for the scenes in no session to start with.
    await waitFor(() => expect(sa_searchLiveScenes.mock.callCount()).toBeGreaterThan(0));
    expect(sa_searchLiveScenes.mock.calls.at(-1)?.arguments[1]).toMatchObject({ sessions: [] });
  });

  it("opens a scene made with the + on its own page, under the story's address", async () => {
    const u = userEvent.setup();
    renderTable();

    await u.click(within(screen.getByRole("banner")).getByRole("button", { name: "New scene" }));
    const dialog = await screen.findByRole("dialog", { name: "New scene" });
    await u.type(within(dialog).getByRole("textbox", { name: /^Title/ }), "The docks at night");
    await u.click(within(dialog).getByRole("button", { name: "Create scene" }));

    await waitFor(() =>
      expect(push.mock.calls.at(-1)?.arguments).toEqual(["/stories/-4/scenes/-17"]),
    );
  });

  it("shows a cover icon at the end of the title line only while the scene has a cover, which asks before taking the cover off", async () => {
    const u = userEvent.setup();
    renderTable();
    expect(screen.queryByRole("button", { name: "Remove cover image" })).not.toBeInTheDocument();
    cleanup();

    renderTable(scene, -30, "https://x.test/docks.png");
    const space = screen.getByRole("region", { name: "Play space" });
    expect(within(space).getByTestId("play-space-cover")).toBeInTheDocument();
    const icon = within(space).getByRole("button", { name: "Remove cover image" });
    // On the title's line, after SCENE BUILDER.
    const builder = within(space).getByText("SCENE BUILDER");
    expect(builder.parentElement).toContainElement(icon);
    expect(builder.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await u.click(icon);
    const dialog = await screen.findByRole("dialog", { name: "Remove the cover image?" });
    expect(dialog).toHaveTextContent("The picture itself stays among them.");
    await u.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sa_clearLiveSceneCover.mock.callCount()).toBe(0);

    // The library's Attachments tab has read the scene's pictures once.
    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBeGreaterThan(0));
    const readsBefore = sa_listAttachments.mock.callCount();

    await u.click(icon);
    const again = await screen.findByRole("dialog", { name: "Remove the cover image?" });
    await u.click(within(again).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sa_clearLiveSceneCover.mock.callCount()).toBe(1));
    // The library reads them again, so its Cover buttons follow.
    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBeGreaterThan(readsBefore));
    expect(sa_clearLiveSceneCover.mock.calls[0].arguments).toEqual([-4, -15]);
    // The cover and its icon go together, with no reload.
    await waitFor(() =>
      expect(within(space).queryByTestId("play-space-cover")).not.toBeInTheDocument(),
    );
    expect(within(space).queryByRole("button", { name: "Remove cover image" })).toBeNull();
    expect(await screen.findByText("The cover image has been removed.")).toBeInTheDocument();
  });

  it("offers Copy elements from another scene beside the scene's title, but not on a complete scene", async () => {
    const name = "Copy elements from another scene";
    const first = renderTable();
    await settle();
    const space = screen.getByRole("region", { name: "Play space" });
    expect(within(space).getByRole("button", { name })).toBeInTheDocument();
    first.unmount();

    renderTable({ ...scene, status: "COMPLETE" });
    await settle();
    expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("switches the scene between pills and cards at the end of the title line, which is how it then opens", async () => {
    const u = userEvent.setup();
    sa_setSceneElementView.mock.resetCalls();
    renderTable();
    await settle();
    const space = screen.getByRole("region", { name: "Play space" });

    expect(within(space).getByRole("radio", { name: "Pills" })).toBeChecked();
    await u.click(within(space).getByRole("radio", { name: "Cards" }));
    expect(await within(space).findByRole("article", { name: dafydd.label })).toHaveAttribute(
      "data-card-size",
      "MEDIUM",
    );
    expect(sa_setSceneElementView.mock.calls[0].arguments).toEqual([
      -4,
      scene.idStoryScene,
      { view: "CARD", size: "MEDIUM" },
    ]);

    await u.click(within(space).getByRole("radio", { name: "Small" }));
    expect(sa_setSceneElementView.mock.calls[1].arguments[2]).toEqual({
      view: "CARD",
      size: "SMALL",
    });
  });

  it("auditions an Audio element on this page alone, offering nothing for the players", async () => {
    const fakes = installFakeAudio();
    try {
      const u = userEvent.setup();
      const url = "https://blob.test/rain.mp3";
      const rain: SceneItem = {
        key: "AUDIO:8:11",
        idSceneElement: 11,
        kind: "AUDIO",
        label: "Rain",
        detail: null,
        imageUrl: null,
        sceneTags: ["scene"],
        sceneStatus: "READY",
        // Playing at the table: this page still starts it at rest.
        audio: {
          url,
          mode: "BACKGROUND",
          startedAt: new Date().toISOString(),
          position: 0,
          loop: false,
          volume: 100,
          forPlayers: true,
        },
      };
      renderTable(scene, -30, null, [rain]);
      const space = screen.getByRole("region", { name: "Play space" });
      await u.click(within(space).getByRole("button", { name: "Play" }));
      act(() => fakes.loadMetadata(60));
      expect(fakes.element(url).paused).toBe(false);
      expect(sa_setSceneElementAudio.mock.callCount()).toBe(0);
      await u.click(within(space).getByRole("button", { name: "Volume" }));
      const panel = await screen.findByRole("dialog", { name: "Volume" });
      expect(within(panel).queryByRole("switch", { name: "Play for players" })).toBeNull();
    } finally {
      fakes.restore();
    }
  });

  it("has no cover icon on a complete scene, whose pictures are locked", async () => {
    renderTable({ ...scene, status: "COMPLETE" }, -30, "https://x.test/docks.png");
    await settle();
    expect(screen.queryByRole("button", { name: "Remove cover image" })).not.toBeInTheDocument();
  });
});
