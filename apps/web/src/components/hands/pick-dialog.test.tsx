import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import { renderWithProviders } from "@/test/render";
import type { Hand, HandCard } from "./actions";
import type { HandDeck } from "@/lib/hands";
import type { Deck, DeckCardData } from "@/components/decks/actions";
import type { DeckOrder, DeckOwner } from "@/lib/deck-schemas";

const order: DeckOrder = {
  groupBy: [],
  sortColumn: "title",
  sortDescending: false,
};
const home: HandDeck = {
  idDeck: 1,
  name: "Abilities",
  kind: "SUPPLY",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order,
};

const deckCard = (over: Partial<DeckCardData> = {}): DeckCardData => ({
  id: 1,
  idDeck: 1,
  title: "Alpha",
  description: "",
  kind: "STATIC",
  idCardType: null,
  cardTypeTitle: null,
  isSelectable: true,
  tags: [],
  copies: null,
  counterMax: null,
  sortOrder: null,
  faceImageUrl: null,
  coverUrl: null,
  properties: {},
  rolls: [],
  createdAt: new Date(0),
  ...over,
});

const hand: Hand = {
  idHand: 10,
  idStory: 3,
  owner: { idElement: 4 },
  name: "Spell hand",
  layout: "grid",
  state: null,
  idDeck: 1,
  slots: [],
  cards: [],
  decks: [home],
  template: null,
  canEdit: true,
};

const discarded: HandCard = {
  ...deckCard({ id: 9, title: "Used" }),
  idCard: 77,
  isTapped: false,
  counter: null,
  isSelected: false,
  slot: null,
};

const sa_getPickList = mock.fn(async (_id: number, _idDeck: number): Promise<unknown> => ({
  deck: home,
  deckCards: [
    {
      deckCard: deckCard({ id: 5, title: "Fireball", properties: { school: "Evocation" } }),
      left: 4,
      searchText: "Fireball Evocation",
    },
    {
      deckCard: deckCard({
        id: 6,
        title: "Shield",
        tags: ["ward"],
        properties: { school: "Abjuration" },
      }),
      left: 0,
      searchText: "Shield ward Abjuration",
    },
  ],
  discard: [discarded],
}));
const sa_pickCards = mock.fn(async (_id: number, _input: unknown): Promise<unknown> => ({
  ok: true,
  hand,
}));
const sa_listDecks = mock.fn(
  async (_owner: DeckOwner) => [{ idDeck: 2, name: "Loot" }] as unknown as Deck[],
);

let PickDialog: typeof import("./pick-dialog").PickDialog;
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;
const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));

/** Pick as a hand opens it, under the user's preferences (its Filter and Ungroup keep there). */
const renderPick = (ui: ReactElement) =>
  renderWithProviders(<UserPreferencesProvider preferences={{}}>{ui}</UserPreferencesProvider>);

describe("PickDialog", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: { sa_getPickList, sa_pickCards },
    });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks },
    });
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference },
    });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ PickDialog } = await import("./pick-dialog"));
  });

  beforeEach(() => sa_pickCards.mock.resetCalls());

  it("sends one pick with the quantity and the discarded card, and disables a card with none left", async () => {
    const onPicked = mock.fn((_h: Hand) => {});
    const onClose = mock.fn(() => {});
    renderPick(<PickDialog hand={hand} onPicked={onPicked} onClose={onClose} />);
    const quantity = await screen.findByLabelText("Quantity of Fireball");
    expect(screen.getByText("4 left")).toBeDefined();
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "2");
    await userEvent.click(screen.getByRole("checkbox", { name: /Used/ }));
    await userEvent.click(screen.getByRole("button", { name: "Pick" }));
    await waitFor(() =>
      expect(sa_pickCards.mock.calls[0].arguments).toEqual([
        10,
        {
          idDeck: 1,
          deckCards: [{ idDeckCard: 5, quantity: 2 }],
          fromDiscard: [77],
        },
      ]),
    );
    await waitFor(() => expect(onPicked.mock.calls.length).toBe(1));
    expect(onClose.mock.calls.length).toBe(1);
  });

  it("moves a quantity by its − and +, within 0 and what is left", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    const quantity = await screen.findByLabelText("Quantity of Fireball");
    const fewer = screen.getByRole("button", { name: "One fewer Fireball" });
    const more = screen.getByRole("button", { name: "One more Fireball" });
    expect(fewer).toBeDisabled();
    for (let press = 0; press < 4; press++) await userEvent.click(more);
    expect(quantity).toHaveValue(4);
    // Fireball has 4 left, so no fifth.
    expect(more).toBeDisabled();
    await userEvent.click(fewer);
    expect(quantity).toHaveValue(3);
    // Shield has none left.
    expect(screen.getByRole("button", { name: "One more Shield" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Pick" }));
    await waitFor(() =>
      expect(sa_pickCards.mock.calls[0].arguments[1]).toMatchObject({
        deckCards: [{ idDeckCard: 5, quantity: 3 }],
      }),
    );
  });

  it("shows a card from the info button before its name, Pick staying open", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    await screen.findByLabelText("Quantity of Fireball");
    await userEvent.click(screen.getByRole("button", { name: "Preview Fireball" }));
    expect(await screen.findByRole("dialog", { name: "Fireball" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Pick cards" })).toBeInTheDocument();
  });

  it("tints the line of each card the hand already holds", async () => {
    const holding: Hand = {
      ...hand,
      cards: [{ ...discarded, ...deckCard({ id: 6, title: "Shield" }), idCard: 80 }],
    };
    renderPick(<PickDialog hand={holding} onPicked={() => {}} onClose={() => {}} />);
    const line = (title: string) =>
      screen.getByLabelText(`Quantity of ${title}`).closest("[data-in-hand]");
    await screen.findByLabelText("Quantity of Fireball");
    expect(line("Shield")).not.toBeNull();
    expect(line("Fireball")).toBeNull();
  });

  it("disables a Standard card with 0 left", async () => {
    const standard = { ...home, kind: "STANDARD" as const };
    sa_getPickList.mock.mockImplementationOnce(async () => ({
      deck: standard,
      deckCards: [
        {
          deckCard: deckCard({ id: 6, title: "Shield" }),
          left: 0,
        },
      ],
      discard: [],
    }));
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    const box = await screen.findByRole("checkbox", { name: /Shield/ });
    expect(box).toBeDisabled();
  });

  it("filters the cards by tag", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    await screen.findByLabelText("Quantity of Fireball");
    await userEvent.selectOptions(screen.getByLabelText("Tag"), "ward");
    expect(screen.queryByLabelText("Quantity of Fireball")).toBeNull();
  });

  it("searches the cards' text, their properties included, ignoring case", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    await screen.findByLabelText("Quantity of Fireball");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search cards" }), "ABJUR");
    expect(screen.queryByLabelText("Quantity of Fireball")).toBeNull();
    expect(screen.getByLabelText("Quantity of Shield")).toBeInTheDocument();
  });

  it("deals a card chosen and then hidden by the search, and counts what is chosen", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    const quantity = await screen.findByLabelText("Quantity of Fireball");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "2");
    await userEvent.click(screen.getByRole("checkbox", { name: /Used/ }));
    expect(screen.getByRole("status")).toHaveTextContent(/3/);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search cards" }), "shield");
    expect(screen.queryByLabelText("Quantity of Fireball")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Pick" }));
    await waitFor(() =>
      expect(sa_pickCards.mock.calls[0]?.arguments[1]).toMatchObject({
        deckCards: [{ idDeckCard: 5, quantity: 2 }],
        fromDiscard: [77],
      }),
    );
  });

  it("shows the deck's groups under headings, with Filter and Ungroup", async () => {
    sa_getPickList.mock.mockImplementation(async () => ({
      deck: { ...home, order: { ...order, groupBy: ["property:school"] } },
      deckCards: [
        {
          deckCard: deckCard({ id: 5, title: "Fireball", properties: { school: "Evocation" } }),
          left: 4,
          searchText: "Fireball Evocation",
        },
        {
          deckCard: deckCard({ id: 6, title: "Shield", properties: { school: "Abjuration" } }),
          left: 3,
          searchText: "Shield Abjuration",
        },
      ],
      discard: [],
    }));
    try {
      renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
      const cards = await screen.findByRole("group", { name: "Cards in the deck" });
      const headed = () =>
        within(cards)
          .queryAllByRole("group")
          .map((group) => group.getAttribute("aria-label"));
      expect(headed()).toEqual(["Abjuration", "Evocation"]);

      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /^Filter/ }));
      await user.click(await screen.findByRole("checkbox", { name: /^Abjuration/ }));
      await waitFor(() => expect(headed()).toEqual(["Evocation"]));
      expect(screen.queryByLabelText("Quantity of Shield")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Ungroup" }));
      await waitFor(() => expect(headed()).toEqual([]));
      expect(screen.getByLabelText("Quantity of Fireball")).toBeInTheDocument();
    } finally {
      sa_getPickList.mock.restore();
    }
  });

  it("lists the hand's decks first, then the story's others", async () => {
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    await screen.findByLabelText("Quantity of Fireball");
    expect(sa_listDecks.mock.calls.at(-1)?.arguments).toEqual([{ idStory: 3 }]);
    const options = screen
      .getAllByRole("option")
      .map((o) => o.textContent)
      .filter((t) => t === "Abilities" || t === "Loot");
    expect(options).toEqual(["Abilities", "Loot"]);
  });

  it("shows a refusal in the dialog", async () => {
    sa_pickCards.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "Not enough left.",
    }));
    renderPick(<PickDialog hand={hand} onPicked={() => {}} onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("checkbox", { name: /Used/ }));
    await userEvent.click(screen.getByRole("button", { name: "Pick" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Not enough left.");
  });

  describe("a hand with no deck", () => {
    const bare: Hand = { ...hand, idDeck: null, decks: [] };

    it("says so when the story has no deck", async () => {
      sa_listDecks.mock.mockImplementationOnce(async () => []);
      renderPick(<PickDialog hand={bare} onPicked={() => {}} onClose={() => {}} />);
      await screen.findByText("This story has no decks yet.");
      expect(screen.queryByText("Loading the deck...")).toBeNull();
    });

    it("says so when the decks could not be listed", async () => {
      sa_listDecks.mock.mockImplementationOnce(async () => {
        throw new Error("down");
      });
      renderPick(<PickDialog hand={bare} onPicked={() => {}} onClose={() => {}} />);
      await screen.findByText("The decks could not be listed. Try again.");
      expect(screen.queryByText("Loading the deck...")).toBeNull();
    });
  });
});
