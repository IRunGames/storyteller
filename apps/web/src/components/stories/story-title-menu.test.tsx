import { forwardRef, type ComponentProps } from "react";
import { afterEach, before, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Menu } from "@chakra-ui/react";
import type { LinkProps } from "next/link";

import { renderWithProviders } from "@/test/render";
import { mockNavigation } from "@/test/mocks";

// The page the menu is on, as the router would say.
let pathname = "/stories/-15";
// Every Link the menu draws, as the props it was given: a link's prefetch is
// not in the markup, so this is how the test sees it.
const linkProps = mock.fn((_props: { href: string; prefetch?: LinkProps["prefetch"] }) => {});
// Run asks which session, as Play does: a suspended one to resume, or a new one.
const sa_listUnfinishedSessions = mock.fn(async (_idStory: number) => [
  { idStorySession: 7, number: 3, title: "Kildealg", status: "SUSPENDED" },
]);
const sa_startPlaying = mock.fn(
  async (_idStory: number, _idSession: number | null, _title: string) => ({
    error: "Refused for the test.",
  }),
);
// The Resources entry has its own test file; here, an item saying what it
// was handed.
type ResourcesProps = { idStory: number; isStoryteller: boolean; version?: number };
const resourcesShown: ResourcesProps[] = [];
function StoryResourcesSubmenu(props: ResourcesProps) {
  resourcesShown.push(props);
  return (
    <Menu.Item value="resources" data-version={props.version}>
      Resources
    </Menu.Item>
  );
}
let StoryTitleMenu: typeof import("./story-title-menu").StoryTitleMenu;

describe("StoryTitleMenu", () => {
  before(async () => {
    mockNavigation({ pathname: () => pathname });
    // The real Link, wrapped so each render reports its props.
    const { default: NextLink } = await import("next/link");
    const RecordingLink = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(
      function RecordingLink(props, ref) {
        linkProps({ href: String(props.href), prefetch: props.prefetch });
        return <NextLink ref={ref} {...props} />;
      },
    );
    mock.module("next/link", { defaultExport: RecordingLink });
    mock.module("@/components/sessions/actions", {
      namedExports: { sa_listUnfinishedSessions, sa_startPlaying },
    });
    mock.module("@/components/uploads/story-resources-menu", {
      namedExports: { StoryResourcesSubmenu },
    });
    ({ StoryTitleMenu } = await import("./story-title-menu"));
  });

  afterEach(() => {
    cleanup();
    pathname = "/stories/-15";
    linkProps.mock.resetCalls();
    resourcesShown.length = 0;
    sa_listUnfinishedSessions.mock.resetCalls();
    sa_startPlaying.mock.resetCalls();
  });

  it("draws the title as the page's h1 with a caret, opening the storyteller's doors as links", async () => {
    const user = userEvent.setup();
    pathname = "/somewhere/else";
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    const heading = screen.getByRole("heading", { level: 1, name: "Vampire" });
    const trigger = screen.getByRole("button", { name: "Vampire" });
    expect(heading).toContainElement(trigger);
    await user.click(trigger);
    const menu = await screen.findByRole("menu");
    const links = screen.getAllByRole("menuitem");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Storyboard", "/stories/-15/storyboard"],
      ["Overview", "/stories/-15"],
      ["Edit", "/stories/-15/edit"],
      ["Library", "/stories/-15/library"],
      ["Build scenes", "/stories/-15/scenes"],
      ["Play", null],
      ["Resources", null],
    ]);
    // Real links, so the browser's own ways with them hold; Play opens the
    // Play popover instead, and Resources its submenu.
    for (const link of links.slice(0, 5)) expect(link.tagName).toBe("A");
    expect(resourcesShown.at(-1)).toEqual({
      idStory: -15,
      isStoryteller: true,
      version: undefined,
    });
    expect(menu).toBeInTheDocument();
  });

  it("asks which session from Play, as the Play button does, by the title", async () => {
    const user = userEvent.setup();
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    await user.click(await screen.findByRole("menuitem", { name: "Play" }));
    const ask = await screen.findByRole("dialog", { name: "Play Vampire" });
    await waitFor(() => expect(sa_listUnfinishedSessions.mock.calls[0]?.arguments).toEqual([-15]));
    const select = within(ask).getByRole("combobox", { name: "Session" });
    await waitFor(() => expect(select).toHaveValue("7"));
    await user.selectOptions(select, "");
    await user.click(within(ask).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sa_startPlaying.mock.callCount()).toBe(1));
    expect(sa_startPlaying.mock.calls[0].arguments.slice(0, 2)).toEqual([-15, null]);
    expect(await within(ask).findByRole("alert")).toHaveTextContent("Refused for the test.");
  });

  it("marks the page it is on as current, and that item is no link", async () => {
    const user = userEvent.setup();
    pathname = "/stories/-15/library";
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    const library = await screen.findByRole("menuitem", { name: "Library" });
    expect(library).toHaveAttribute("aria-current", "page");
    expect(library.tagName).not.toBe("A");
    expect(library).not.toHaveAttribute("href");
    const edit = screen.getByRole("menuitem", { name: "Edit" });
    expect(edit).not.toHaveAttribute("aria-current");
    expect(edit).toHaveAttribute("href", "/stories/-15/edit");
  });

  it("marks Play on the storyteller's table", async () => {
    const user = userEvent.setup();
    pathname = "/stories/-15/run";
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    const run = await screen.findByRole("menuitem", { name: "Play" });
    expect(run).toHaveAttribute("aria-current", "page");
    expect(run).not.toHaveAttribute("href");
  });

  it("counts any scene's live page as Build scenes", async () => {
    const user = userEvent.setup();
    pathname = "/stories/-15/scenes/-3";
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    expect(await screen.findByRole("menuitem", { name: "Build scenes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("links Build scenes to the page that picks the scene, and never prefetches it", async () => {
    const user = userEvent.setup();
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    const build = await screen.findByRole("menuitem", { name: "Build scenes" });
    expect(build).toHaveAttribute("href", "/stories/-15/scenes");
    // That page makes a first scene for a story with none, so a prefetch,
    // which loads the page before any click, must not reach it.
    const drawn = linkProps.mock.calls
      .map((call) => call.arguments[0])
      .filter((props) => props.href === "/stories/-15/scenes");
    expect(drawn.length).toBeGreaterThan(0);
    for (const props of drawn) expect(props.prefetch).toBe(false);
  });

  it("offers a reader the Storyboard and the Overview, then the resources", async () => {
    const user = userEvent.setup();
    renderWithProviders(<StoryTitleMenu idStory={-15} title="Vampire" isStoryteller={false} />);

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    // On the story's own page, so Overview is the current one.
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => [item.textContent, item.getAttribute("href")])).toEqual([
      ["Storyboard", "/stories/-15/storyboard"],
      ["Overview", null],
      ["Resources", null],
    ]);
    expect(items[1]).toHaveAttribute("aria-current", "page");
    expect(resourcesShown.at(-1)?.isStoryteller).toBe(false);
  });

  it("offers a guest the resources alone, read again as the table's version moves", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <StoryTitleMenu
        idStory={-15}
        title="Vampire"
        isStoryteller={false}
        isGuest
        resourcesVersion={2}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Vampire" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Resources"]);
    expect(resourcesShown.at(-1)).toEqual({ idStory: -15, isStoryteller: false, version: 2 });

    rerender(
      <StoryTitleMenu
        idStory={-15}
        title="Vampire"
        isStoryteller={false}
        isGuest
        resourcesVersion={3}
      />,
    );
    expect(resourcesShown.at(-1)?.version).toBe(3);
  });

  it("draws the title as whatever element the page asks for", () => {
    renderWithProviders(
      <StoryTitleMenu idStory={-15} title="Vampire" isStoryteller={false} as="span" size="lg" />,
    );

    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByRole("button", { name: "Vampire" })).toBeInTheDocument();
  });
});
