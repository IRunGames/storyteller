// The story's resources as an entry of the story's menu: disabled while
// there are none, else a submenu listing them as links that open in a new
// tab, with a preview of the one under the pointer, read again when the
// page says one changed. An audio resource is played instead: handed to a
// table that plays for everyone, or else here alone, in the menu.
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Menu } from "@chakra-ui/react";

import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";
import { renderWithProviders } from "@/test/render";
import type { StoryResource } from "@/lib/attachments";
import { announceStoryResourcesChanged } from "@/lib/story-resources-events";

const rules: StoryResource = {
  idAttachment: 1,
  name: "Rules.pdf",
  url: "https://x.test/rules.pdf",
  previewUrl: "https://x.test/rules-page.webp",
  isPdf: true,
  isAudio: false,
  sharedWithPlayers: true,
};
const map: StoryResource = {
  idAttachment: 2,
  name: "Map.png",
  url: "https://x.test/map.png",
  previewUrl: "https://x.test/map.png",
  isPdf: false,
  isAudio: false,
  sharedWithPlayers: false,
};
const storm: StoryResource = {
  idAttachment: 3,
  name: "Storm.mp3",
  url: "https://x.test/storm.mp3",
  previewUrl: null,
  isPdf: false,
  isAudio: true,
  sharedWithPlayers: false,
};

let listed: StoryResource[] = [];
const sa_listStoryResources = mock.fn(async (_idStory: number) => listed);

let StoryResourcesSubmenu: typeof import("./story-resources-menu").StoryResourcesSubmenu;

before(async () => {
  mock.module("./actions", { namedExports: { sa_listStoryResources } });
  ({ StoryResourcesSubmenu } = await import("./story-resources-menu"));
});

type Props = {
  isStoryteller: boolean;
  version?: number;
  onPlayAudio?: (resource: StoryResource) => void;
};

/** The entry in a menu of its own, as the story's menu holds it. */
function InMenu(props: Props) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button type="button">Story</button>
      </Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content>
          <StoryResourcesSubmenu idStory={7} {...props} />
        </Menu.Content>
      </Menu.Positioner>
    </Menu.Root>
  );
}

/** Opens the menu, which reads the resources as the entry is drawn. */
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Story" }));
  await waitFor(() => expect(sa_listStoryResources.mock.callCount()).toBe(1));
}

async function openResources(user: ReturnType<typeof userEvent.setup>) {
  await openMenu(user);
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: "Resources" })).toHaveAttribute("aria-haspopup"),
  );
  await user.click(screen.getByRole("menuitem", { name: "Resources" }));
  const [item] = await screen.findAllByRole("menuitem", {
    name: /^Map\.png|^Rules\.pdf|^Storm\.mp3/,
  });
  const menu = item.closest('[role="menu"]');
  if (!(menu instanceof HTMLElement)) throw new Error("No submenu");
  return menu;
}

describe("StoryResourcesSubmenu", () => {
  beforeEach(() => {
    listed = [];
    sa_listStoryResources.mock.resetCalls();
  });

  it("is there but disabled while the story has no resources for the viewer", async () => {
    const user = userEvent.setup();
    renderWithProviders(<InMenu isStoryteller={false} />);
    expect(sa_listStoryResources.mock.callCount()).toBe(0);
    await openMenu(user);
    expect(sa_listStoryResources.mock.calls[0].arguments).toEqual([7]);
    const entry = await screen.findByRole("menuitem", { name: "Resources" });
    expect(entry).toHaveAttribute("aria-disabled", "true");
    expect(entry).not.toHaveAttribute("aria-haspopup");
  });

  it("lists them as links that open in a new tab, previewing the one highlighted", async () => {
    const user = userEvent.setup();
    listed = [map, rules];
    renderWithProviders(<InMenu isStoryteller />);
    const menu = await openResources(user);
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

    // The first until another is highlighted; then that one, by the keys here.
    expect(menu.querySelector('img[src="https://x.test/map.png"]')).not.toBeNull();
    await user.keyboard("{ArrowDown}");
    if (!items[1].hasAttribute("data-highlighted")) await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(items[1]).toHaveAttribute("data-highlighted"));
    await waitFor(() =>
      expect(menu.querySelector('img[src="https://x.test/rules-page.webp"]')).not.toBeNull(),
    );
  });

  it("does not mark the shared ones for a player, who is shown no others", async () => {
    const user = userEvent.setup();
    listed = [rules];
    renderWithProviders(<InMenu isStoryteller={false} />);
    const menu = await openResources(user);
    expect(within(menu).getByRole("menuitem", { name: "Rules.pdf" })).toBeInTheDocument();
    expect(within(menu).queryByRole("img", { name: "Players see it" })).toBeNull();
  });

  it("reads them again when the page says they changed, or a table's version moves", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(<InMenu isStoryteller version={0} />);
    await openMenu(user);
    const entry = () => screen.getByRole("menuitem", { name: "Resources" });
    await waitFor(() => expect(entry()).toHaveAttribute("aria-disabled", "true"));

    listed = [rules];
    act(() => announceStoryResourcesChanged());
    await waitFor(() => expect(entry()).toHaveAttribute("aria-haspopup"));

    listed = [];
    rerender(<InMenu isStoryteller version={1} />);
    await waitFor(() => expect(entry()).toHaveAttribute("aria-disabled", "true"));
  });
  describe("an audio resource", () => {
    let audio: InstalledFakeAudio;
    beforeEach(() => {
      audio = installFakeAudio();
    });
    afterEach(() => audio.restore());

    it("is handed to a table that plays for everyone, and the menu closes", async () => {
      const user = userEvent.setup();
      listed = [storm];
      const onPlayAudio = mock.fn((_resource: StoryResource) => {});
      renderWithProviders(<InMenu isStoryteller onPlayAudio={onPlayAudio} />);
      const menu = await openResources(user);
      const item = within(menu).getByRole("menuitem", { name: "Storm.mp3" });
      expect(item).not.toHaveAttribute("href");
      await user.click(item);
      expect(onPlayAudio.mock.calls.map((call) => call.arguments)).toEqual([[storm]]);
      await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Storm.mp3" })).toBeNull());
      expect(audio.elements.filter((element) => element.src !== "")).toEqual([]);
    });

    it("plays here alone where no table does, pausing on a second press, with the menu left open", async () => {
      const user = userEvent.setup();
      listed = [storm];
      renderWithProviders(<InMenu isStoryteller />);
      const menu = await openResources(user);
      const item = within(menu).getByRole("menuitem", { name: "Storm.mp3" });
      expect(item).not.toHaveAttribute("href");
      expect(within(menu).queryByRole("button", { name: /Play|Pause/ })).toBeNull();

      await user.click(item);
      await waitFor(() => expect(audio.element(storm.url)).toBeDefined());
      act(() => audio.loadMetadata(30));
      expect(audio.element(storm.url).paused).toBe(false);
      // Its controls, in the preview's place, and the menu still open.
      expect(await within(menu).findByRole("button", { name: "Pause" })).toBeInTheDocument();
      expect(within(menu).getByRole("menuitem", { name: "Storm.mp3" })).toBeInTheDocument();

      await user.click(item);
      await waitFor(() => expect(audio.element(storm.url).paused).toBe(true));
      expect(await within(menu).findByRole("button", { name: "Play" })).toBeInTheDocument();
    });
  });
});
