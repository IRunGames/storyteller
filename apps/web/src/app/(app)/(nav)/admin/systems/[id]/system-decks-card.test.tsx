import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { Deck, DesignChoice } from "@/components/decks/actions";

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: -1,
  owner: { design: true },
  name: "Basic D&D Spells",
  description: "",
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
  cardTypeCounts: [
    { title: "Cleric", count: 56 },
    { title: "Druid", count: 28 },
  ],
  canEdit: true,
  ...over,
});

const design = (over: Partial<DesignChoice> = {}): DesignChoice => ({
  idDeckStock: -1,
  name: "Basic D&D Spells",
  version: 3,
  cardCount: 201,
  systemIds: [-122],
  ...over,
});

const spells = deck();
const monsters = deck({ idDeck: -2, name: "Monsters", cardTypeCounts: [] });

let designs: DesignChoice[] = [];
const sa_listDesigns = mock.fn(async () => designs);
let set: Deck[] = [];
const sa_listSystemSet = mock.fn(async (_idSystem: number) => set);
const sa_addToSystemSet = mock.fn(
  async (_idSystem: number, _idDeckStock: number): Promise<unknown> => ({
    ok: true,
  }),
);
const sa_removeFromSystemSet = mock.fn(
  async (_idSystem: number, _idDeckStock: number): Promise<unknown> => ({
    ok: true,
  }),
);

let SystemDecksCard: typeof import("./system-decks-card").SystemDecksCard;

/** The designs the card shows, by name, in its order. */
const shown = () =>
  screen
    .queryAllByRole("article")
    .map((card) => card.getAttribute("aria-label"));

describe("SystemDecksCard", () => {
  before(async () => {
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDesigns },
    });
    mock.module("@/components/decks/system-set-actions", {
      namedExports: {
        sa_listSystemSet,
        sa_addToSystemSet,
        sa_removeFromSystemSet,
      },
    });
    ({ SystemDecksCard } = await import("./system-decks-card"));
  });

  beforeEach(() => {
    designs = [];
    set = [];
    for (const fn of [
      sa_listDesigns,
      sa_listSystemSet,
      sa_addToSystemSet,
      sa_removeFromSystemSet,
    ]) {
      fn.mock.resetCalls();
    }
  });

  it("lists the system's set, each design opening in Admin → Decks", () => {
    renderWithProviders(<SystemDecksCard idSystem={-122} decks={[spells]} />);

    expect(
      screen.getByRole("link", { name: "Open Basic D&D Spells" }),
    ).toHaveAttribute("href", "/admin/decks?deck=-1");
    expect(screen.getByRole("link", { name: "Deck designs" })).toHaveAttribute(
      "href",
      "/admin/decks",
    );
    // The breakdown by card type is the deck card's own.
    expect(
      screen.getByRole("list", { name: "Cards by type" }).querySelector("li")
        ?.textContent,
    ).toBe("56 Cleric");
    // The system's card types and its decks page are gone.
    expect(screen.queryByRole("link", { name: "Card types" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Manage decks" })).toBeNull();
  });

  it("says when the set is empty", () => {
    renderWithProviders(<SystemDecksCard idSystem={7} decks={[]} />);

    expect(
      screen.getByText("No designs in this system's set yet."),
    ).toBeInTheDocument();
  });

  it("Add design offers the designs not in the set, adds the one chosen and shows the set again", async () => {
    const user = userEvent.setup();
    designs = [
      design({
        idDeckStock: -3,
        name: "Arcane relics",
        version: 2,
        cardCount: 1,
        systemIds: [],
      }),
      design(),
      design({
        idDeckStock: -2,
        name: "Monsters",
        version: 1,
        cardCount: 40,
        systemIds: [9],
      }),
    ];
    set = [spells, monsters];
    renderWithProviders(<SystemDecksCard idSystem={-122} decks={[spells]} />);

    await user.click(screen.getByRole("button", { name: "Add design" }));
    const dialog = await screen.findByRole("dialog", { name: "Add design" });
    await within(dialog).findByRole("button", {
      name: "Arcane relics · v2 · 1 card",
    });
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => text?.includes("·")),
    ).toEqual(["Arcane relics · v2 · 1 card", "Monsters · v1 · 40 cards"]);

    await user.click(
      within(dialog).getByRole("button", { name: "Monsters · v1 · 40 cards" }),
    );
    await waitFor(() =>
      expect(sa_addToSystemSet.mock.calls[0]?.arguments).toEqual([-122, -2]),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(sa_listSystemSet.mock.calls[0].arguments).toEqual([-122]);
    expect(shown()).toEqual(["Basic D&D Spells", "Monsters"]);
  });

  it("says when every design is in the set already", async () => {
    const user = userEvent.setup();
    designs = [design()];
    renderWithProviders(<SystemDecksCard idSystem={-122} decks={[spells]} />);

    await user.click(screen.getByRole("button", { name: "Add design" }));
    const dialog = await screen.findByRole("dialog", { name: "Add design" });
    expect(
      await within(dialog).findByText("Every design is in this set already."),
    ).toBeInTheDocument();
  });

  it("keeps a refused Add design in its dialog", async () => {
    const user = userEvent.setup();
    designs = [
      design({
        idDeckStock: -3,
        name: "Arcane relics",
        version: 2,
        cardCount: 1,
        systemIds: [],
      }),
    ];
    sa_addToSystemSet.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That system or that design is no longer there.",
    }));
    renderWithProviders(<SystemDecksCard idSystem={-122} decks={[]} />);

    await user.click(screen.getByRole("button", { name: "Add design" }));
    const dialog = await screen.findByRole("dialog", { name: "Add design" });
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Arcane relics · v2 · 1 card",
      }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "That system or that design is no longer there.",
    );
    expect(sa_listSystemSet.mock.callCount()).toBe(0);
  });

  it("Remove from set asks first, says stories keep their copies, then takes the design off the card", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SystemDecksCard idSystem={-122} decks={[spells, monsters]} />,
    );

    const card = screen.getByRole("article", { name: "Monsters" });
    await user.click(
      within(card).getByRole("button", { name: "Remove from set" }),
    );
    const question = await screen.findByRole("dialog", {
      name: "Remove Monsters from the set?",
    });
    expect(
      within(question).getByText(/Stories that copied it keep their copies\./),
    ).toBeVisible();
    expect(sa_removeFromSystemSet.mock.callCount()).toBe(0);
    await user.click(within(question).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(sa_removeFromSystemSet.mock.calls[0]?.arguments).toEqual([
        -122, -2,
      ]),
    );
    await waitFor(() => expect(shown()).toEqual(["Basic D&D Spells"]));
  });
});
