import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { toaster } from "@/components/ui/toaster";
import type { Hand, HandCard } from "./actions";
import type { HandDeck } from "@/lib/hands";
import type { Deck } from "@/components/decks/actions";

const order = {
  groupBy: [],
  sortColumn: "title" as const,
  sortDescending: false,
};

const home: HandDeck = {
  idDeck: 1,
  name: "Abilities",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order,
};
const other: HandDeck = { ...home, idDeck: 2, name: "Loot" };

const card = (over: Partial<HandCard> = {}): HandCard => ({
  idCard: 1,
  isTapped: false,
  counter: null,
  isSelected: false,
  slot: null,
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

const hand = (over: Partial<Hand> = {}): Hand => ({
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
  ...over,
});

const ok = (h: Hand) => ({ ok: true as const, hand: h });

const sa_deleteHand = mock.fn(async (_id: number) => ({ ok: true as const }));
const sa_saveHand = mock.fn(async (_input: unknown): Promise<unknown> => ({
  ok: true,
  hand: hand(),
}));
const sa_setHandState = mock.fn(async (_id: number, _state: "open" | "closed"): Promise<unknown> =>
  ok(hand()),
);
const sa_drawCards = mock.fn(
  async (_id: number, _input: { count: number; tag: string | null }): Promise<unknown> => ({
    ...ok(hand()),
    drawn: 3,
    short: 0,
  }),
);
const sa_getPickList = mock.fn(async (_id: number, _idDeck: number): Promise<unknown> => ({
  deck: home,
  deckCards: [{ deckCard: card({ id: 7, tags: ["fire", "arcane"] }), left: 2 }],
  discard: [],
}));
const sa_pickCards = mock.fn(async (_id: number, _i: unknown) => ok(hand()));
const sa_spendCard = mock.fn(async (_id: number) => ok(hand()));
const sa_discardCard = mock.fn(async (_id: number) => ok(hand()));
const sa_returnCard = mock.fn(async (_id: number) => ok(hand()));
const sa_setCardTapped = mock.fn(async (_id: number, _tapped: boolean): Promise<unknown> =>
  ok(hand()),
);
const sa_setCardCounter = mock.fn(async (_id: number, _value: number): Promise<unknown> =>
  ok(hand()),
);
const sa_untapHand = mock.fn(async (_id: number) => ok(hand()));
const sa_listDecks = mock.fn(async (_owner: unknown) => [] as Deck[]);

let HandView: typeof import("./hand-view").HandView;

describe("HandView", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_deleteHand,
        sa_saveHand,
        sa_setHandState,
        sa_drawCards,
        sa_getPickList,
        sa_pickCards,
        sa_spendCard,
        sa_discardCard,
        sa_returnCard,
        sa_setCardTapped,
        sa_setCardCounter,
        sa_untapHand,
        sa_setCardSelected: async () => ({ ok: true, hand: hand() }),
        sa_stepTrack: async () => ({ ok: true, hand: hand() }),
        sa_setCardSlot: async () => ({ ok: true, hand: hand() }),
      },
    });
    mock.module("./roll-actions", {
      namedExports: { sa_rollCard: async () => ({ ok: true }), sa_heldStatBlocks: async () => [] },
    });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks },
    });
    ({ HandView } = await import("./hand-view"));
  });

  beforeEach(() => {
    for (const fn of [
      sa_saveHand,
      sa_setHandState,
      sa_drawCards,
      sa_setCardTapped,
      sa_setCardCounter,
      sa_spendCard,
      sa_untapHand,
    ]) {
      fn.mock.resetCalls();
    }
  });

  const toasts: string[] = [];
  beforeEach(() => {
    toasts.length = 0;
    mock.method(toaster, "create", (options: { title?: unknown }) => {
      toasts.push(String(options.title));
      return "id";
    });
  });
  afterEach(() => mock.restoreAll());

  const renderHand = (h: Hand, onChanged = mock.fn((_h: Hand) => {})) => {
    renderWithProviders(
      <HandView hand={h} idStory={3} onChanged={onChanged} onDeleted={() => {}} />,
    );
    return onChanged;
  };

  it("renders a card per dealt copy, home deck first, other decks headed", () => {
    renderHand(
      hand({
        decks: [home, other],
        cards: [
          card({ idCard: 1, idDeck: 2, title: "Sword" }),
          card({ idCard: 2, idDeck: 1, title: "Alpha" }),
          card({ idCard: 3, idDeck: 1, title: "Alpha" }),
        ],
      }),
    );
    expect(screen.getAllByText("Alpha")).toHaveLength(2);
    expect(screen.getByText("Sword")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Loot" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Abilities" })).toBeNull();
    const titles = screen.getAllByText(/^(Alpha|Sword)$/).map((e) => e.textContent);
    expect(titles).toEqual(["Alpha", "Alpha", "Sword"]);
  });

  it("shows a deck's cards under its group headings, in order, and no headings without groupings", () => {
    const grouped: HandDeck = {
      ...home,
      order: { ...home.order, groupBy: ["property:level"] },
    };
    renderHand(
      hand({
        decks: [grouped, other],
        cards: [
          card({ idCard: 1, idDeck: 1, title: "Fireball", properties: { level: 3 } }),
          card({ idCard: 2, idDeck: 1, title: "Sleep", properties: { level: 1 } }),
          card({ idCard: 3, idDeck: 2, title: "Sword" }),
        ],
      }),
    );
    const headed = screen
      .getAllByRole("group")
      .map((group) => group.getAttribute("aria-label"))
      .filter((label) => label?.startsWith("Level"));
    expect(headed).toEqual(["Level 1", "Level 3"]);
    const first = screen.getByRole("group", { name: "Level 1" });
    expect(within(first).getByRole("group", { name: "Sleep" })).toBeInTheDocument();
    // Loot has no groupings: its card sits under the deck's name alone.
    expect(
      screen.getByRole("group", { name: "Sword" }).parentElement?.closest("[aria-label^='Level']"),
    ).toBeNull();
  });

  it("Tap calls sa_setCardTapped and redraws from the returned hand", async () => {
    const tapped = hand({
      cards: [card({ idCard: 5, kind: "TAPPABLE", isTapped: true })],
    });
    sa_setCardTapped.mock.mockImplementationOnce(async () => ok(tapped));
    const onChanged = renderHand(hand({ cards: [card({ idCard: 5, kind: "TAPPABLE" })] }));
    await userEvent.click(screen.getByRole("button", { name: "Tap" }));
    await waitFor(() => expect(sa_setCardTapped.mock.calls[0].arguments).toEqual([5, true]));
    await waitFor(() => expect(onChanged.mock.calls[0].arguments[0]).toBe(tapped));
  });

  it("shows a tapped card turned with a Tapped badge and an Untap button", () => {
    renderHand(
      hand({
        cards: [card({ idCard: 5, kind: "TAPPABLE", isTapped: true })],
      }),
    );
    expect(screen.getByText("Tapped")).toBeDefined();
    expect(screen.getByRole("button", { name: "Untap" })).toBeDefined();
    expect(screen.getByTestId("card-5").style.transform).toBe("rotate(90deg)");
  });

  it("shows Spend but no Tap on a Spendable card", () => {
    renderHand(hand({ cards: [card({ kind: "SPENDABLE" })] }));
    expect(screen.getByRole("button", { name: "Spend" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Tap" })).toBeNull();
  });

  it("shows an inline refusal under the card", async () => {
    sa_spendCard.mock.mockImplementationOnce(
      async () =>
        ({
          ok: false as const,
          error: "Nothing to spend.",
        }) as never,
    );
    renderHand(hand({ cards: [card({ kind: "SPENDABLE" })] }));
    await userEvent.click(screen.getByRole("button", { name: "Spend" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Nothing to spend.");
  });

  it("stops the counter buttons at 0 and at the max", async () => {
    renderHand(
      hand({
        cards: [
          card({ idCard: 1, counterMax: 3, counter: 0, title: "Low" }),
          card({ idCard: 2, counterMax: 3, counter: 3, title: "High" }),
        ],
      }),
    );
    const high = within(screen.getByRole("group", { name: "High" }));
    const low = within(screen.getByRole("group", { name: "Low" }));
    expect(high.getByRole("button", { name: "Lower High's counter" })).toBeEnabled();
    expect(high.getByRole("button", { name: "Raise High's counter" })).toBeDisabled();
    expect(low.getByRole("button", { name: "Lower Low's counter" })).toBeDisabled();
    expect(low.getByRole("button", { name: "Raise Low's counter" })).toBeEnabled();
    expect(screen.getByText("0/3")).toBeDefined();
    await userEvent.click(low.getByRole("button", { name: "Raise Low's counter" }));
    await waitFor(() => expect(sa_setCardCounter.mock.calls[0].arguments).toEqual([1, 1]));
  });

  it("a closed Stack shows only the newest card and the count; opening asks the server", async () => {
    const opened = hand({ layout: "stack", state: "open" });
    sa_setHandState.mock.mockImplementationOnce(async () => ok(opened));
    const onChanged = renderHand(
      hand({
        layout: "stack",
        state: "closed",
        cards: [
          card({ idCard: 1, title: "Old" }),
          card({ idCard: 2, title: "Mid" }),
          card({ idCard: 3, title: "New" }),
        ],
      }),
    );
    expect(screen.getByText("New")).toBeDefined();
    expect(screen.queryByText("Old")).toBeNull();
    expect(screen.getByText("3 cards")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Open stack" }));
    await waitFor(() => expect(sa_setHandState.mock.calls[0].arguments).toEqual([10, "open"]));
    await waitFor(() => expect(onChanged.mock.calls[0].arguments[0]).toBe(opened));
  });

  it("a read-only closed Stack can still be opened, without saving it", async () => {
    renderHand(
      hand({
        layout: "stack",
        state: "closed",
        canEdit: false,
        cards: [card({ idCard: 1, title: "Old" }), card({ idCard: 3, title: "New" })],
      }),
    );
    expect(screen.queryByText("Old")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open stack" }));
    expect(screen.getByText("Old")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Close stack" }));
    expect(screen.queryByText("Old")).toBeNull();
    expect(sa_setHandState.mock.calls).toHaveLength(0);
  });

  it("shows no buttons that change the hand when the viewer cannot edit", () => {
    renderHand(
      hand({
        canEdit: false,
        cards: [card({ kind: "TAPPABLE", isTapped: true, counterMax: 2, counter: 1 })],
      }),
    );
    expect(screen.getByText("Alpha")).toBeDefined();
    // Only the Grid's own view of its cards, which changes nothing.
    expect(
      screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Show the titles only"]);
    expect(screen.queryByRole("textbox", { name: "Hand name" })).toBeNull();
  });

  it("folds a Grid hand's cards to their titles under their headings, each with its card a press away, and opens them again", async () => {
    const grouped: HandDeck = { ...home, order: { ...home.order, groupBy: ["property:level"] } };
    renderHand(
      hand({
        decks: [grouped],
        cards: [
          card({ idCard: 1, title: "Fireball", properties: { level: 3 } }),
          card({ idCard: 2, title: "Sleep", properties: { level: 1 }, kind: "TAPPABLE" }),
        ],
      }),
    );
    expect(screen.getByRole("group", { name: "Fireball" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the titles only" }));
    // The cards and their buttons go; the titles stay, under the same headings.
    expect(screen.queryByRole("group", { name: "Fireball" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    const titles = screen
      .getAllByRole("group")
      .filter((group) => /level/i.test(group.getAttribute("aria-label") ?? ""));
    expect(titles.map((group) => within(group).getByText(/Fireball|Sleep/).textContent)).toEqual([
      "Sleep",
      "Fireball",
    ]);
    // Each title's info button shows its card.
    await userEvent.click(screen.getByRole("button", { name: "Preview Fireball" }));
    expect(await screen.findByRole("dialog", { name: "Fireball" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Show the cards" }));
    expect(screen.getByRole("group", { name: "Fireball" })).toBeInTheDocument();
  });

  it("opens a Grid hand on its titles where asked, its cards a press away", async () => {
    renderWithProviders(
      <HandView
        hand={hand({ cards: [card({ title: "Fireball" })] })}
        idStory={3}
        onChanged={() => {}}
        onDeleted={() => {}}
        startTitlesOnly
      />,
    );
    expect(screen.queryByRole("group", { name: "Fireball" })).toBeNull();
    expect(screen.getByRole("button", { name: "Preview Fireball" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the cards" }));
    expect(screen.getByRole("group", { name: "Fireball" })).toBeInTheDocument();
  });

  it("renames a hand in place, keeping its other settings", async () => {
    const onChanged = renderHand(hand({ cards: [card()] }));
    sa_saveHand.mock.mockImplementationOnce(async () =>
      ok(hand({ name: "Spells", cards: [card()] })),
    );
    await userEvent.click(screen.getByText("Spell hand"));
    const input = screen.getByRole("textbox", { name: "Hand name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Spells{Enter}");
    await waitFor(() => expect(sa_saveHand.mock.callCount()).toBe(1));
    expect(sa_saveHand.mock.calls[0].arguments[0]).toMatchObject({
      idHand: 10,
      name: "Spells",
      layout: "grid",
      idDeck: 1,
      slots: [],
    });
    await waitFor(() => expect(onChanged.mock.callCount()).toBe(1));
    expect(onChanged.mock.calls[0].arguments[0].name).toBe("Spells");
  });

  it("offers no renaming for a hand that follows a hand template", async () => {
    renderHand(
      hand({
        cards: [card()],
        template: { idHandTemplate: 21, name: "Spells", layout: "grid" },
      }),
    );
    await userEvent.click(screen.getByText("Spell hand"));
    expect(screen.queryByRole("textbox", { name: "Hand name" })).toBeNull();
  });

  it("Draw sends the count and toasts when the deck ran short", async () => {
    sa_drawCards.mock.mockImplementationOnce(async () => ({
      ...ok(hand()),
      drawn: 1,
      short: 2,
    }));
    renderHand(hand());
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    const count = within(dialog).getByLabelText("How many");
    await userEvent.clear(count);
    await userEvent.type(count, "3");
    await userEvent.click(within(dialog).getByRole("button", { name: "Draw" }));
    await waitFor(() =>
      expect(sa_drawCards.mock.calls[0].arguments).toEqual([
        10,
        { count: 3, tag: null, idDeck: 1 },
      ]),
    );
    await waitFor(() => expect(toasts).toEqual(["Drew 1 of 3: the deck ran out."]));
  });

  it("Draw blames the tag, not the deck, when a tag was chosen", async () => {
    sa_drawCards.mock.mockImplementationOnce(async () => ({
      ...ok(hand()),
      drawn: 1,
      short: 2,
    }));
    renderHand(hand());
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "fire" });
    await userEvent.selectOptions(within(dialog).getByLabelText("Tag"), "fire");
    await userEvent.click(within(dialog).getByRole("button", { name: "Draw" }));
    await waitFor(() => expect(toasts).toEqual(["Drew 1 of 3: no more cards with that tag."]));
  });

  it("Draw offers the home deck's tags", async () => {
    renderHand(hand());
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "fire" });
    await userEvent.selectOptions(within(dialog).getByLabelText("Tag"), "fire");
    await userEvent.click(within(dialog).getByRole("button", { name: "Draw" }));
    await waitFor(() =>
      expect(sa_drawCards.mock.calls[0].arguments).toEqual([
        10,
        { count: 1, tag: "fire", idDeck: 1 },
      ]),
    );
    await waitFor(() => expect(toasts).toEqual(["Drew 3 cards."]));
  });

  it("Draw takes from another of the story's decks, with that deck's tags", async () => {
    // The story's decks as sa_listDecks has them: the hand's own and one more.
    sa_listDecks.mock.mockImplementationOnce(async () => [
      { idDeck: 1, name: "Abilities" } as Deck,
      { idDeck: 5, name: "Armory" } as Deck,
    ]);
    sa_getPickList.mock.mockImplementation(async (_id: number, idDeck: number) => ({
      deck: idDeck === 5 ? { ...home, idDeck: 5, name: "Armory" } : home,
      deckCards: [
        {
          deckCard: card({ id: idDeck === 5 ? 9 : 7, tags: idDeck === 5 ? ["blade"] : ["fire"] }),
          left: 2,
        },
      ],
      discard: [],
    }));
    renderHand(hand());
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    const deck = within(dialog).getByLabelText("Deck");
    // The home deck to begin with, its tags offered.
    expect(deck).toHaveValue("1");
    await within(dialog).findByRole("option", { name: "fire" });
    await userEvent.selectOptions(within(dialog).getByLabelText("Tag"), "fire");

    await within(dialog).findByRole("option", { name: "Armory" });
    await userEvent.selectOptions(deck, "5");
    // Its own tags, and the tag back to Any.
    await within(dialog).findByRole("option", { name: "blade" });
    expect(within(dialog).queryByRole("option", { name: "fire" })).toBeNull();
    expect(within(dialog).getByLabelText("Tag")).toHaveValue("");
    await userEvent.click(within(dialog).getByRole("button", { name: "Draw" }));
    await waitFor(() =>
      expect(sa_drawCards.mock.calls[0].arguments).toEqual([
        10,
        { count: 1, tag: null, idDeck: 5 },
      ]),
    );
  });

  it("offers Draw without a home deck, from the story's first deck", async () => {
    sa_listDecks.mock.mockImplementationOnce(async () => [{ idDeck: 5, name: "Armory" } as Deck]);
    renderHand(hand({ idDeck: null, decks: [], cards: [card()] }));
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByLabelText("Deck")).toHaveValue("5"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Draw" }));
    await waitFor(() =>
      expect(sa_drawCards.mock.calls[0].arguments).toEqual([
        10,
        { count: 1, tag: null, idDeck: 5 },
      ]),
    );
  });

  it("says when the story has no deck to draw from", async () => {
    renderHand(hand({ idDeck: null, decks: [], cards: [card()] }));
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("This story has no decks yet.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Draw" })).toBeDisabled();
  });

  it("shows Untap all only when a card is tapped", () => {
    renderHand(hand({ cards: [card()] }));
    expect(screen.queryByRole("button", { name: "Untap all" })).toBeNull();
  });

  it("Untap all calls sa_untapHand", async () => {
    renderHand(hand({ cards: [card({ kind: "TAPPABLE", isTapped: true })] }));
    await userEvent.click(screen.getByRole("button", { name: "Untap all" }));
    await waitFor(() => expect(sa_untapHand.mock.calls[0].arguments).toEqual([10]));
  });

  describe("card rolls and needs", () => {
    const rolled = card({
      idCard: 7,
      title: "Fireball",
      rolls: [{ label: "Damage", dice: "2d6", stat: "stats.str" }],
    });

    it("gives a card a die per roll inside its group, editor or not", () => {
      for (const canEdit of [true, false]) {
        const { unmount } = renderWithProviders(
          <HandView
            hand={hand({ cards: [rolled], canEdit })}
            idStory={3}
            rollFrom={{}}
            onChanged={() => {}}
            onDeleted={() => {}}
          />,
        );
        expect(
          within(screen.getByRole("group", { name: "Fireball" })).getByRole("button", {
            name: "Roll Damage",
          }),
        ).toBeDefined();
        unmount();
      }
    });

    it("lists the rolls as text when the hand has no link to roll from", () => {
      renderHand(hand({ cards: [rolled] }));
      const group = within(screen.getByRole("group", { name: "Fireball" }));
      expect(group.getByText("Damage: 2d6 + stats.str")).toBeDefined();
      expect(group.queryByRole("button", { name: "Roll Damage" })).toBeNull();
    });

    const needy = hand({
      decks: [
        {
          ...home,
          statBlockNeeds: [
            { idSystem: 1, group: "stats" },
            { idSystem: 1, group: "attack" },
          ],
        },
      ],
    });
    const renderCarried = (carried?: string[]) =>
      renderWithProviders(
        <HandView
          hand={needy}
          idStory={3}
          carried={carried}
          onChanged={() => {}}
          onDeleted={() => {}}
        />,
      );

    it("says which needed stat blocks the holder lacks", () => {
      renderCarried(["stats"]);
      expect(screen.getByText("Needs: attack")).toBeDefined();
    });

    it("says nothing when all are carried or it is not known", () => {
      const { unmount } = renderCarried(["stats", "attack"]);
      expect(screen.queryByText(/Needs:/)).toBeNull();
      unmount();
      renderCarried(undefined);
      expect(screen.queryByText(/Needs:/)).toBeNull();
    });
  });
});
