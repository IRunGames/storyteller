// The waiting room's Resources section: what the storyteller shares with
// the players, as links that open in a new tab, an audio one played here
// instead; absent while there are none, and read again as it is unfolded.
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";
import { renderWithProviders } from "@/test/render";
import type { StoryResource } from "@/lib/attachments";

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
  sharedWithPlayers: true,
};
const storm: StoryResource = {
  idAttachment: 3,
  name: "Storm.mp3",
  url: "https://x.test/storm.mp3",
  previewUrl: null,
  isPdf: false,
  isAudio: true,
  sharedWithPlayers: true,
};

let listed: StoryResource[] = [];
const sa_listStoryResources = mock.fn(async (_idStory: number) => listed);

let WaitingResources: typeof import("./waiting-resources").WaitingResources;

describe("WaitingResources", () => {
  before(async () => {
    mock.module("@/components/uploads/actions", { namedExports: { sa_listStoryResources } });
    ({ WaitingResources } = await import("./waiting-resources"));
  });

  beforeEach(() => {
    listed = [];
    sa_listStoryResources.mock.resetCalls();
  });

  it("draws nothing while the story shares no resources", () => {
    renderWithProviders(<WaitingResources idStory={7} initial={[]} />);
    expect(screen.queryByRole("region", { name: "Resources" })).toBeNull();
    expect(sa_listStoryResources.mock.callCount()).toBe(0);
  });

  it("lists the resources the page loaded as links that open in a new tab", () => {
    renderWithProviders(<WaitingResources idStory={7} initial={[map, rules]} />);

    const section = screen.getByRole("region", { name: "Resources" });
    const links = within(section).getAllByRole("link");
    expect(links).toEqual([
      within(section).getByRole("link", { name: "Map.png" }),
      within(section).getByRole("link", { name: "Rules.pdf" }),
    ]);
    expect(links[1]).toHaveAttribute("href", "https://x.test/rules.pdf");
    expect(links[1]).toHaveAttribute("target", "_blank");
  });

  it("shows each one's picture beside it, and what it is instead where the picture will not load", () => {
    const { container } = renderWithProviders(
      <WaitingResources idStory={7} initial={[map, rules]} />,
    );

    const row = screen.getByRole("link", { name: "Rules.pdf" });
    const picture = row.querySelector('img[src="https://x.test/rules-page.webp"]');
    expect(picture).not.toBeNull();
    expect(container.querySelector('img[src="https://x.test/map.png"]')).not.toBeNull();

    fireEvent.error(picture!);
    expect(row.querySelector("img")).toBeNull();
    // Still the same link, named by the file alone.
    expect(screen.getByRole("link", { name: "Rules.pdf" })).toBe(row);
  });

  it("folds away with its chevron, and reads the list again as it unfolds", async () => {
    const user = userEvent.setup();
    renderWithProviders(<WaitingResources idStory={7} initial={[rules]} />);

    const section = screen.getByRole("region", { name: "Resources" });
    const toggle = within(section).getByRole("button", { name: "Show resources" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(section).getByRole("link", { name: "Rules.pdf" })).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(section).getByText("Rules.pdf")).not.toBeVisible();
    expect(sa_listStoryResources.mock.callCount()).toBe(0);

    // Shared while the list was folded away.
    listed = [map, rules];
    await user.click(toggle);
    expect(sa_listStoryResources.mock.calls[0].arguments).toEqual([7]);
    expect(await within(section).findByRole("link", { name: "Map.png" })).toBeVisible();
  });

  describe("an audio resource", () => {
    let audio: InstalledFakeAudio;
    beforeEach(() => {
      audio = installFakeAudio();
    });
    afterEach(() => audio.restore());

    it("plays here rather than opening, and pauses on a second press", async () => {
      const user = userEvent.setup();
      renderWithProviders(<WaitingResources idStory={7} initial={[storm]} />);

      const section = screen.getByRole("region", { name: "Resources" });
      expect(within(section).queryByRole("link")).toBeNull();
      const row = within(section).getByRole("button", { name: "Storm.mp3" });

      await user.click(row);
      await waitFor(() => expect(audio.element(storm.url)).toBeDefined());
      act(() => audio.loadMetadata(30));
      expect(audio.element(storm.url).paused).toBe(false);
      // Its controls come with it, for the volume.
      expect(await within(section).findByRole("button", { name: "Pause" })).toBeInTheDocument();

      await user.click(row);
      await waitFor(() => expect(audio.element(storm.url).paused).toBe(true));
    });
  });
});
