import { before, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { CardSize, ElementView, PlayerView } from "@/lib/element-view";

let ElementViewSwitch: typeof import("./element-view-switch").ElementViewSwitch;

describe("ElementViewSwitch", () => {
  before(async () => {
    ({ ElementViewSwitch } = await import("./element-view-switch"));
  });

  const onChange = mock.fn((_view: PlayerView, _size: CardSize) => {});
  function draw(
    value: PlayerView,
    size: CardSize = "MEDIUM",
    views: readonly PlayerView[] = ["PILL", "CARD"],
    suggested?: ElementView,
  ) {
    onChange.mock.resetCalls();
    return renderWithProviders(
      <ElementViewSwitch
        views={views}
        value={value}
        size={size}
        suggested={suggested}
        onChange={onChange}
      />,
    );
  }
  const views = () => screen.getByRole("radiogroup", { name: "View" });
  const sizes = () => screen.queryByRole("radiogroup", { name: "Card size" });

  it("offers the views it is given, with the one in use checked", () => {
    draw("PILL");
    expect(within(views()).getAllByRole("radio")).toHaveLength(2);
    expect(within(views()).getByRole("radio", { name: "Pills" })).toBeChecked();
    expect(within(views()).getByRole("radio", { name: "Cards" })).not.toBeChecked();
    expect(within(views()).queryByRole("radio", { name: "Big text" })).toBeNull();
  });

  it("offers Big text where it is one of the views", () => {
    draw("PILL", "MEDIUM", ["TEXT", "PILL", "CARD"]);
    expect(within(views()).getAllByRole("radio")).toHaveLength(3);
    expect(within(views()).getByRole("radio", { name: "Big text" })).not.toBeChecked();
  });

  it("offers the four sizes only on Cards, with the one in use checked", () => {
    const first = draw("PILL");
    expect(sizes()).toBeNull();
    first.unmount();

    draw("CARD", "LARGE");
    expect(
      within(sizes()!)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("aria-label")),
    ).toEqual(["Small", "Medium", "Large", "Extra large"]);
    expect(within(sizes()!).getByRole("radio", { name: "Large" })).toBeChecked();
    expect(within(sizes()!).getByRole("radio", { name: "Medium" })).not.toBeChecked();
  });

  it("says the view pressed, with the size in use, and the size pressed", async () => {
    const u = userEvent.setup();
    const first = draw("PILL", "MEDIUM");
    await u.click(screen.getByRole("radio", { name: "Cards" }));
    expect(onChange.mock.calls.map((call) => call.arguments)).toEqual([["CARD", "MEDIUM"]]);
    first.unmount();

    draw("CARD", "MEDIUM");
    await u.click(screen.getByRole("radio", { name: "Small" }));
    await u.click(screen.getByRole("radio", { name: "Pills" }));
    expect(onChange.mock.calls.map((call) => call.arguments)).toEqual([
      ["CARD", "SMALL"],
      ["PILL", "MEDIUM"],
    ]);
  });

  it("marks the view and the size the storyteller suggests", () => {
    draw("CARD", "SMALL", ["TEXT", "PILL", "CARD"], { view: "CARD", size: "LARGE" });
    const marked = screen.getAllByRole("radio").filter((radio) => radio.dataset.suggested);
    expect(marked.map((radio) => radio.getAttribute("aria-label"))).toEqual(["Cards", "Large"]);
  });

  it("marks no size while the storyteller suggests pills", () => {
    draw("CARD", "SMALL", ["TEXT", "PILL", "CARD"], { view: "PILL", size: "LARGE" });
    const marked = screen.getAllByRole("radio").filter((radio) => radio.dataset.suggested);
    expect(marked.map((radio) => radio.getAttribute("aria-label"))).toEqual(["Pills"]);
  });

  it("on a narrow window, puts the card sizes in a menu behind a chevron", async () => {
    const u = userEvent.setup();
    // The window reports itself narrower than any width asked about.
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...matchMedia(query),
      matches: true,
    })) as typeof window.matchMedia;
    try {
      draw("CARD", "MEDIUM");
      expect(sizes()).toBeNull();

      await u.click(screen.getByRole("button", { name: "Card size: Medium" }));
      const large = await screen.findByRole("menuitemradio", { name: "Large" });
      expect(screen.getByRole("menuitemradio", { name: "Medium" })).toBeChecked();
      await u.click(large);
      expect(onChange.mock.calls.at(-1)?.arguments).toEqual(["CARD", "LARGE"]);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
