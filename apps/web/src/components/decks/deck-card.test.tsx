import { describe, it } from "node:test";
import { expect } from "expect";
import { screen, within } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { Deck } from "./actions";
import { DeckCard, DeckCardGrid } from "./deck-card";

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: 1,
  owner: { design: true },
  name: "Basic D&D Spells",
  description: "Every spell a cleric, magic-user or druid casts.",
  kind: "SUPPLY",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: {
    sortByTags: true,
    sortTags: [],
    sortColumn: "title",
    sortDescending: false,
  },
  version: 3,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 201,
  cardTypeCounts: [],
  canEdit: true,
  ...over,
});

describe("DeckCard", () => {
  it("shows the deck's name, kind, text, order and card count", () => {
    renderWithProviders(<DeckCard deck={deck()} />);
    const card = screen.getByRole("article", { name: "Basic D&D Spells" });
    expect(
      within(card).getByRole("heading", { name: "Basic D&D Spells" }),
    ).toBeInTheDocument();
    expect(within(card).getByText("Supply")).toBeInTheDocument();
    expect(
      within(card).getByText(
        "Every spell a cleric, magic-user or druid casts.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByText("By tags, then Title")).toBeInTheDocument();
    expect(within(card).getByText("201 cards")).toBeInTheDocument();
    expect(within(card).queryByText("Spent cards return directly")).toBeNull();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("shows the deck's version and when it was last edited", async () => {
    renderWithProviders(<DeckCard deck={deck()} />);
    const card = screen.getByRole("article", { name: "Basic D&D Spells" });
    expect(await within(card).findByText(/^v3 · edited/)).toHaveTextContent(
      "v3 · edited Nov 30, 2026",
    );
  });

  it("carries an action above its link, which presses without following the link", async () => {
    const pressed: string[] = [];
    renderWithProviders(
      <DeckCard
        deck={deck()}
        href="/admin/decks?deck=1"
        action={
          <button type="button" onClick={() => pressed.push("action")}>
            Remove from set
          </button>
        }
      />,
    );
    const card = screen.getByRole("article", { name: "Basic D&D Spells" });
    within(card).getByRole("button", { name: "Remove from set" }).click();
    expect(pressed).toEqual(["action"]);
    expect(
      within(card).getByRole("link", { name: "Open Basic D&D Spells" }),
    ).toBeInTheDocument();
  });

  it("says when a Supply's spent cards return directly, and counts one card or none", () => {
    const { unmount } = renderWithProviders(
      <DeckCard deck={deck({ spentReturnsDirectly: true, cardCount: 1 })} />,
    );
    expect(screen.getByText("Spent cards return directly")).toBeInTheDocument();
    expect(screen.getByText("1 card")).toBeInTheDocument();
    unmount();
    renderWithProviders(
      <DeckCard deck={deck({ kind: "STANDARD", cardCount: 0 })} />,
    );
    expect(screen.getByText("Standard")).toBeInTheDocument();
    expect(screen.getByText("No cards")).toBeInTheDocument();
  });

  it("breaks its cards down by card type, and shows no breakdown without types", () => {
    const { unmount } = renderWithProviders(
      <DeckCard
        deck={deck({
          cardTypeCounts: [
            { title: "Cleric", count: 56 },
            { title: "Druid", count: 28 },
            { title: "Magic-User", count: 117 },
          ],
        })}
      />,
    );
    const breakdown = screen.getByRole("list", { name: "Cards by type" });
    const items = within(breakdown).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "56 Cleric",
      "28 Druid",
      "117 Magic-User",
    ]);
    // The count leads, in bold.
    const count = items[0].firstElementChild;
    expect(count?.textContent).toBe("56");
    expect(count).toHaveStyle({
      fontWeight: "var(--chakra-font-weights-bold)",
    });
    unmount();
    renderWithProviders(<DeckCard deck={deck()} />);
    expect(screen.queryByRole("list", { name: "Cards by type" })).toBeNull();
  });

  it("links the whole card when given somewhere to go", () => {
    renderWithProviders(<DeckCard deck={deck()} href="/admin/decks?deck=1" />);
    expect(
      screen.getByRole("link", { name: "Open Basic D&D Spells" }),
    ).toHaveAttribute("href", "/admin/decks?deck=1");
  });
});

describe("DeckCardGrid", () => {
  it("draws a card for each deck, linked where hrefFor says", () => {
    renderWithProviders(
      <DeckCardGrid
        decks={[
          deck({ idDeck: 1, name: "Spells" }),
          deck({ idDeck: 2, name: "Potions" }),
        ]}
        hrefFor={(one) => `/decks?deck=${one.idDeck}`}
      />,
    );
    expect(
      screen
        .getAllByRole("article")
        .map((card) => card.getAttribute("aria-label")),
    ).toEqual(["Spells", "Potions"]);
    expect(screen.getByRole("link", { name: "Open Potions" })).toHaveAttribute(
      "href",
      "/decks?deck=2",
    );
  });
});
