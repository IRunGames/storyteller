import type React from "react";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { settle } from "@/test/act";
import type { IntroRecap as IntroRecapData } from "@/lib/storyboard";
import type { SetStatusResult } from "@/components/status/actions";

type Session = NonNullable<IntroRecapData["session"]>;

const statusOptions = [
  { key: "PENDING", label: "Pending", description: null, from: null },
  { key: "ACTIVE", label: "Active", description: null, from: null },
  { key: "COMPLETE", label: "Complete", description: null, from: null },
];

function recapOf(overrides: Partial<Session> = {}, isStoryteller = true): IntroRecapData {
  return {
    isStoryteller,
    sceneStatusOptions: statusOptions,
    session: {
      idStorySession: 40,
      number: 3,
      title: "Kildealg",
      status: "DONE",
      startedAt: new Date("2026-10-05T12:00:00Z"),
      summary: "The company reached the abbey.",
      notes: "Zed owes us a favour.",
      lingeringQuestions: null,
      link: null,
      scenes: [
        {
          idStoryScene: 2,
          title: "The abbey",
          description: null,
          notes: null,
          status: "COMPLETE",
          imageUrl: null,
          sceneNumber: 1,
          length: 45,
        },
        {
          idStoryScene: 3,
          title: "The ford",
          description: null,
          notes: null,
          status: "ACTIVE",
          imageUrl: null,
          sceneNumber: 2,
          length: 30,
        },
      ],
      ...overrides,
    },
  };
}

const sa_getIntroRecap = mock.fn(
  async (
    _idStory: number,
    _idStoryScene: number,
    _options?: { asPlayers?: boolean },
  ): Promise<IntroRecapData | null> => recapOf(),
);
const sa_setRowStatus = mock.fn(
  async (_table: string, _id: number, _status: string): Promise<SetStatusResult> => ({
    ok: true,
    status: "DONE",
  }),
);
// The recap brings the scene workflow's options itself (sceneStatusOptions):
// sa_listStatusOptions is an account's action, which would refuse a guest at
// the display table, so the panel must never ask it.
const sa_listStatusOptions = mock.fn(async (_table: string) => {
  throw new Error("The recap asked sa_listStatusOptions.");
});

let IntroRecap: typeof import("./intro-recap").IntroRecap;

function renderRecap(props: Partial<React.ComponentProps<typeof IntroRecap>> = {}) {
  return renderWithProviders(<IntroRecap idStory={7} idStoryScene={50} {...props} />);
}

describe("IntroRecap", () => {
  before(async () => {
    mock.module("@/components/storyboard/actions", {
      namedExports: { sa_getIntroRecap, sa_getStoryboardScene: mock.fn(async () => null) },
    });
    mock.module("@/components/status/actions", {
      namedExports: { sa_setRowStatus, sa_listStatusOptions },
    });
    // The card's pencil reaches for these; none is called by what is tested.
    mock.module("@/components/live/actions", { namedExports: { sa_setLiveSceneText: mock.fn() } });
    mock.module("@/components/play/actions", {
      namedExports: {
        sa_setPlaySceneText: mock.fn(),
        sa_setPlayElementNotes: mock.fn(),
        sa_untapPlaySceneElement: mock.fn(),
      },
    });
    mock.module("@/components/elements/actions", {
      namedExports: {
        sa_listElementHistory: mock.fn(async () => ({ rows: [], hasMore: false })),
      },
    });
    mock.module("@/components/run/actions", { namedExports: { sa_setSceneText: mock.fn() } });
    mock.module("@/components/uploads/attachment-list-field", {
      namedExports: { AttachmentListField: () => <p>Pictures</p> },
    });
    mock.module("@/components/uploads/story-attachment-picker", {
      namedExports: { StoryAttachmentPicker: () => <p>Picker</p> },
    });
    ({ IntroRecap } = await import("./intro-recap"));
  });

  beforeEach(() => {
    sa_getIntroRecap.mock.resetCalls();
    sa_getIntroRecap.mock.mockImplementation(async () => recapOf());
    sa_setRowStatus.mock.resetCalls();
    sa_setRowStatus.mock.mockImplementation(async () => ({ ok: true, status: "DONE" }));
  });

  afterEach(() => cleanup());

  it("draws nothing when there is no previous session", async () => {
    sa_getIntroRecap.mock.mockImplementation(async () => ({
      isStoryteller: true,
      session: null,
      sceneStatusOptions: [],
    }));
    renderRecap();
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(1));
    await settle();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("draws nothing when the read fails", async () => {
    sa_getIntroRecap.mock.mockImplementation(async () => {
      throw new Error("down");
    });
    renderRecap();
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(1));
    await settle();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("draws from the recap alone, without asking for the status options", async () => {
    renderRecap();
    await screen.findByRole("article", { name: "The ford" });
    expect(sa_getIntroRecap.mock.callCount()).toBe(1);
    expect(sa_listStatusOptions.mock.callCount()).toBe(0);
  });

  it("shows the session's details and its scene cards in order", async () => {
    renderRecap();
    const region = await screen.findByRole("region", { name: /recap/i });
    await within(region).findByRole("article", { name: "The ford" });
    const headings = within(region)
      .getAllByRole("heading")
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["3. Kildealg", "The abbey", "The ford"]);
    expect(within(region).getByText("The company reached the abbey.")).toBeInTheDocument();
    expect(within(region).getByText("Zed owes us a favour.")).toBeInTheDocument();
  });

  it("shows an intro's scene number 0 on its card", async () => {
    sa_getIntroRecap.mock.mockImplementation(async () =>
      recapOf({
        scenes: [
          {
            idStoryScene: 9,
            title: "Opening",
            description: null,
            notes: null,
            status: "COMPLETE",
            imageUrl: null,
            sceneNumber: 0,
            length: 10,
          },
        ],
      }),
    );
    renderRecap();
    const card = await screen.findByRole("article", { name: "Opening" });
    expect(within(card).getByText(/^Scene 0/)).toBeInTheDocument();
  });

  it("the details and the scenes each collapse on their own", async () => {
    const u = userEvent.setup();
    renderRecap();
    await screen.findByRole("article", { name: "The ford" });

    await u.click(screen.getByRole("button", { name: "Session details" }));
    await waitFor(() =>
      expect(screen.queryByText("The company reached the abbey.")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("article", { name: "The ford" })).toBeInTheDocument();

    await u.click(screen.getByRole("button", { name: "Scenes" }));
    await waitFor(() =>
      expect(screen.queryByRole("article", { name: "The ford" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("heading", { name: "3. Kildealg" })).toBeInTheDocument();
  });

  it("a filled link opens in a new window and an empty one is not drawn", async () => {
    sa_getIntroRecap.mock.mockImplementation(async () => recapOf({ link: "https://x.test/recap" }));
    const { unmount } = renderRecap();
    const link = await screen.findByRole("link");
    expect(link).toHaveAttribute("href", "https://x.test/recap");
    expect(link).toHaveAttribute("target", "_blank");
    unmount();

    sa_getIntroRecap.mock.mockImplementation(async () => recapOf({ link: null }));
    renderRecap();
    await screen.findByRole("article", { name: "The ford" });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("draws no link that is not a web address", async () => {
    for (const link of ["javascript:alert(1)", "x.test/recap", "ftp://x.test/recap"]) {
      sa_getIntroRecap.mock.mockImplementation(async () => recapOf({ link }));
      const { unmount } = renderRecap();
      await screen.findByRole("article", { name: "The ford" });
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("tells the storyteller the players see no recap until the session is done", async () => {
    const u = userEvent.setup();
    let calls = 0;
    sa_getIntroRecap.mock.mockImplementation(async () =>
      calls++ === 0 ? recapOf({ status: "SUSPENDED" }) : recapOf(),
    );
    renderRecap({ canFinish: true });
    const finish = await screen.findByRole("button", { name: /^Finish session/ });
    expect(screen.queryByRole("button", { name: /^Finish scene/ })).not.toBeInTheDocument();

    // A done session cannot be reopened, so the button asks first and
    // only the confirmation moves it.
    await u.click(finish);
    const ask = await screen.findByRole("dialog");
    expect(sa_setRowStatus.mock.callCount()).toBe(0);
    await u.click(within(ask).getByRole("button", { name: "End session" }));
    expect(sa_setRowStatus.mock.calls.map((call) => call.arguments)).toEqual([
      ["story_sessions", 40, "DONE"],
    ]);
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(2));
    // Read again: the session is done now, so its mark is gone.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Finish session/ })).not.toBeInTheDocument(),
    );
  });

  it("marks each unfinished scene once the session is done", async () => {
    const u = userEvent.setup();
    renderRecap({ canFinish: true });
    const finish = await screen.findByRole("button", { name: /^Finish scene/ });
    expect(screen.getAllByRole("button", { name: /^Finish scene/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Finish session/ })).not.toBeInTheDocument();

    // A complete scene is locked, so the button asks first.
    await u.click(finish);
    const ask = await screen.findByRole("dialog");
    expect(sa_setRowStatus.mock.callCount()).toBe(0);
    await u.click(within(ask).getByRole("button", { name: "Complete scene" }));
    expect(sa_setRowStatus.mock.calls.map((call) => call.arguments)).toEqual([
      ["story_scenes", 3, "COMPLETE"],
    ]);
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(2));
  });

  it("declining a finish moves nothing", async () => {
    const u = userEvent.setup();
    sa_getIntroRecap.mock.mockImplementation(async () => recapOf({ status: "SUSPENDED" }));
    renderRecap({ canFinish: true });

    await u.click(await screen.findByRole("button", { name: /^Finish session/ }));
    await u.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sa_setRowStatus.mock.callCount()).toBe(0);

    sa_getIntroRecap.mock.mockImplementation(async () => recapOf());
    cleanup();
    renderRecap({ canFinish: true });
    await u.click(await screen.findByRole("button", { name: /^Finish scene/ }));
    await u.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sa_setRowStatus.mock.callCount()).toBe(0);
    expect(sa_getIntroRecap.mock.callCount()).toBe(2);
  });

  it("a player sees no marks", async () => {
    sa_getIntroRecap.mock.mockImplementation(async () => recapOf({ status: "SUSPENDED" }, false));
    renderRecap({ canFinish: true });
    await screen.findByRole("article", { name: "The ford" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Finish/ })).not.toBeInTheDocument();
  });

  it("the display table has no marks and no pencil", async () => {
    renderRecap({ readOnly: true, canFinish: true });
    await screen.findByRole("article", { name: "The ford" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Finish/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Edit / })).not.toBeInTheDocument();
  });

  it("the display table asks for the recap as the players get it, and other tables do not", async () => {
    const { unmount } = renderRecap({ readOnly: true });
    await screen.findByRole("article", { name: "The ford" });
    expect(sa_getIntroRecap.mock.calls[0].arguments).toEqual([7, 50, { asPlayers: true }]);
    unmount();

    renderRecap({ canFinish: true });
    await screen.findByRole("article", { name: "The ford" });
    expect(sa_getIntroRecap.mock.calls[1].arguments).toStrictEqual([7, 50]);
  });

  it("gives the storyteller the pencil on the cards", async () => {
    renderRecap();
    await screen.findByRole("article", { name: "The ford" });
    expect(screen.getByRole("button", { name: "Edit The ford" })).toBeInTheDocument();
  });

  it("marks without buttons where the storyteller cannot finish from here", async () => {
    renderRecap();
    await screen.findByRole("article", { name: "The ford" });
    expect(screen.getByRole("note")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Finish/ })).not.toBeInTheDocument();
  });

  it("keeps the recap drawn when a read again for the same scene fails", async () => {
    const view = renderRecap({ version: 1 });
    await screen.findByRole("article", { name: "The ford" });
    sa_getIntroRecap.mock.mockImplementation(async () => {
      throw new Error("down");
    });
    view.rerender(<IntroRecap idStory={7} idStoryScene={50} version={2} />);
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(2));
    await settle();
    expect(screen.getByRole("region", { name: /recap/i })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "The ford" })).toBeInTheDocument();
  });

  it("reads the recap again when version changes", async () => {
    const view = renderRecap({ version: 1 });
    await screen.findByRole("article", { name: "The ford" });
    expect(sa_getIntroRecap.mock.callCount()).toBe(1);
    view.rerender(<IntroRecap idStory={7} idStoryScene={50} version={2} />);
    await waitFor(() => expect(sa_getIntroRecap.mock.callCount()).toBe(2));
  });
});
