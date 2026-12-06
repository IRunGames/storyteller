import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { SceneItem } from "@/lib/scene-elements";

// The pill's actions, none of which these tests press.
const sa_untapPlaySceneElement = mock.fn(async () => ({ ok: true }));
// The goblin's pictures as the players see them, the cover first.
const sa_getPlayPillPictures = mock.fn(async (_story: number, _link: number) => [
  {
    idAttachment: 1,
    url: "https://x.test/copy.webp",
    isCover: true,
    fogCovered: false,
    source: "SCENE",
  },
  {
    idAttachment: 2,
    url: "https://x.test/2.png",
    isCover: false,
    fogCovered: false,
    source: "SCENE",
  },
  {
    idAttachment: 3,
    url: "https://x.test/3.png",
    isCover: true,
    fogCovered: true,
    source: "ELEMENT",
  },
]);

let PlayPill: typeof import("./play-pill").PlayPill;

const goblin = (over: Partial<SceneItem> = {}): SceneItem => ({
  key: "PERSON:5:9",
  kind: "PERSON",
  label: "Goblin 1",
  detail: null,
  imageUrl: null,
  sceneTags: ["scene"],
  sceneStatus: "READY",
  idSceneElement: 9,
  showInfo: false,
  ...over,
});

const pill = (item: SceneItem) => (
  <PlayPill
    idStory={1}
    idStoryScene={2}
    item={item}
    onNotesChange={() => {}}
    onStatusChange={() => {}}
  />
);

describe("PlayPill", () => {
  before(async () => {
    mock.module("@/components/play/actions", {
      namedExports: {
        sa_untapPlaySceneElement,
        sa_setPlayElementNotes: mock.fn(),
        sa_getPlayPillPictures,
      },
    });
    mock.module("@/components/annotations/actions", {
      namedExports: { sa_getScenePicture: mock.fn(async () => null) },
    });
    ({ PlayPill } = await import("./play-pill"));
  });

  beforeEach(() => {
    sa_getPlayPillPictures.mock.resetCalls();
    sa_getPlayPillPictures.mock.restore();
  });

  it("moves between the element's pictures in its preview while its info is shown", async () => {
    const user = userEvent.setup();
    renderWithProviders(pill(goblin({ imageUrl: "https://x.test/copy.webp", showInfo: true })));
    await user.click(screen.getByRole("button", { name: "Preview Goblin 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Goblin 1" });
    const shown = () => within(dialog).getByRole("img", { name: "Goblin 1" });

    // The strip, the cover first with its star, and pressed as the one shown.
    const strip = await within(dialog).findByRole("group", { name: "Pictures" });
    expect(sa_getPlayPillPictures.mock.calls[0].arguments).toEqual([1, 9]);
    const thumbs = within(strip).getAllByRole("button");
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAttribute("aria-pressed", "true");
    expect(within(thumbs[0]).getByTestId("strip-cover")).toBeInTheDocument();
    expect(within(thumbs[1]).queryByTestId("strip-cover")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Next picture" }));
    expect(shown()).toHaveAttribute("src", "https://x.test/2.png");
    expect(thumbs[1]).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(shown(), { key: "ArrowRight" });
    expect(shown()).toHaveAttribute("src", "https://x.test/3.png");
    // Round past the last to the cover, and back again.
    fireEvent.keyDown(shown(), { key: "ArrowRight" });
    expect(shown()).toHaveAttribute("src", "https://x.test/copy.webp");
    await user.click(within(dialog).getByRole("button", { name: "Previous picture" }));
    expect(shown()).toHaveAttribute("src", "https://x.test/3.png");
    await user.click(thumbs[1]);
    expect(shown()).toHaveAttribute("src", "https://x.test/2.png");

    // The scene's and the element's, each marked with where it is from, and
    // the element's covered in fog said so.
    const sources = thumbs.map((thumb) => within(thumb).getByTestId("strip-source").textContent);
    expect(sources[1]).toBe(sources[0]);
    expect(sources[2]).not.toBe(sources[0]);
    await user.click(thumbs[2]);
    expect(within(dialog).getByTestId("preview-source")).toHaveTextContent(sources[2]!);
    expect(within(dialog).getByText("Image is covered in fog")).toBeInTheDocument();
  });

  it("shows the players the picture alone, reading no others, while the element's info is kept back", async () => {
    const user = userEvent.setup();
    renderWithProviders(pill(goblin({ imageUrl: "https://x.test/copy.webp" })));
    await user.click(screen.getByRole("button", { name: "Preview Goblin 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Goblin 1" });

    expect(within(dialog).queryByRole("group", { name: "Pictures" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Next picture" })).toBeNull();
    expect(sa_getPlayPillPictures.mock.callCount()).toBe(0);
  });

  it("shows no strip for an element whose only picture is its cover", async () => {
    sa_getPlayPillPictures.mock.mockImplementation(async () => [
      {
        idAttachment: 1,
        url: "https://x.test/copy.webp",
        isCover: true,
        fogCovered: false,
        source: "SCENE",
      },
    ]);
    const user = userEvent.setup();
    renderWithProviders(pill(goblin({ imageUrl: "https://x.test/copy.webp", showInfo: true })));
    await user.click(screen.getByRole("button", { name: "Preview Goblin 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Goblin 1" });

    await screen.findByRole("dialog", { name: "Goblin 1" });
    expect(sa_getPlayPillPictures.mock.callCount()).toBe(1);
    expect(within(dialog).queryByRole("group", { name: "Pictures" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Next picture" })).toBeNull();
  });

  it("shows the players a drop by the name, colored by the link's health and nothing more", () => {
    renderWithProviders(pill(goblin({ health: 0 })));
    const drop = screen.getByRole("img", { name: "Health 0%" });
    expect(drop.querySelector("svg")!.getAttribute("fill")).toBe(
      "color-mix(in oklab, white 0%, var(--chakra-colors-run-health-empty))",
    );
    expect(screen.getByText("Goblin 1")).toBeInTheDocument();
  });

  it("draws no drop for an element with no health to show", () => {
    renderWithProviders(pill(goblin()));
    expect(screen.queryByRole("img", { name: /^Health/ })).not.toBeInTheDocument();
  });

  // The players' copy of a picture nothing has been revealed of is a plain
  // block of the fog's color, so the pill says what it is.
  it("says a picture covered in fog is covered, and nothing over one that shows something", () => {
    const { unmount } = renderWithProviders(
      pill(goblin({ imageUrl: "https://x.test/copy.webp", fogCovered: true })),
    );
    expect(screen.getByText("Image is covered in fog")).toBeInTheDocument();
    unmount();

    renderWithProviders(pill(goblin({ imageUrl: "https://x.test/copy.webp" })));
    expect(screen.getByRole("button", { name: "Preview Goblin 1" })).toBeInTheDocument();
    expect(screen.queryByText("Image is covered in fog")).not.toBeInTheDocument();
  });

  // The storyteller's preview page hands the pill what the players' table
  // never does: that its picture has fog on it, for the preview's bottom bar.
  it("marks a picture with fog active FOG OF WAR ACTIVE in its preview, never on the pill", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      pill(goblin({ imageUrl: "https://x.test/copy.webp", fogActive: true })),
    );
    expect(screen.queryByText("FOG OF WAR ACTIVE")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Preview Goblin 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Goblin 1" });
    expect(within(dialog).getByText("FOG OF WAR ACTIVE")).toBeInTheDocument();
    unmount();

    renderWithProviders(pill(goblin({ imageUrl: "https://x.test/copy.webp" })));
    await user.click(screen.getByRole("button", { name: "Preview Goblin 1" }));
    await screen.findByRole("dialog", { name: "Goblin 1" });
    expect(screen.queryByText("FOG OF WAR ACTIVE")).not.toBeInTheDocument();
  });
});
