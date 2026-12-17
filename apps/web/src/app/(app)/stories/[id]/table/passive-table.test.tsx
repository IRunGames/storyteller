import { EventEmitter } from "node:events";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { PublicChat } from "@/lib/realtime/chat-events";
import { renderWithProviders } from "@/test/render";
import { settle } from "@/test/act";
import { UserProvider } from "@/components/auth/user-provider";
import type { CurrentUser } from "@/lib/current-user";
import type { PlayScene } from "@/lib/play-scene";
import { currentUser, mockNavigation } from "@/test/mocks";
import type { PublicAudio } from "@/lib/audio";
import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";

const member = currentUser({ name: "Harry", email: "harry@example.test" });
const guest: CurrentUser = {
  ...member,
  id: "01a0b60c-8938-7a0d-ab2b-34e12ce28400",
  name: "Sleepy Otter",
  email: "temp@anonymous.placeholder.invalid",
  isAnonymous: true,
};

// A stand-in for mqtt.js's client, as in play-table.test.tsx.
class FakeClient extends EventEmitter {
  subscribe = mock.fn((_topic: string, _opts: unknown, cb?: (err: Error | null) => void) =>
    cb?.(null),
  );
  end = mock.fn();
}
let client: FakeClient;
const connect = mock.fn((_url: string, _options: unknown) => (client = new FakeClient()));

const channel = {
  url: "wss://broker.example.test:8084/mqtt",
  username: "player",
  password: "pw",
  topic: "story/7/state",
  chatTopic: "story/7/chat",
};
const sa_listChats = mock.fn(async (_idStory: number, _before?: number) => ({
  chats: [] as PublicChat[],
  hasPrevious: false,
  atTable: 3,
}));

function link(idElement: number, name: string, imageUrl: string | null, title: string | null) {
  return {
    element: {
      idElement,
      idStory: 7,
      kind: "PERSON",
      status: "READY",
      initialName: null,
      name,
      title,
      description: `${name}'s description.`,
      notes: null,
      imageUrl,
      url: null,
      urlText: null,
      tags: [],
      pendingAt: null,
      readyAt: null,
      inactiveAt: null,
      createdAt: "2026-10-13T10:00:00.000Z",
      updatedAt: "2026-10-13T10:00:00.000Z",
    },
    sceneElement: {
      idSceneElement: idElement + 10,
      idStoryScene: 3,
      idElement,
      status: "READY",
      tags: ["scene"],
      elementShowing: "name",
      label: null,
      showInfo: true,
      url: null,
      urlText: null,
      readyAt: null,
      invisibleAt: null,
      tappedAt: null,
      disabledAt: null,
      createdAt: "2026-10-13T10:00:00.000Z",
      updatedAt: "2026-10-13T10:00:00.000Z",
    },
  };
}

const scene: PlayScene = {
  idStorySession: 2,
  scene: {
    idStoryScene: 3,
    title: "The docks",
    status: "ACTIVE",
    text: { description: "Fog on the water.", notes: null },
  },
  tags: ["scene"],
  coverUrl: null,
  items: [
    link(5, "Zed", "https://example.test/zed.webp", "Harbourmaster"),
    link(6, "Abbot", null, null),
  ],
  hiddenAudio: [],
};

const sa_setPlayElementNotes = mock.fn(
  async (_idStory: number, _idElement: number, input: unknown) => ({
    ok: true as const,
    notes: input as string,
  }),
);

const sa_leaveAsGuest = mock.fn(async (_idStory: number) => {});

const sa_setUserPreference = mock.fn(async (_input: { key: string; value: unknown }) => ({
  ok: true as const,
}));

let router: ReturnType<typeof mockNavigation>;
let PassiveTable: typeof import("./passive-table").PassiveTable;
type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];

// The recap panel's own tests are intro-recap.test.tsx; here it is a marker
// that shows the props it was given, so a table's test can say where it is
// drawn and with what.
function RecapMarker(props: {
  idStory: number;
  idStoryScene: number;
  version?: number;
  canFinish?: boolean;
  readOnly?: boolean;
}) {
  return (
    <div
      data-testid="intro-recap"
      data-id-story={props.idStory}
      data-id-story-scene={props.idStoryScene}
      data-version={props.version}
      data-can-finish={props.canFinish === undefined ? undefined : String(props.canFinish)}
      data-read-only={props.readOnly === undefined ? undefined : String(props.readOnly)}
    />
  );
}
const recapMock = { namedExports: { IntroRecap: RecapMarker } };

function renderTable(
  who: CurrentUser = member,
  isOwner = false,
  preferences: Record<string, boolean> = {},
  initialScene: PlayScene = scene,
) {
  return renderWithProviders(
    <UserProvider user={who}>
      <UserPreferencesProvider preferences={preferences}>
        <PassiveTable
          idStory={7}
          title="Psychoneira"
          session="3. Kildealg"
          initialScene={initialScene}
          storyCoverUrl={null}
          isOwner={isOwner}
        />
      </UserPreferencesProvider>
    </UserProvider>,
  );
}

describe("PassiveTable", () => {
  before(async () => {
    router = mockNavigation({ pathname: "/stories/7/table" });
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference },
    });
    mock.module("@/components/elements/actions", {
      namedExports: { sa_listElementHistory: mock.fn(async () => ({ rows: [], hasMore: false })) },
    });
    mock.module("@/components/play/actions", {
      namedExports: {
        sa_setPlayElementNotes,
        sa_untapPlaySceneElement: mock.fn(),
        sa_getStoryChannel: mock.fn(async () => channel),
        sa_getPlayScene: mock.fn(async () => null),
        sa_listChats,
        sa_postChat: mock.fn(),
        sa_editChat: mock.fn(),
        sa_deleteChat: mock.fn(),
        sa_leaveAsGuest,
      },
    });
    mock.module("@/components/storyboard/intro-recap", recapMock);
    mock.module("mqtt", { defaultExport: { connect } });

    ({ PassiveTable } = await import("./passive-table"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(() => {
    connect.mock.resetCalls();
    sa_listChats.mock.resetCalls();
  });

  it("shows the scene's title, then the story and session, over the table", async () => {
    renderTable();
    await settle();

    expect(screen.getByRole("heading", { level: 1, name: "The docks" })).toBeInTheDocument();
    expect(screen.getByText("Psychoneira — 3. Kildealg")).toBeInTheDocument();
    expect(screen.getByText("Storyteller")).toBeInTheDocument();
  });

  it("draws the recap above the stacks, read only, for an intro scene and for no other", async () => {
    const { unmount } = renderTable(
      member,
      false,
      {},
      {
        ...scene,
        scene: { ...scene.scene!, kind: "INTRO" },
      },
    );
    await settle();
    const recap = screen.getByTestId("intro-recap");
    expect(recap).toHaveAttribute("data-id-story", "7");
    expect(recap).toHaveAttribute("data-id-story-scene", "3");
    expect(recap).toHaveAttribute("data-read-only", "true");
    expect(recap).not.toHaveAttribute("data-can-finish");
    const firstStack = screen.getByRole("region", { name: "scene" });
    expect(
      recap.compareDocumentPosition(firstStack) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();

    renderTable();
    await settle();
    expect(screen.queryByTestId("intro-recap")).not.toBeInTheDocument();
  });

  it("shows a guest the elements large, with a picture icon in place of a picture, and nothing to press", async () => {
    renderTable(guest);
    await settle();

    const stack = screen.getByRole("region", { name: "scene" });
    expect(stack).not.toHaveAttribute("data-wide");
    expect(within(stack).getByText("Zed")).toBeInTheDocument();
    expect(within(stack).getByText("Harbourmaster")).toBeInTheDocument();
    expect(within(stack).getAllByRole("img", { name: "Has a picture" })).toHaveLength(1);
    expect(stack.querySelector("img")).toBeNull();
    expect(within(stack).queryAllByRole("button")).toEqual([]);
    expect(within(stack).queryAllByRole("link")).toEqual([]);
  });

  it("tells a guest that someone logged in can view the picture", async () => {
    const u = userEvent.setup();
    renderTable(guest);

    await u.hover(screen.getByRole("img", { name: "Has a picture" }));

    expect(
      await screen.findByText("Logged-in users can view images themselves"),
    ).toBeInTheDocument();
  });

  it("lets someone with an account open an element's picture from its icon", async () => {
    const u = userEvent.setup();
    renderTable(member);

    const stack = screen.getByRole("region", { name: "scene" });
    // Only the element with a picture has the picture button.
    expect(within(stack).getAllByRole("button", { name: /^Show the picture/ })).toHaveLength(1);
    await u.click(within(stack).getByRole("button", { name: "Show the picture of Zed" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector('img[src="https://example.test/zed.webp"]')).not.toBeNull();
  });

  it("lets someone with an account open an element's info and save notes on it", async () => {
    const u = userEvent.setup();
    renderTable(member);

    const stack = screen.getByRole("region", { name: "scene" });
    expect(within(stack).getAllByRole("button", { name: /^About / })).toHaveLength(2);
    await u.click(within(stack).getByRole("button", { name: "About Zed" }));

    const dialog = await screen.findByRole("dialog", { name: "Zed" });
    expect(within(dialog).getByText("Zed's description.")).toBeInTheDocument();
    await u.type(within(dialog).getByRole("textbox"), "Owes us a boat.");
    await u.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => expect(sa_setPlayElementNotes.mock.callCount()).toBe(1));
    expect(sa_setPlayElementNotes.mock.calls[0].arguments).toEqual([7, 5, "Owes us a boat."]);
  });

  it("draws a stack the storyteller has widened across the whole table, for a guest too", async () => {
    renderWithProviders(
      <UserProvider user={guest}>
        <UserPreferencesProvider preferences={{}}>
          <PassiveTable
            idStory={7}
            title="Psychoneira"
            session="3. Kildealg"
            initialScene={{ ...scene, wideTags: ["scene"] }}
            storyCoverUrl={null}
            isOwner={false}
          />
        </UserPreferencesProvider>
      </UserProvider>,
    );
    await settle();

    // The width is the storyteller's to set: nothing here changes it.
    const stack = screen.getByRole("region", { name: "scene" });
    expect(stack).toHaveAttribute("data-wide", "true");
    expect(within(stack).queryAllByRole("button")).toEqual([]);
  });

  it("gives no info button for an element whose info the storyteller keeps back", async () => {
    renderWithProviders(
      <UserProvider user={member}>
        <UserPreferencesProvider preferences={{}}>
          <PassiveTable
            idStory={7}
            title="Psychoneira"
            session="3. Kildealg"
            initialScene={{
              ...scene,
              items: scene.items.map((item) => ({
                ...item,
                sceneElement: { ...item.sceneElement, showInfo: false },
              })),
            }}
            storyCoverUrl={null}
            isOwner={false}
          />
        </UserPreferencesProvider>
      </UserProvider>,
    );
    await settle();

    const stack = screen.getByRole("region", { name: "scene" });
    expect(within(stack).queryAllByRole("button", { name: /^About / })).toEqual([]);
  });

  it("lets someone with an account put everything away behind the eye, and bring it back", async () => {
    const u = userEvent.setup();
    renderTable(member);
    const eye = screen.getByRole("button", { name: "Show background" });
    expect(eye).toHaveAttribute("aria-pressed", "false");

    await u.click(eye);
    expect(eye).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByRole("region", { name: "scene" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Table Chat" })).toBeNull();

    await u.click(eye);
    expect(screen.getByRole("heading", { level: 1, name: "The docks" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "scene" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Table Chat" })).toBeInTheDocument();
  });

  it("gives a guest no eye", async () => {
    renderTable(guest);
    await settle();
    expect(screen.queryByRole("button", { name: "Show background" })).toBeNull();
  });

  it("gives a player the view switch on Big text, which saves another view and goes to their table", async () => {
    const u = userEvent.setup();
    sa_setUserPreference.mock.resetCalls();
    router.push.mock.resetCalls();
    renderTable(member, false, {
      "play.elementView": { "7": { view: "TEXT", size: "MEDIUM" } },
    } as never);
    await settle();

    expect(screen.getByRole("radio", { name: "Big text" })).toBeChecked();
    // The switch is the way back: a link to the players' table would only
    // be sent here again while the player's view is Big text.
    expect(screen.queryByRole("link", { name: "Back to the play table" })).toBeNull();

    await u.click(screen.getByRole("radio", { name: "Cards" }));
    expect(sa_setUserPreference.mock.calls.at(-1)?.arguments[0]).toEqual({
      key: "play.elementView",
      value: { "7": { view: "CARD", size: "MEDIUM" } },
    });
    expect(router.push.mock.calls.at(-1)?.arguments).toEqual(["/stories/7/play"]);
  });

  it("forgets the player's view when they go back by the one the storyteller suggests", async () => {
    const u = userEvent.setup();
    sa_setUserPreference.mock.resetCalls();
    renderTable(member, false, {
      "play.elementView": { "7": { view: "TEXT", size: "MEDIUM" } },
    } as never);
    await settle();

    await u.click(screen.getByRole("radio", { name: "Pills" }));
    expect(sa_setUserPreference.mock.calls.at(-1)?.arguments[0]).toEqual({
      key: "play.elementView",
      value: {},
    });
  });

  it("gives a guest and the storyteller no view switch", async () => {
    const first = renderTable(guest);
    await settle();
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
    first.unmount();

    renderTable(member, true);
    await settle();
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
  });

  it("takes the storyteller back to their own table", async () => {
    renderTable(member, true);
    await settle();

    expect(screen.getByRole("link", { name: "Back to the run table" })).toHaveAttribute(
      "href",
      "/stories/7/run",
    );
  });

  it("offers a guest an account, coming back here after", async () => {
    renderTable(guest);
    await settle();

    expect(screen.getByRole("link", { name: "Log in / Sign up" })).toHaveAttribute(
      "href",
      "/signup?redirectTo=%2Fstories%2F7%2Ftable",
    );
  });

  it("lets a guest leave, deleting them once they say so", async () => {
    sa_leaveAsGuest.mock.resetCalls();
    const u = userEvent.setup();
    renderTable(guest);

    await u.click(screen.getByRole("button", { name: "Leave" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Leave the table?" });
    expect(within(dialog).getByText(/You joined Psychoneira as a guest/)).toBeInTheDocument();
    expect(sa_leaveAsGuest.mock.callCount()).toBe(0);
    await u.click(within(dialog).getByRole("button", { name: "Leave" }));

    await waitFor(() => expect(sa_leaveAsGuest.mock.callCount()).toBe(1));
    expect(sa_leaveAsGuest.mock.calls[0].arguments).toEqual([7]);
  });

  it("tells the server when a guest's page goes, and nothing for anyone else", async () => {
    const sendBeacon = mock.fn((_url: string, _body: Blob) => true);
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });

    const { unmount } = renderTable(member);
    await settle();
    window.dispatchEvent(new window.Event("pagehide"));
    expect(sendBeacon.mock.callCount()).toBe(0);
    unmount();

    renderTable(guest);
    await settle();
    window.dispatchEvent(new window.Event("pagehide"));
    expect(sendBeacon.mock.callCount()).toBe(1);
    const [url, body] = sendBeacon.mock.calls[0].arguments;
    expect(url).toBe("/api/table/leave");
    expect(JSON.parse(await body.text())).toEqual({ idStory: 7 });
  });

  it("gives someone with an account no Leave", async () => {
    renderTable(member);
    await settle();
    expect(screen.queryByRole("button", { name: "Leave" })).toBeNull();
  });

  it("gives someone with an account the overlay chat's box, with no layout to pick", async () => {
    renderTable(member);

    const chat = screen.getByRole("region", { name: "Table Chat" });
    expect(within(chat).getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Chat layout" })).toBeNull();
    await waitFor(() => expect(sa_listChats.mock.callCount()).toBeGreaterThan(0));
  });

  it("lets someone with an account hide the chat box, and keeps the choice", async () => {
    const u = userEvent.setup();
    renderTable(member);

    const toggle = screen.getByRole("button", { name: "Chat box" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await u.click(toggle);

    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(sa_setUserPreference.mock.calls.at(-1)?.arguments).toEqual([
      { key: "table.showChatBox", value: false },
    ]);

    await u.click(toggle);
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("starts with the chat box hidden when that was the choice", async () => {
    renderTable(member, false, { "table.showChatBox": false });
    await settle();

    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(screen.getByRole("button", { name: "Chat box" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("lets a guest read the table's lines but not write one", async () => {
    renderTable(guest);
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Chat box" })).toBeNull();

    // Once the chat's first page is in, a new line floats up over the table.
    await waitFor(() => expect(sa_listChats.mock.callCount()).toBeGreaterThan(0));
    await waitFor(() => expect(connect.mock.callCount()).toBeGreaterThan(0));
    const said = {
      v: 1,
      at: "2026-10-26T20:05:00.000Z",
      idStory: 7,
      type: "chat.posted",
      chat: {
        idChat: 41,
        idStoryScene: 3,
        idUser: member.id,
        from: "Harry",
        text: "The box is ticking.",
        isSystem: false,
        isEdited: false,
        createdAt: "2026-10-26T20:05:00.000Z",
        color: null,
        picture: null,
        roll: null,
      },
    };
    await act(async () => {
      client.emit("message", "story/7/chat", new TextEncoder().encode(JSON.stringify(said)));
    });
    expect(await screen.findByText("The box is ticking.")).toBeInTheDocument();
  });

  describe("sound", () => {
    let audio: InstalledFakeAudio;

    beforeEach(() => {
      audio = installFakeAudio();
    });

    afterEach(() => {
      audio.restore();
      window.localStorage.clear();
      window.sessionStorage.clear();
    });

    const RAIN_URL = "https://blob.test/rain.mp3";
    const rain: PublicAudio = {
      url: RAIN_URL,
      mode: "BACKGROUND",
      startedAt: new Date().toISOString(),
      position: 0,
      loop: true,
      volume: 80,
    };
    const [zed] = scene.items;
    const rainLink = {
      element: { ...zed.element, idElement: 121, kind: "AUDIO", name: "Rain", imageUrl: null },
      sceneElement: { ...zed.sceneElement, idSceneElement: 21, idElement: 121, audio: rain },
    };
    const withRain: PlayScene = { ...scene, items: [...scene.items, rainLink] };

    function renderWith(who: CurrentUser, initialScene: PlayScene) {
      return renderWithProviders(
        <UserProvider user={who}>
          <UserPreferencesProvider preferences={{}}>
            <PassiveTable
              idStory={7}
              title="Psychoneira"
              session="3. Kildealg"
              initialScene={initialScene}
              storyCoverUrl={null}
              isOwner={false}
            />
          </UserPreferencesProvider>
        </UserProvider>,
      );
    }

    it("gives a guest the speaker, whose first press is the unlocking click and then mutes the device", async () => {
      const u = userEvent.setup();
      renderWith(guest, withRain);
      await settle();

      await u.click(screen.getByRole("button", { name: "Turn sound on" }));
      expect(audio.context?.resumeCount).toBe(1);
      act(() => audio.loadMetadata(120));
      expect(audio.element(RAIN_URL).paused).toBe(false);

      const speaker = screen.getByRole("button", { name: "Mute this device" });
      expect(speaker).toHaveAttribute("aria-pressed", "false");
      await u.click(speaker);
      expect(speaker).toHaveAttribute("aria-pressed", "true");
      expect(audio.gain(RAIN_URL)).toBe(0);
      expect(screen.queryByRole("button", { name: "Mute hidden sound" })).toBeNull();
    });

    // The speaker is this device's only audio control, so it stays in reach
    // when the eye has put the rest away to show the cover.
    it("keeps the speaker beside the eye when the eye puts everything away", async () => {
      const u = userEvent.setup();
      renderWith(member, withRain);
      await settle();

      await u.click(screen.getByRole("button", { name: "Show background" }));
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
      await u.click(screen.getByRole("button", { name: "Turn sound on" }));
      expect(audio.context?.resumeCount).toBe(1);
      expect(screen.getByRole("button", { name: "Mute this device" })).toBeInTheDocument();
    });

    it("has no speaker while the scene has no sound", async () => {
      renderWith(member, scene);
      await settle();
      expect(screen.queryByRole("button", { name: /sound|device/i })).toBeNull();
    });

    it("draws an audio element's progress as a bar and nothing to press", async () => {
      renderWith(guest, withRain);
      await settle();

      const stack = screen.getByRole("region", { name: "scene" });
      expect(within(stack).getByText("Rain")).toBeInTheDocument();
      expect(within(stack).getByRole("progressbar")).toBeInTheDocument();
      expect(within(stack).queryAllByRole("button")).toEqual([]);
      // Another kind of element has no bar.
      expect(within(stack).getAllByRole("progressbar")).toHaveLength(1);
    });
  });
});
