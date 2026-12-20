import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { UserProvider } from "@/components/auth/user-provider";
import type { CurrentUser } from "@/lib/current-user";
import type { StoryResource } from "@/lib/attachments";
import type { WaitingRoomState } from "@/lib/play";
import type { StorySession } from "@/lib/stories";
import { currentUser, mockHeader, mockNavigation, mockRouter } from "@/test/mocks";

const user = currentUser();

const initial: WaitingRoomState = {
  waitingSince: new Date(Date.now() - 65_000),
  waitingCount: 3,
  hasOpenSession: false,
  isUnplayable: false,
};

const sessions: StorySession[] = [
  {
    idStorySession: 11,
    number: 2,
    title: "The Drowned Gate",
    status: "DONE",
    startedAt: new Date("2026-09-01T19:00:00Z"),
    length: 180,
    playerCount: 2,
  },
];

const resources: StoryResource[] = [
  {
    idAttachment: 1,
    name: "Rules.pdf",
    url: "https://x.test/rules.pdf",
    previewUrl: null,
    isPdf: true,
    isAudio: false,
    sharedWithPlayers: true,
  },
];

const sa_waitForSession = mock.fn<(idStory: number) => Promise<WaitingRoomState | null>>(
  async () => initial,
);
const sa_leaveWaitingRoom = mock.fn(async () => {});
const sa_leaveAsGuest = mock.fn(async (_idStory: number) => {});
const replace = mock.fn<(href: string) => void>();
const push = mock.fn<(href: string) => void>();

let WaitingRoom: typeof import("./waiting-room").WaitingRoom;
type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];

describe("WaitingRoom", () => {
  before(async () => {
    mockNavigation({
      router: { ...mockRouter(), push, replace },
      pathname: "/stories/7/play/waiting",
    });
    mockHeader();
    mock.module("@/components/stories/actions", {
      namedExports: {
        sa_listStorySessions: mock.fn(async () => []),
        sa_getStorySession: mock.fn(),
      },
    });
    // The session rows' info popovers import the status actions, which would
    // otherwise load the real auth and database modules.
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions: mock.fn(async () => []), sa_setRowStatus: mock.fn() },
    });
    // The Resources section reads its list again as it unfolds.
    mock.module("@/components/uploads/actions", {
      namedExports: { sa_listStoryResources: mock.fn(async () => []) },
    });
    mock.module("@/components/play/actions", {
      namedExports: { sa_waitForSession, sa_leaveWaitingRoom, sa_leaveAsGuest },
    });

    ({ WaitingRoom } = await import("./waiting-room"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(() => {
    sa_waitForSession.mock.resetCalls();
    sa_waitForSession.mock.mockImplementation(async () => initial);
    sa_leaveWaitingRoom.mock.resetCalls();
    sa_leaveAsGuest.mock.resetCalls();
    replace.mock.resetCalls();
    push.mock.resetCalls();
  });

  function render(as: CurrentUser = user) {
    return renderWithProviders(
      <UserProvider user={as}>
        <UserPreferencesProvider preferences={{}}>
          <WaitingRoom
            story={{ idStory: 7, title: "Kildealg" }}
            initial={initial}
            sessions={sessions}
            resources={resources}
            background="/images/f_waiting.webp"
          />
        </UserPreferencesProvider>
      </UserProvider>,
    );
  }

  it("shows the story, who is waiting and for how long", async () => {
    render();

    expect(screen.getByRole("heading", { name: "Kildealg", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("3 people waiting")).toBeInTheDocument();
    expect(await screen.findByText(/^Waiting 1:0\d$/)).toBeInTheDocument();
  });

  it("paints the picture the page picked behind the room", () => {
    const { container } = render();
    const painted = [...container.querySelectorAll<HTMLElement>("[aria-hidden]")].find((el) =>
      el.style.backgroundImage.includes("_waiting.webp"),
    );
    expect(painted?.style.backgroundImage).toBe('url("/images/f_waiting.webp")');
  });

  it("lists the sessions so far to look through", () => {
    render();

    const section = screen.getByRole("region", { name: "Sessions so far" });
    expect(section).toHaveTextContent("2. The Drowned Gate");
  });

  it("folds the sessions so far away with the chevron beside their heading, and back", async () => {
    const actor = userEvent.setup();
    render();

    const section = screen.getByRole("region", { name: "Sessions so far" });
    const toggle = within(section).getByRole("button", { name: "Show sessions so far" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(section).getByText(/The Drowned Gate/)).toBeVisible();

    await actor.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(section).getByText(/The Drowned Gate/)).not.toBeVisible();

    await actor.click(toggle);
    expect(within(section).getByText(/The Drowned Gate/)).toBeVisible();
  });

  it("lists the story's shared resources below the sessions, opened without leaving the room", async () => {
    const actor = userEvent.setup();
    render();

    const sessionsSection = screen.getByRole("region", { name: "Sessions so far" });
    const section = screen.getByRole("region", { name: "Resources" });
    expect(
      sessionsSection.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // A new tab, so the leave guard does not ask.
    const link = within(section).getByRole("link", { name: "Rules.pdf" });
    link.addEventListener("click", (event) => event.preventDefault());
    await actor.click(link);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(sa_leaveWaitingRoom.mock.callCount()).toBe(0);
  });

  it("keeps its place with a heartbeat and leaves on unmount", async () => {
    const { unmount } = render();
    await waitFor(() => expect(sa_waitForSession.mock.callCount()).toBeGreaterThan(0));
    expect(sa_waitForSession.mock.calls[0].arguments).toEqual([7]);

    unmount();
    expect(sa_leaveWaitingRoom.mock.calls[0].arguments).toEqual([7]);
  });

  it("goes to the table once a session opens", async () => {
    sa_waitForSession.mock.mockImplementation(async () => ({ ...initial, hasOpenSession: true }));
    render();

    await waitFor(() => expect(replace.mock.callCount()).toBe(1));
    expect(replace.mock.calls[0].arguments).toEqual(["/stories/7/play"]);
  });

  it("follows the count as the heartbeat brings it back", async () => {
    sa_waitForSession.mock.mockImplementation(async () => ({ ...initial, waitingCount: 1 }));
    render();

    expect(await screen.findByText("1 person waiting")).toBeInTheDocument();
  });

  it("gives up without asking: deletes the waiting row, then goes home", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("button", { name: "Give up" }));

    await waitFor(() => expect(push.mock.callCount()).toBe(1));
    expect(push.mock.calls[0].arguments).toEqual(["/home"]);
    expect(sa_leaveWaitingRoom.mock.calls[0].arguments).toEqual([7]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("deletes a guest who gives up, rather than only their waiting row", async () => {
    const actor = userEvent.setup();
    render({ ...user, email: "guest@example.test", isAnonymous: true });

    await actor.click(screen.getByRole("button", { name: "Give up" }));

    await waitFor(() => expect(sa_leaveAsGuest.mock.callCount()).toBe(1));
    expect(sa_leaveAsGuest.mock.calls[0].arguments).toEqual([7]);
    expect(sa_leaveWaitingRoom.mock.callCount()).toBe(0);
    expect(push.mock.callCount()).toBe(0);
  });

  it("asks before a link leaves the room, and stays on Keep waiting", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("link", { name: "Storyteller" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Stop waiting?" });
    expect(within(dialog).getByText(/waiting room for Kildealg/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Keep waiting" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(push.mock.callCount()).toBe(0);
    expect(sa_leaveWaitingRoom.mock.callCount()).toBe(0);
  });

  it("deletes the waiting row before following the link on Leave", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("link", { name: "Storyteller" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Leave" }));

    await waitFor(() => expect(push.mock.callCount()).toBe(1));
    expect(push.mock.calls[0].arguments).toEqual(["/home"]);
    expect(sa_leaveWaitingRoom.mock.calls[0].arguments).toEqual([7]);
  });

  it("asks the browser to prompt before the tab is closed or reloaded", () => {
    render();
    const event = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the row for the table to attach when a session opens", async () => {
    sa_waitForSession.mock.mockImplementation(async () => ({ ...initial, hasOpenSession: true }));
    const { unmount } = render();
    await waitFor(() => expect(replace.mock.callCount()).toBe(1));

    unmount();
    expect(sa_leaveWaitingRoom.mock.callCount()).toBe(0);
    // Nor does the guard hold up the way to the table.
    const event = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
