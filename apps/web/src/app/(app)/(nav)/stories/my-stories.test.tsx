import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { currentUser } from "@/test/mocks";
import { UserProvider } from "@/components/auth/user-provider";
import type { UserPreferenceMap } from "@/lib/user-preference-schemas";
import { PAGE_SIZE, type StoryCardData } from "@/lib/stories";
import type { MyStoryListQuery } from "@/lib/story-list-schemas";
import type { StoryAllowance } from "@/lib/story-limits";

const story = (
  idStory: number,
  title: string,
  over: Partial<StoryCardData> = {},
): StoryCardData => ({
  idStory,
  title,
  summary: null,
  imageUrl: null,
  lastPlayed: new Date("2026-01-01T00:00:00Z"),
  systemName: null,
  systemVersion: null,
  variant: null,
  isFavorite: false,
  isOwner: true,
  isPlayer: false,
  isPublic: false,
  isActive: true,
  isLookingForPlayers: false,
  storytellerName: null,
  hasOpenSession: false,
  playerCount: 2,
  waitingCount: 0,
  presentCount: 0,
  sessionCount: 5,
  playMinutes: 60,
  ...over,
});

const vampire = story(-15, "Vampire");
const kildealg = story(-16, "Kildealg", { isFavorite: true });

// Answers by the query: a search for "kil" finds Kildealg alone; anything
// else both, Kildealg first when sorted by favorite.
const sa_listMyStoryPage = mock.fn(async (input: MyStoryListQuery) => {
  if (input.search === "kil") return [kildealg];
  if (input.sortBy === "favorite") return [kildealg, vampire];
  return [vampire, kildealg];
});
const sa_listFavoriteStories = mock.fn(async (_offset: number) => [story(200, "Story 200")]);
const sa_setFavorite = mock.fn(async (_idStory: number, isFavorite: boolean) => ({
  ok: true as const,
  isFavorite,
}));
const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));
const sa_setStoryActive = mock.fn(async (_idStory: number, isActive: boolean) => ({
  ok: true as const,
  isActive,
}));

type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];
let MyStories: typeof import("./my-stories").MyStories;

function renderPage(
  preferences: UserPreferenceMap = {},
  initial = [vampire, kildealg],
  initialFavorites: StoryCardData[] = [],
  allowance: StoryAllowance = { active: 2, limit: 3 },
) {
  renderWithProviders(
    <UserProvider user={currentUser()}>
      <UserPreferencesProvider preferences={preferences}>
        <MyStories initial={initial} initialFavorites={initialFavorites} allowance={allowance} />
      </UserPreferencesProvider>
    </UserProvider>,
  );
}

const titles = (rows: HTMLElement[]) => rows.map((row) => row.getAttribute("aria-label"));

describe("MyStories", () => {
  before(async () => {
    mock.module("@/components/stories/actions", {
      namedExports: {
        sa_listFavoriteStories,
        sa_listMyStoryPage,
        sa_setFavorite,
        sa_setStoryActive,
      },
    });
    mock.module("@/components/preferences/actions", { namedExports: { sa_setUserPreference } });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ MyStories } = await import("./my-stories"));
  });

  beforeEach(() => {
    sa_listMyStoryPage.mock.resetCalls();
    sa_listFavoriteStories.mock.resetCalls();
    sa_setFavorite.mock.resetCalls();
    sa_setUserPreference.mock.resetCalls();
  });
  afterEach(() => cleanup());

  it("opens on the cards of My Stories, with no Favorites section while there are none", () => {
    renderPage();

    expect(screen.getByRole("heading", { name: "My Stories" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Favorites" })).toBeNull();
    expect(screen.getByRole("article", { name: "Vampire" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Kildealg" })).toBeInTheDocument();
    // The page opened with its first page, so nothing was asked for.
    expect(sa_listMyStoryPage.mock.callCount()).toBe(0);
  });

  it("puts New story beside the title, the switch and the search together, and the view toggle last", () => {
    renderPage();

    const heading = screen.getByRole("heading", { name: "My Stories" });
    const line = heading.parentElement!.parentElement!;
    const newStory = screen.getByRole("link", { name: "New story" });
    const inactive = screen.getByRole("switch", { name: "Show inactive" });
    const search = screen.getByRole("searchbox", { name: "Filter stories" });
    const group = screen.getByRole("group", { name: "View" });
    for (const element of [newStory, inactive, search, group]) {
      expect(line).toContainElement(element);
    }
    // New story sits in the title's own group; the switch and the search share
    // the middle one, apart from both the title and the view toggle.
    const middle = Array.from(line.children).find((child) => child.contains(inactive))!;
    expect(heading.parentElement).toContainElement(newStory);
    expect(middle).toContainElement(search);
    expect(middle).not.toContainElement(heading);
    expect(middle).not.toContainElement(group);
    const inOrder = [heading, newStory, inactive, search, group];
    for (let i = 1; i < inOrder.length; i++) {
      expect(
        inOrder[i - 1].compareDocumentPosition(inOrder[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(newStory).toHaveAttribute("href", "/stories/new");
  });

  it("switches to the list from the toggle and keeps it as the user's preference", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("article", { name: "Vampire" })).toBeNull();
    expect(screen.getByRole("table", { name: "Stories" })).toBeInTheDocument();
    await waitFor(() => expect(sa_setUserPreference.mock.callCount()).toBe(1));
    expect(sa_setUserPreference.mock.calls[0].arguments[0]).toEqual({
      key: "stories.view",
      value: "list",
    });
  });

  it("sorts the list on the server from a header", async () => {
    const user = userEvent.setup();
    renderPage({ "stories.view": "list" });

    expect(titles(screen.getAllByRole("row").slice(1))).toEqual(["Vampire", "Kildealg"]);
    await user.click(screen.getByRole("button", { name: "Favorite" }));
    await waitFor(() => expect(sa_listMyStoryPage.mock.callCount()).toBe(1));
    expect(sa_listMyStoryPage.mock.calls[0].arguments[0]).toMatchObject({
      sortBy: "favorite",
      offset: 0,
    });
    await waitFor(() =>
      expect(titles(screen.getAllByRole("row").slice(1))).toEqual(["Kildealg", "Vampire"]),
    );
  });

  it("searches once the typing stops, and says when nothing matches", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByRole("searchbox", { name: "Filter stories" }), "kil");
    await waitFor(() =>
      expect(sa_listMyStoryPage.mock.calls.at(-1)?.arguments[0]).toEqual({
        search: "kil",
        showInactive: false,
        sortBy: "recent",
        sortDesc: true,
        offset: 0,
      }),
    );
    // One question for the whole word, not one per letter.
    expect(sa_listMyStoryPage.mock.callCount()).toBe(1);
    await waitFor(() => expect(screen.queryByRole("article", { name: "Vampire" })).toBeNull());
    expect(screen.getByRole("article", { name: "Kildealg" })).toBeInTheDocument();
  });

  it("asks for retired stories too from Show inactive", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("switch", { name: "Show inactive" }));
    await waitFor(() =>
      expect(sa_listMyStoryPage.mock.calls.at(-1)?.arguments[0]).toMatchObject({
        showInactive: true,
      }),
    );
  });

  it("turns a heart at once and saves it", async () => {
    const user = userEvent.setup();
    renderPage({ "stories.view": "list" });

    const row = screen.getByRole("row", { name: "Vampire" });
    await user.click(within(row).getByRole("button", { name: "Add to Favorites" }));
    expect(within(row).getByRole("button", { name: "Remove from Favorites" })).toBeInTheDocument();
    await waitFor(() => expect(sa_setFavorite.mock.callCount()).toBe(1));
    expect(sa_setFavorite.mock.calls[0].arguments).toEqual([-15, true]);
  });

  it("puts the favorites first in a section of their own on the cards, but not in the list", async () => {
    const user = userEvent.setup();
    renderPage({}, [vampire, kildealg], [kildealg]);

    const favorites = screen.getByRole("region", { name: "Favorites" });
    const mine = screen.getByRole("region", { name: "My Stories" });
    expect(favorites.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(favorites).getByRole("article", { name: "Kildealg" })).toBeInTheDocument();
    expect(within(favorites).queryByRole("article", { name: "Vampire" })).toBeNull();
    // My Stories still holds every story, the favorite among them.
    expect(within(mine).getByRole("article", { name: "Kildealg" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();
  });

  it("moves a story into Favorites and out again by its heart on either list", async () => {
    const user = userEvent.setup();
    renderPage({}, [vampire, kildealg], [kildealg]);
    const favorites = () => screen.getByRole("region", { name: "Favorites" });
    const mine = screen.getByRole("region", { name: "My Stories" });

    const vampireCard = within(mine).getByRole("article", { name: "Vampire" });
    await user.click(within(vampireCard).getByRole("button", { name: "Add to Favorites" }));
    expect(titles(within(favorites()).getAllByRole("article"))).toEqual(["Vampire", "Kildealg"]);

    const kildealgFavorite = within(favorites()).getByRole("article", { name: "Kildealg" });
    await user.click(
      within(kildealgFavorite).getByRole("button", { name: "Remove from Favorites" }),
    );
    expect(titles(within(favorites()).getAllByRole("article"))).toEqual(["Vampire"]);
    // The same story's card in My Stories turns its heart too.
    const kildealgCard = within(mine).getByRole("article", { name: "Kildealg" });
    expect(
      within(kildealgCard).getByRole("button", { name: "Add to Favorites" }),
    ).toBeInTheDocument();

    await waitFor(() => expect(sa_setFavorite.mock.callCount()).toBe(2));
    expect(sa_setFavorite.mock.calls.map((call) => call.arguments)).toEqual([
      [-15, true],
      [-16, false],
    ]);
  });

  it("takes a story back out of Favorites when its heart cannot be saved", async () => {
    const user = userEvent.setup();
    sa_setFavorite.mock.mockImplementationOnce(async () => {
      throw new Error("refused");
    });
    renderPage();

    const vampireCard = screen.getByRole("article", { name: "Vampire" });
    await user.click(within(vampireCard).getByRole("button", { name: "Add to Favorites" }));
    await waitFor(() =>
      expect(within(vampireCard).getByRole("button", { name: "Add to Favorites" })).toBeEnabled(),
    );
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();
  });

  it("puts a favorite back where it was when its removal cannot be saved", async () => {
    const user = userEvent.setup();
    sa_setFavorite.mock.mockImplementationOnce(async () => {
      throw new Error("refused");
    });
    const first = story(101, "First", { isFavorite: true });
    renderPage({}, [vampire, kildealg], [first, kildealg]);
    const favorites = screen.getByRole("region", { name: "Favorites" });

    const card = within(favorites).getByRole("article", { name: "Kildealg" });
    await user.click(within(card).getByRole("button", { name: "Remove from Favorites" }));
    await waitFor(() => expect(sa_setFavorite.mock.callCount()).toBe(1));
    await waitFor(() =>
      expect(titles(within(favorites).getAllByRole("article"))).toEqual(["First", "Kildealg"]),
    );
  });

  it("brings the next favorites from the Favorites section's own More", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: PAGE_SIZE }, (_, i) =>
      story(i + 101, `Favorite ${i + 1}`, { isFavorite: true }),
    );
    renderPage({}, [vampire, kildealg], full);

    const favorites = screen.getByRole("region", { name: "Favorites" });
    await user.click(within(favorites).getByRole("button", { name: "More" }));
    await waitFor(() => expect(sa_listFavoriteStories.mock.callCount()).toBe(1));
    expect(sa_listFavoriteStories.mock.calls[0].arguments).toEqual([PAGE_SIZE]);
    expect(
      await within(favorites).findByRole("article", { name: "Story 200" }),
    ).toBeInTheDocument();
    expect(within(favorites).queryByRole("button", { name: "More" })).toBeNull();
    expect(sa_listMyStoryPage.mock.callCount()).toBe(0);
  });

  it("brings the next page of the same query from More", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: 24 }, (_, i) => story(i + 1, `Story ${i + 1}`));
    sa_listMyStoryPage.mock.mockImplementationOnce(async () => [story(100, "Story 100")]);
    renderPage({}, full);

    await user.click(screen.getByRole("button", { name: "More" }));
    await waitFor(() => expect(sa_listMyStoryPage.mock.callCount()).toBe(1));
    expect(sa_listMyStoryPage.mock.calls[0].arguments[0]).toMatchObject({ offset: 24 });
    expect(await screen.findByRole("article", { name: "Story 100" })).toBeInTheDocument();
    // A short page means there is no more.
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });
  it("opens New story below the limit", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "New story" })).toHaveAttribute("href", "/stories/new");
  });

  it("closes New story at the limit, saying why, and opens it when one of theirs is made inactive", async () => {
    const user = userEvent.setup();
    renderPage({ "stories.view": "list" }, undefined, undefined, { active: 3, limit: 3 });

    expect(screen.queryByRole("link", { name: "New story" })).toBeNull();
    const closed = screen.getByRole("button", { name: "New story" });
    expect(closed).toHaveAttribute("aria-disabled", "true");
    await user.hover(closed);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "You already have 3 active stories",
    );

    // Vampire is the user's own, active: its pill makes it inactive.
    const row = screen.getByRole("row", { name: "Vampire" });
    await user.click(within(row).getByRole("button", { name: "Active" }));
    // The pill's menu takes a click only once the item is highlighted, so the
    // pointer is nudged until it is (as status-pill.test.tsx does).
    const inactive = await screen.findByRole("menuitem", { name: "Inactive" });
    let step = 0;
    await waitFor(async () => {
      step += 1;
      await user.pointer({ target: inactive, coords: { clientX: step, clientY: step } });
      expect(inactive).toHaveAttribute("data-highlighted");
    });
    await user.click(inactive);
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "New story" })).toHaveAttribute(
        "href",
        "/stories/new",
      ),
    );
    expect(sa_setStoryActive.mock.calls.at(-1)?.arguments).toEqual([-15, false]);
  });
});
