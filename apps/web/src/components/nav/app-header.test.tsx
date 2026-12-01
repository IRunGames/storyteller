import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, type ReactNode } from "react";

import { renderWithProviders } from "@/test/render";
import { UserProvider } from "@/components/auth/user-provider";
import type { CurrentUser } from "@/lib/current-user";
import { Toaster, toaster } from "@/components/ui/toaster";
import { mockNavigation, mockRouter } from "@/test/mocks";

const router = mockRouter();

let pathname = "/stories";

const signOut = mock.fn<() => Promise<{ data: object; error: null }>>(async () => ({
  data: {},
  error: null,
}));

const user: CurrentUser = {
  id: "01a0b60c-8938-7a0d-ab2b-34e12ce284c9",
  name: "Paul Stafford",
  email: "storyteller@irun.games",
  image: null,
  nickName: null,
  idUserType: -10,
  isAnonymous: false,
};

// The popover imports its server action itself, so the whole actions module
// is mocked rather than handed in as a prop.
type SubmitFeedback = import("@/components/feedback/actions").SubmitFeedbackResult;
const sa_submitFeedback = mock.fn<(values: unknown) => Promise<SubmitFeedback>>(async () => ({
  ok: true,
}));

// The theme menu records the chosen theme through the preferences provider,
// which imports this action itself.
type SetPreference = import("@/components/preferences/actions").SetUserPreferenceResult;
const sa_setUserPreference = mock.fn<(input: unknown) => Promise<SetPreference>>(async () => ({
  ok: true,
}));

// The account menu's Profile item opens the profile dialog, which loads the
// profile through its own actions module.
const sa_getProfile = mock.fn(async () => ({
  name: "Paul Stafford",
  email: "storyteller@irun.games",
  nickName: null,
  bio: null,
  image: null,
  createdAt: new Date("2017-05-25T12:00:00Z"),
  userTypeName: "Administrator",
  systems: [],
  emailVerified: false,
  hasGoogle: false,
  hasPassword: true,
}));

// Static imports are hoisted, so the module under test can only be loaded
// after the mocks are registered — hence the dynamic import in `before`.
let AppHeader: typeof import("./app-header").AppHeader;
type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];

// The header reads the signed-in user from UserProvider and the preference
// map from UserPreferencesProvider, as it would under (app)/layout.tsx,
// rather than from props.
function renderHeader(who: CurrentUser = user) {
  return renderWithProviders(
    <UserProvider user={who}>
      <UserPreferencesProvider preferences={{}}>
        <AppHeader />
      </UserPreferencesProvider>
    </UserProvider>,
  );
}

describe("AppHeader", () => {
  before(async () => {
    mockNavigation({ router, pathname: () => pathname });
    mock.module("@/lib/auth-client", {
      namedExports: {
        signOut,
        sendVerificationEmail: mock.fn(),
        linkSocial: mock.fn(),
        changePassword: mock.fn(),
        requestPasswordReset: mock.fn(),
      },
    });
    mock.module("@/components/feedback/actions", { namedExports: { sa_submitFeedback } });
    mock.module("@/components/preferences/actions", { namedExports: { sa_setUserPreference } });
    mock.module("@/components/profile/actions", {
      namedExports: {
        sa_getProfile,
        sa_updateProfileDetails: mock.fn(),
        sa_searchSystems: mock.fn(async () => []),
        sa_addLikedSystem: mock.fn(),
        sa_removeLikedSystem: mock.fn(),
        sa_listOwnedStories: mock.fn(async () => []),
        sa_listPlayingStories: mock.fn(async () => []),
      },
    });

    ({ AppHeader } = await import("./app-header"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(() => {
    pathname = "/stories";
    router.push.mock.resetCalls();
    router.refresh.mock.resetCalls();
    signOut.mock.resetCalls();
    sa_submitFeedback.mock.resetCalls();
    sa_submitFeedback.mock.mockImplementation(async () => ({ ok: true }));
    sa_setUserPreference.mock.resetCalls();
    sa_setUserPreference.mock.mockImplementation(async () => ({ ok: true }));
  });

  // The toaster is a module-level store, so a toast raised in one test would
  // still be there the next time a Toaster mounts. This runs before Testing
  // Library's cleanup, while a Toaster may still be mounted, hence act().
  afterEach(() => {
    act(() => toaster.remove());
  });

  it("links to the sections and marks the current one", () => {
    renderHeader();

    const nav = screen.getByRole("navigation", { name: "Primary" });
    const links = Array.from(nav.querySelectorAll("a"));

    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Play", "/play"],
      ["Stories", "/stories"],
      ["Store", "/store"],
    ]);
    expect(links[1]).toHaveAttribute("aria-current", "page");
    expect(links[0]).not.toHaveAttribute("aria-current");
  });

  it("opens Find a Story from the chevron beside Stories", async () => {
    const u = userEvent.setup();
    renderHeader();

    // The pill itself is still the link to /stories; only the chevron opens
    // the menu, so the sub-page costs one extra click and the page none.
    await u.click(screen.getByRole("button", { name: "More in Stories" }));

    const find = await screen.findByRole("menuitem", { name: "Find a Story" });
    expect(find).toHaveAttribute("href", "/stories/find");
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  it("points the chevron up while its menu is open and down again when it closes", async () => {
    const u = userEvent.setup();
    renderHeader();

    const chevron = screen.getByRole("button", { name: "More in Stories" });
    expect(chevron.querySelector(".lucide-chevron-down")).toBeInTheDocument();
    expect(chevron.querySelector(".lucide-chevron-up")).not.toBeInTheDocument();

    await u.click(chevron);
    const menu = await screen.findByRole("menu");
    expect(chevron.querySelector(".lucide-chevron-up")).toBeInTheDocument();
    expect(chevron.querySelector(".lucide-chevron-down")).not.toBeInTheDocument();

    // Zag moves focus into the menu and starts listening for Escape one
    // animation frame after opening. Press Escape inside that frame and
    // nothing hears it; a person cannot, but this test can, so wait for the
    // focus that arrives in the same frame.
    await waitFor(() => expect(menu).toHaveFocus());
    await u.keyboard("{Escape}");
    await waitFor(() => expect(chevron.querySelector(".lucide-chevron-down")).toBeInTheDocument());
    expect(chevron.querySelector(".lucide-chevron-up")).not.toBeInTheDocument();
  });

  it("marks Stories and its Find a Story entry current on the find page", async () => {
    const u = userEvent.setup();
    pathname = "/stories/find";
    renderHeader();

    expect(screen.getByRole("link", { name: "Stories" })).toHaveAttribute("aria-current", "page");

    await u.click(screen.getByRole("button", { name: "More in Stories" }));
    expect(await screen.findByRole("menuitem", { name: "Find a Story" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("lists Find a Story under Stories in the drawer", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(screen.getByRole("button", { name: "Open menu" }));

    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    const links = Array.from(drawer.querySelectorAll("a"));
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Play", "/play"],
      ["Stories", "/stories"],
      ["Find a Story", "/stories/find"],
      ["Store", "/store"],
    ]);
  });

  // The tables' header hands NavActions its toggles. jsdom applies no media
  // queries, so the drawer's folded section is in the document here whatever
  // the width; what is checked is its order and the names.
  it("lists a page's buttons with their names, a separator, then the user's buttons in the drawer", async () => {
    const u = userEvent.setup();
    const { NavActions } = await import("./nav-actions");
    const { PlayPanelToggle } = await import("@/components/play/play-panel-toggle");
    renderWithProviders(
      <UserProvider user={user}>
        <UserPreferencesProvider preferences={{}}>
          <NavActions
            foldBelow="sm"
            menu={
              <PlayPanelToggle label="Chat" controls="chat" isOpen={false} onToggle={() => {}}>
                <span />
              </PlayPanelToggle>
            }
          />
        </UserPreferencesProvider>
      </UserProvider>,
    );

    await u.click(screen.getByRole("button", { name: "Open menu" }));

    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    const chat = within(drawer).getByRole("button", { name: "Chat" });
    expect(chat).toHaveTextContent("Chat");
    const separator = drawer.querySelector("hr, [role=separator]");
    const account = within(drawer).getByRole("button", { name: /account/i });
    expect(separator).not.toBeNull();
    expect(
      chat.compareDocumentPosition(separator!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      separator!.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("highlights the brand mark on the home page it links to, and only there", () => {
    pathname = "/home";
    renderHeader();
    expect(screen.getByRole("link", { name: "Storyteller" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    cleanup();

    pathname = "/stories";
    renderHeader();
    expect(screen.getByRole("link", { name: "Storyteller" })).not.toHaveAttribute("aria-current");
  });

  it("stays pinned to the top while the page scrolls under it", () => {
    renderHeader();

    const header = screen.getByRole("banner");
    expect(header).toHaveStyle({ position: "sticky", top: "0px" });
  });

  it("treats a nested path as part of its section", () => {
    pathname = "/play/42";
    renderHeader();

    expect(screen.getByRole("link", { name: "Play" })).toHaveAttribute("aria-current", "page");
  });

  // The bell is commented out in nav-user-buttons.tsx until notifications
  // exist; this keeps it from coming back by accident before then.
  it("leaves the notifications bell out for now", () => {
    renderHeader();

    expect(screen.queryByRole("button", { name: "Notifications" })).not.toBeInTheDocument();
  });

  it("explains each icon in a tooltip on hover", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.hover(screen.getByRole("button", { name: "Give feedback" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("How's it going?");

    await u.hover(await screen.findByRole("button", { name: "Choose theme" }));
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Set your theme"));
  });

  it("lets the user pick a theme", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));

    const light = await screen.findByRole("menuitemradio", { name: "Light" });
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "Light",
      "Dark",
      "Halloween",
      "Blackberry",
      "Mint",
      "Wave",
      "Ember",
      "White Out",
      "Yule",
    ]);

    await u.click(light);

    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
  });

  it("shows each theme's icon beside its name in the menu", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await screen.findByRole("menuitemradio", { name: "Light" });

    const icon = (name: string) =>
      screen.getByRole("menuitemradio", { name }).querySelector("[data-theme-icon] svg");
    expect(icon("Light")).toHaveClass("lucide-sun");
    expect(icon("Dark")).toHaveClass("lucide-moon");
    expect(icon("Halloween")).toHaveAttribute("data-icon", "pumpkin");
    expect(icon("Blackberry")).toHaveAttribute("data-icon", "berry");
    expect(icon("Mint")).toHaveAttribute("data-icon", "sprig");
    expect(icon("Wave")).toHaveAttribute("data-icon", "wave");
    expect(icon("Ember")).toHaveAttribute("data-icon", "flame");
    expect(icon("White Out")).toHaveAttribute("data-icon", "snowman");
    expect(icon("Yule")).toHaveAttribute("data-icon", "wreath");
  });

  it("puts the chosen theme's class on <html> and takes the old one off", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Halloween" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("halloween"));

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Blackberry" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("blackberry"));
    // next-themes only clears classes it knows about, so a theme missing from
    // the provider's list would leave both on the element at once.
    expect(document.documentElement).not.toHaveClass("halloween");

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Mint" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("mint"));
    expect(document.documentElement).not.toHaveClass("blackberry");

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Wave" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("wave"));
    expect(document.documentElement).not.toHaveClass("mint");

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Ember" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("ember"));
    expect(document.documentElement).not.toHaveClass("wave");

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "White Out" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("whiteout"));
    expect(document.documentElement).not.toHaveClass("ember");

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Yule" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("yule"));
    expect(document.documentElement).not.toHaveClass("whiteout");
  });

  it("records the chosen theme as the user's theme preference", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Halloween" }));

    await waitFor(() => expect(sa_setUserPreference.mock.callCount()).toBe(1));
    expect(sa_setUserPreference.mock.calls[0].arguments).toEqual([
      { key: "theme", value: "halloween" },
    ]);
  });

  it("shows the Storyteller logo as the brand mark, whatever the theme", async () => {
    const u = userEvent.setup();
    renderHeader();

    const brand = screen.getByRole("link", { name: "Storyteller" });
    const logo = brand.querySelector("img")!;
    expect(logo).toHaveAttribute("src", "/images/storyteller-logo.png");
    expect(brand.querySelector("svg")).toBeNull();

    await u.click(await screen.findByRole("button", { name: "Choose theme" }));
    await u.click(await screen.findByRole("menuitemradio", { name: "Halloween" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("halloween"));
    expect(logo).toBeVisible();
  });

  it("names the account button with the nickname, else the name, else the email", async () => {
    const u = userEvent.setup();
    const avatar = () => screen.getByRole("button", { name: "Account menu" });

    renderHeader({ ...user, nickName: "Gandalf" });
    await u.hover(avatar());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Gandalf");
    await u.unhover(avatar());
    cleanup();

    renderHeader({ ...user, nickName: null });
    await u.hover(avatar());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Paul Stafford");
    await u.unhover(avatar());
    cleanup();

    renderHeader({ ...user, nickName: "", name: "" });
    await u.hover(avatar());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("storyteller@irun.games");
  });

  it("keeps each menu anchored to its own button despite the tooltip", async () => {
    // Tooltip and menu both stamp an id on the shared button and look their
    // trigger up by it. If they disagree, the menu cannot find its anchor and
    // opens at the top-left corner of the page.
    const u = userEvent.setup();
    renderHeader();

    const theme = await screen.findByRole("button", { name: "Choose theme" });
    await u.click(theme);
    const themeMenu = await screen.findByRole("menu");
    expect(themeMenu).toHaveAttribute("aria-labelledby", theme.id);
    // Escape is only heard once Zag has focused the menu, a frame after it
    // opens; see the chevron test above.
    await waitFor(() => expect(themeMenu).toHaveFocus());
    await u.keyboard("{Escape}");

    const account = screen.getByRole("button", { name: "Account menu" });
    await u.click(account);
    await waitFor(() =>
      expect(screen.getByRole("menu")).toHaveAttribute("aria-labelledby", account.id),
    );
  });

  it("opens an account menu with Profile and Logout", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(screen.getByRole("button", { name: "Account menu" }));

    expect(await screen.findByRole("menuitem", { name: "Profile" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Logout" })).toBeInTheDocument();
  });

  it("opens the profile dialog from Profile", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(screen.getByRole("button", { name: "Account menu" }));
    const item = await screen.findByRole("menuitem", { name: "Profile" });
    // Highlight before clicking, for the reason given in the logout test.
    let step = 0;
    await waitFor(async () => {
      step += 1;
      await u.pointer({ target: item, coords: { clientX: step, clientY: step } });
      expect(item).toHaveAttribute("data-highlighted");
    });
    await u.click(item);

    const dialog = await screen.findByRole("dialog", { name: "Profile" });
    expect(await within(dialog).findByText("storyteller@irun.games")).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: "Systems" })).toBeInTheDocument();
  });

  describe("coming back from Better Auth", () => {
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("opens the profile on its Sign-in tab with what went wrong, and clears the address", async () => {
      window.history.replaceState(null, "", "/stories?profile=sign-in&error=access_denied");
      renderHeader();

      const dialog = await screen.findByRole("dialog", { name: "Profile" });
      expect(await within(dialog).findByRole("tab", { name: "Sign-in" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(dialog).getByRole("alert")).toBeInTheDocument();
      // A reload must not open it again.
      expect(window.location.pathname).toBe("/stories");
      expect(window.location.search).toBe("");
    });

    it("opens the Sign-in tab with nothing wrong after a trip that worked", async () => {
      window.history.replaceState(null, "", "/stories?profile=sign-in&done=connected");
      renderHeader();

      const dialog = await screen.findByRole("dialog", { name: "Profile" });
      expect(await within(dialog).findByRole("tab", { name: "Sign-in" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(within(dialog).queryByRole("alert")).toBeNull();
      expect(window.location.search).toBe("");
    });

    it("opens nothing for a page reached any other way", async () => {
      window.history.replaceState(null, "", "/stories?error=access_denied");
      renderHeader();

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole("dialog", { name: "Profile" })).toBeNull();
      expect(window.location.search).toBe("?error=access_denied");
    });
  });

  describe("the Cause error item", () => {
    const environment = process.env.NEXT_PUBLIC_ENVIRONMENT;
    afterEach(() => {
      if (environment === undefined) delete process.env.NEXT_PUBLIC_ENVIRONMENT;
      else process.env.NEXT_PUBLIC_ENVIRONMENT = environment;
    });

    it("is not on the account menu in production", async () => {
      process.env.NEXT_PUBLIC_ENVIRONMENT = "PRODUCTION";
      const u = userEvent.setup();
      renderHeader();

      await u.click(screen.getByRole("button", { name: "Account menu" }));
      await screen.findByRole("menuitem", { name: "Profile" });

      expect(screen.queryByRole("menuitem", { name: "Cause error" })).not.toBeInTheDocument();
      // A player in production has nothing in that section, so there is
      // only the divider above Logout.
      expect(screen.getAllByRole("separator")).toHaveLength(1);
    });

    it("throws to the error page below production", async () => {
      process.env.NEXT_PUBLIC_ENVIRONMENT = "STAGING";
      // The app's error.tsx is the boundary in the app; a plain one stands in.
      class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
        state = { error: null as Error | null };
        static getDerivedStateFromError(error: Error) {
          return { error };
        }
        render() {
          return this.state.error ? <p>Caught: {this.state.error.message}</p> : this.props.children;
        }
      }
      // React logs the error it caught; that is the point here, not a failure.
      const consoleError = mock.method(console, "error", () => {});
      const u = userEvent.setup();
      renderWithProviders(
        <Boundary>
          <UserProvider user={user}>
            <UserPreferencesProvider preferences={{}}>
              <AppHeader />
            </UserPreferencesProvider>
          </UserProvider>
        </Boundary>,
      );

      await u.click(screen.getByRole("button", { name: "Account menu" }));
      const item = await screen.findByRole("menuitem", { name: "Cause error" });
      expect(item.querySelector(".lucide-circle-alert")).toBeInTheDocument();
      // Highlight before clicking, for the reason given in the logout test.
      let step = 0;
      await waitFor(async () => {
        step += 1;
        await u.pointer({ target: item, coords: { clientX: step, clientY: step } });
        expect(item).toHaveAttribute("data-highlighted");
      });
      await u.click(item);

      expect(await screen.findByText(/^Caught: /)).toHaveTextContent(
        "Caught: Cause error, chosen from the account menu.",
      );
      consoleError.mock.restore();
    });
  });

  describe("the environment and version items", () => {
    const saved = {
      environment: process.env.NEXT_PUBLIC_ENVIRONMENT,
      builtAt: process.env.NEXT_PUBLIC_BUILT_AT,
    };
    afterEach(() => {
      for (const [key, value] of [
        ["NEXT_PUBLIC_ENVIRONMENT", saved.environment],
        ["NEXT_PUBLIC_BUILT_AT", saved.builtAt],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it("shows a storyteller the environment and the build time, below Cause error", async () => {
      process.env.NEXT_PUBLIC_ENVIRONMENT = "TEST";
      process.env.NEXT_PUBLIC_BUILT_AT = "2026-10-23T21:38:23.753Z";
      const u = userEvent.setup();
      renderHeader({ ...user, idUserType: -20 });

      await u.click(screen.getByRole("button", { name: "Account menu" }));
      const environment = await screen.findByRole("menuitem", { name: "Environment" });
      const version = screen.getByRole("menuitem", { name: "Version" });
      expect(environment.querySelector(".lucide-wrench")).toBeInTheDocument();
      expect(version.querySelector(".lucide-house")).toBeInTheDocument();

      const names = screen.getAllByRole("menuitem").map((item) => item.textContent);
      expect(names).toEqual(["Profile", "Cause error", "Environment", "Version", "Logout"]);
      expect(screen.getAllByRole("separator")).toHaveLength(2);

      await u.hover(within(environment).getByText("Environment"));
      expect(await screen.findByRole("tooltip")).toHaveTextContent("TEST");
      await u.unhover(within(environment).getByText("Environment"));
      await u.hover(within(version).getByText("Version"));
      await waitFor(() =>
        expect(screen.getByRole("tooltip")).toHaveTextContent("2026-10-23T21:38:23.753Z"),
      );
    });

    it("keeps them from a player", async () => {
      process.env.NEXT_PUBLIC_ENVIRONMENT = "TEST";
      const u = userEvent.setup();
      renderHeader({ ...user, idUserType: -10 });

      await u.click(screen.getByRole("button", { name: "Account menu" }));
      await screen.findByRole("menuitem", { name: "Profile" });
      expect(screen.queryByRole("menuitem", { name: "Environment" })).not.toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Version" })).not.toBeInTheDocument();
      // Cause error still has its section below production.
      expect(screen.getByRole("menuitem", { name: "Cause error" })).toBeInTheDocument();
      expect(screen.getAllByRole("separator")).toHaveLength(2);
    });

    it("shows a storyteller the section in production, without Cause error", async () => {
      process.env.NEXT_PUBLIC_ENVIRONMENT = "PRODUCTION";
      const u = userEvent.setup();
      renderHeader({ ...user, idUserType: -100 });

      await u.click(screen.getByRole("button", { name: "Account menu" }));
      const environment = await screen.findByRole("menuitem", { name: "Environment" });
      await u.hover(within(environment).getByText("Environment"));
      expect(await screen.findByRole("tooltip")).toHaveTextContent("PRODUCTION");
      expect(screen.queryByRole("menuitem", { name: "Cause error" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("separator")).toHaveLength(2);
    });
  });

  it("logs out and returns to the landing page", async () => {
    const u = userEvent.setup();
    renderHeader();

    await u.click(screen.getByRole("button", { name: "Account menu" }));
    const logout = await screen.findByRole("menuitem", { name: "Logout" });

    // The menu only selects the highlighted item, and a single synthetic hover
    // does not reliably highlight it: on open, Zag schedules a frame that sets
    // its input modality to "virtual", which makes the item ignore pointer
    // moves, and only a move to a *new* position sets it back to "pointer".
    // A real pointer keeps moving, so keep nudging it until the highlight has
    // rendered, then click.
    let step = 0;
    await waitFor(async () => {
      step += 1;
      await u.pointer({ target: logout, coords: { clientX: step, clientY: step } });
      expect(logout).toHaveAttribute("data-highlighted");
    });
    await u.click(logout);

    await waitFor(() => expect(signOut.mock.callCount()).toBe(1));
    await waitFor(() => expect(router.push.mock.callCount()).toBe(1));
    expect(router.push.mock.calls[0].arguments[0]).toBe("/");
    expect(router.refresh.mock.callCount()).toBe(1);
  });

  describe("feedback popover", () => {
    // These render a Toaster too, as the root layout does, because the
    // success path confirms with a toast. Only here: the toast machine's
    // mount-time update would raise act() warnings in tests that never wait.
    async function openFeedback() {
      const u = userEvent.setup();
      renderWithProviders(
        <UserProvider user={user}>
          <UserPreferencesProvider preferences={{}}>
            <AppHeader />
          </UserPreferencesProvider>
          <Toaster />
        </UserProvider>,
      );
      await u.click(screen.getByRole("button", { name: "Give feedback" }));
      const dialog = await screen.findByRole("dialog", {
        name: "How is this page working for you?",
      });
      return { u, dialog };
    }

    it("opens a form with thumbs up preselected, an optional text and a send button", async () => {
      const { dialog } = await openFeedback();

      const rating = within(dialog).getByRole("radiogroup", { name: "Rating" });
      expect(within(rating).getByRole("radio", { name: "Good" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      expect(within(rating).getByRole("radio", { name: "Not good" })).toHaveAttribute(
        "aria-checked",
        "false",
      );
      expect(within(rating).getByRole("radio", { name: "Idea" })).toHaveAttribute(
        "aria-checked",
        "false",
      );
      expect(within(dialog).getByRole("textbox", { name: /Feedback/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Send" })).toBeInTheDocument();
    });

    it("sends a thumbs up with no text when nothing is changed", async () => {
      const { u, dialog } = await openFeedback();

      await u.click(within(dialog).getByRole("button", { name: "Send" }));

      await waitFor(() => expect(sa_submitFeedback.mock.callCount()).toBe(1));
      expect(sa_submitFeedback.mock.calls[0].arguments[0]).toEqual({
        status: "THUMBS_UP",
        feedback: "",
        pagePath: "/stories",
      });
    });

    it("sends the rating, the text and the current page, then closes and toasts thanks", async () => {
      pathname = "/play/42";
      const { u, dialog } = await openFeedback();

      const notGood = within(dialog).getByRole("radio", { name: "Not good" });
      await u.click(notGood);
      expect(notGood).toHaveAttribute("aria-checked", "true");
      expect(within(dialog).getByRole("radio", { name: "Good" })).toHaveAttribute(
        "aria-checked",
        "false",
      );

      await u.type(within(dialog).getByRole("textbox", { name: /Feedback/ }), "Nice cards");
      await u.click(within(dialog).getByRole("button", { name: "Send" }));

      await waitFor(() => expect(sa_submitFeedback.mock.callCount()).toBe(1));
      expect(sa_submitFeedback.mock.calls[0].arguments[0]).toEqual({
        status: "THUMBS_DOWN",
        feedback: "Nice cards",
        pagePath: "/play/42",
      });
      // The popover closes straight away and the confirmation is a toast, so
      // the thanks must appear outside the dialog and the dialog must go. The
      // toast renders its title twice (once for the live region), so match all.
      const thanks = await screen.findAllByText("Thanks for your feedback.");
      expect(thanks.length).toBeGreaterThan(0);
      for (const el of thanks) expect(el.closest('[role="dialog"]')).toBeNull();
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "How is this page working for you?" }),
        ).not.toBeInTheDocument(),
      );
    });

    it("sends an idea when the lightbulb is picked", async () => {
      const { u, dialog } = await openFeedback();

      const idea = within(dialog).getByRole("radio", { name: "Idea" });
      await u.hover(idea);
      expect(await screen.findByText("I have an idea!")).toBeInTheDocument();
      await u.click(idea);
      expect(idea).toHaveAttribute("aria-checked", "true");

      await u.type(within(dialog).getByRole("textbox", { name: /Feedback/ }), "Dice sounds");
      await u.click(within(dialog).getByRole("button", { name: "Send" }));

      await waitFor(() => expect(sa_submitFeedback.mock.callCount()).toBe(1));
      expect(sa_submitFeedback.mock.calls[0].arguments[0]).toEqual({
        status: "IDEA",
        feedback: "Dice sounds",
        pagePath: "/stories",
      });
    });

    it("keeps the popover open when the action fails", async () => {
      sa_submitFeedback.mock.mockImplementation(async () => ({ ok: false, errors: {} }));
      const { u, dialog } = await openFeedback();

      await u.click(within(dialog).getByRole("button", { name: "Send" }));

      expect(
        await within(dialog).findByText("Could not send your feedback. Please try again."),
      ).toBeInTheDocument();
      expect(screen.queryByText("Thanks for your feedback.")).not.toBeInTheDocument();
    });

    it("shows a field error the action sends back", async () => {
      sa_submitFeedback.mock.mockImplementation(async () => ({
        ok: false,
        errors: { feedback: "Too long" },
      }));
      const { u, dialog } = await openFeedback();

      await u.click(within(dialog).getByRole("radio", { name: "Not good" }));
      await u.click(within(dialog).getByRole("button", { name: "Send" }));

      expect(await within(dialog).findByText("Too long")).toBeInTheDocument();
    });
  });
});
