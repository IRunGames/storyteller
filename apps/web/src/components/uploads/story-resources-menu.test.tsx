// The story resources menu in a page's header: drawn only when there are
// resources, listing them as links that open in a new tab, with a preview of
// the one under the pointer, and read again when the page says one changed.
import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { StoryResource } from "@/lib/attachments";
import { announceStoryResourcesChanged } from "@/lib/story-resources-events";

const rules: StoryResource = {
  idAttachment: 1,
  name: "Rules.pdf",
  url: "https://x.test/rules.pdf",
  previewUrl: "https://x.test/rules-page.webp",
  isPdf: true,
  sharedWithPlayers: true,
};
const map: StoryResource = {
  idAttachment: 2,
  name: "Map.png",
  url: "https://x.test/map.png",
  previewUrl: "https://x.test/map.png",
  isPdf: false,
  sharedWithPlayers: false,
};

let listed: StoryResource[] = [];
const sa_listStoryResources = mock.fn(async (_idStory: number) => listed);

let StoryResourcesMenu: typeof import("./story-resources-menu").StoryResourcesMenu;

before(async () => {
  mock.module("./actions", { namedExports: { sa_listStoryResources } });
  ({ StoryResourcesMenu } = await import("./story-resources-menu"));
});

describe("StoryResourcesMenu", () => {
  beforeEach(() => {
    listed = [];
    sa_listStoryResources.mock.resetCalls();
  });

  it("draws nothing while the story has no resources for the viewer", async () => {
    renderWithProviders(<StoryResourcesMenu idStory={7} isStoryteller={false} />);
    await waitFor(() => expect(sa_listStoryResources.mock.callCount()).toBe(1));
    expect(sa_listStoryResources.mock.calls[0].arguments).toEqual([7]);
    expect(screen.queryByRole("button", { name: "Story resources" })).toBeNull();
  });

  it("lists them as links that open in a new tab, previewing the one highlighted", async () => {
    const user = userEvent.setup();
    listed = [map, rules];
    renderWithProviders(<StoryResourcesMenu idStory={7} isStoryteller />);

    await user.click(await screen.findByRole("button", { name: "Story resources" }));
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toEqual([
      within(menu).getByRole("menuitem", { name: "Map.png" }),
      // Shared, so its name ends with the marker's: Players see it.
      within(menu).getByRole("menuitem", { name: "Rules.pdf Players see it" }),
    ]);
    expect(items[1]).toHaveAttribute("href", "https://x.test/rules.pdf");
    expect(items[1]).toHaveAttribute("target", "_blank");
    // The storyteller is told which the players see.
    expect(within(items[1]).getByRole("img", { name: "Players see it" })).toBeInTheDocument();
    expect(within(items[0]).queryByRole("img", { name: "Players see it" })).toBeNull();

    // The first until one is highlighted; then that one, by the keys here.
    expect(menu.querySelector('img[src="https://x.test/map.png"]')).not.toBeNull();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(items[0]).toHaveAttribute("data-highlighted"));
    await user.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(menu.querySelector('img[src="https://x.test/rules-page.webp"]')).not.toBeNull(),
    );
  });

  it("does not mark the shared ones for a player, who is shown no others", async () => {
    const user = userEvent.setup();
    listed = [rules];
    renderWithProviders(<StoryResourcesMenu idStory={7} isStoryteller={false} />);

    await user.click(await screen.findByRole("button", { name: "Story resources" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("img", { name: "Players see it" })).toBeNull();
  });

  it("reads them again when the page says they changed, or a table's version moves", async () => {
    const { rerender } = renderWithProviders(
      <StoryResourcesMenu idStory={7} isStoryteller version={0} />,
    );
    await waitFor(() => expect(sa_listStoryResources.mock.callCount()).toBe(1));
    expect(screen.queryByRole("button", { name: "Story resources" })).toBeNull();

    listed = [rules];
    act(() => announceStoryResourcesChanged());
    expect(await screen.findByRole("button", { name: "Story resources" })).toBeInTheDocument();

    listed = [];
    rerender(<StoryResourcesMenu idStory={7} isStoryteller version={1} />);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Story resources" })).toBeNull(),
    );
  });
});
