import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { Hand, HandCard } from "./actions";
import type { HandDeck } from "@/lib/hands";
import type { Deck } from "@/components/decks/actions";

const home: HandDeck = {
  idDeck: 1,
  name: "Abilities",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: {
    sortByTags: false,
    sortTags: [],
    sortColumn: "title" as const,
    sortDescending: false,
  },
};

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

const A = (over: Partial<HandCard> = {}) =>
  card({ idCard: 11, id: 1, title: "A", ...over });
const B = (over: Partial<HandCard> = {}) =>
  card({ idCard: 12, id: 2, title: "B", ...over });
const C = (over: Partial<HandCard> = {}) =>
  card({ idCard: 13, id: 3, title: "C", ...over });
const X = (over: Partial<HandCard> = {}) =>
  card({ idCard: 14, id: 4, title: "X", isSelectable: false, ...over });

const hand = (over: Partial<Hand> = {}): Hand => ({
  idHand: 10,
  idStory: 3,
  owner: { idElement: 4 },
  name: "Spell hand",
  layout: "select",
  state: null,
  idDeck: 1,
  slots: [],
  cards: [A(), B(), C(), X()],
  decks: [home],
  canEdit: true,
  ...over,
});

const ok = (h: Hand) => ({ ok: true as const, hand: h });

const sa_setCardSelected = mock.fn(
  async (_id: number, _selected: boolean): Promise<unknown> => ok(hand()),
);
const sa_stepTrack = mock.fn(
  async (_id: number, _delta: -1 | 1): Promise<unknown> => ok(hand()),
);
const sa_setCardSlot = mock.fn(
  async (_id: number, _slot: string | null): Promise<unknown> => ok(hand()),
);
const sa_listDecks = mock.fn(async (_owner: unknown) => [] as Deck[]);
const any = mock.fn(async () => ok(hand()));

let HandView: typeof import("./hand-view").HandView;

describe("Select, Track and Current effects layouts", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_deleteHand: any,
        sa_saveHand: any,
        sa_setHandState: any,
        sa_drawCards: any,
        sa_getPickList: any,
        sa_pickCards: any,
        sa_spendCard: any,
        sa_discardCard: any,
        sa_returnCard: any,
        sa_setCardTapped: any,
        sa_setCardCounter: any,
        sa_untapHand: any,
        sa_setCardSelected,
        sa_stepTrack,
        sa_setCardSlot,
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
    sa_setCardSelected.mock.resetCalls();
    sa_stepTrack.mock.resetCalls();
  });
  afterEach(() => mock.restoreAll());

  const renderHand = (h: Hand) => {
    renderWithProviders(
      <HandView
        hand={h}
        idStory={3}
        onChanged={() => {}}
        onDeleted={() => {}}
      />,
    );
  };
  const group = (name: string) => screen.getByRole("group", { name });

  describe("Select", () => {
    it("offers None and the selectable cards", () => {
      renderHand(hand());
      const select = screen.getByRole("combobox", { name: "Active card" });
      expect(
        within(select)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["None", "A", "B", "C"]);
    });

    it("choosing a card makes it active", async () => {
      renderHand(hand());
      await userEvent.selectOptions(
        screen.getByRole("combobox", { name: "Active card" }),
        "B",
      );
      await waitFor(() =>
        expect(sa_setCardSelected.mock.calls[0].arguments).toEqual([12, true]),
      );
    });

    it("disables the dropdown while a choice is being saved", async () => {
      let finish: (value: unknown) => void = () => {};
      sa_setCardSelected.mock.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      renderHand(hand());
      const select = screen.getByRole("combobox", { name: "Active card" });
      await userEvent.selectOptions(select, "B");
      await waitFor(() =>
        expect((select as HTMLSelectElement).disabled).toBe(true),
      );
      finish(ok(hand()));
      await waitFor(() =>
        expect((select as HTMLSelectElement).disabled).toBe(false),
      );
    });

    it("keeps showing the chosen card while it is being saved, and the saved one when refused", async () => {
      let finish: (value: unknown) => void = () => {};
      sa_setCardSelected.mock.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      renderHand(hand({ cards: [A({ isSelected: true }), B(), C(), X()] }));
      const select = screen.getByRole("combobox", {
        name: "Active card",
      }) as HTMLSelectElement;
      expect(select.value).toBe("11");
      await userEvent.selectOptions(select, "B");
      await waitFor(() => expect(select.disabled).toBe(true));
      expect(select.value).toBe("12");
      finish({ ok: false, error: "No." });
      await waitFor(() => expect(select.disabled).toBe(false));
      expect(select.value).toBe("11");
    });

    it("shows the active card in full with Active, and None turns it off", async () => {
      renderHand(hand({ cards: [A(), B({ isSelected: true }), C(), X()] }));
      expect(within(group("B")).getByText("Active")).toBeDefined();
      expect(screen.queryByRole("group", { name: "A" })).toBeNull();
      await userEvent.selectOptions(
        screen.getByRole("combobox", { name: "Active card" }),
        "None",
      );
      await waitFor(() =>
        expect(sa_setCardSelected.mock.calls[0].arguments).toEqual([12, false]),
      );
    });

    it("lists a card that cannot be active under Other cards, with its buttons", () => {
      renderHand(hand());
      expect(
        screen.getByRole("heading", { name: "Other cards" }),
      ).toBeDefined();
      expect(
        within(group("X")).getByRole("button", { name: "Discard" }),
      ).toBeDefined();
    });

    it("says so when no card can be active", () => {
      renderHand(hand({ cards: [X()] }));
      expect(
        screen.getByText("No selectable cards in this hand."),
      ).toBeDefined();
      expect(group("X")).toBeDefined();
    });

    it("lets a reader browse without saving", async () => {
      renderHand(
        hand({
          canEdit: false,
          cards: [A({ isSelected: true }), B(), C(), X()],
        }),
      );
      const select = screen.getByRole("combobox", { name: "Active card" });
      expect((select as HTMLSelectElement).value).not.toBe("");
      expect(within(group("A")).getByText("Active")).toBeDefined();
      await userEvent.selectOptions(select, "B");
      expect(group("B")).toBeDefined();
      expect(within(group("B")).queryByText("Active")).toBeNull();
      expect(sa_setCardSelected.mock.calls).toHaveLength(0);
    });
  });

  describe("Track", () => {
    const track = (over: Partial<Hand> = {}) =>
      hand({ layout: "track", ...over });

    it("shows the active card and its place, and Next steps on the server", async () => {
      renderHand(track({ cards: [A(), B({ isSelected: true }), C(), X()] }));
      expect(within(group("B")).getByText("Active")).toBeDefined();
      expect(screen.getByText("2 of 3")).toBeDefined();
      await userEvent.click(screen.getByRole("button", { name: "Next card" }));
      await waitFor(() =>
        expect(sa_stepTrack.mock.calls[0].arguments).toEqual([10, 1]),
      );
    });

    it("disables Previous at the start", () => {
      renderHand(track({ cards: [A({ isSelected: true }), B(), C(), X()] }));
      expect(
        (
          screen.getByRole("button", {
            name: "Previous card",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });

    it("says No active card. when none is active", () => {
      renderHand(track());
      expect(screen.getByText("No active card.")).toBeDefined();
      expect(screen.queryByText(/ of 3$/)).toBeNull();
    });

    it("lists the other cards", () => {
      renderHand(track());
      expect(
        within(group("X")).getByRole("button", { name: "Discard" }),
      ).toBeDefined();
    });

    it("lets a reader step a local view without saving", async () => {
      renderHand(
        track({
          canEdit: false,
          cards: [A(), B({ isSelected: true }), C(), X()],
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Next card" }));
      expect(group("C")).toBeDefined();
      expect(screen.getByText("3 of 3")).toBeDefined();
      expect(within(group("C")).queryByText("Active")).toBeNull();
      expect(sa_stepTrack.mock.calls).toHaveLength(0);
    });
  });

  describe("Current effects", () => {
    const current = (over: Partial<Hand> = {}) =>
      hand({ layout: "current", ...over });

    it("turns an active card off from its chip", async () => {
      renderHand(current({ cards: [A({ isSelected: true }), B(), C(), X()] }));
      await userEvent.click(screen.getByRole("button", { name: "Turn off A" }));
      await waitFor(() =>
        expect(sa_setCardSelected.mock.calls[0].arguments).toEqual([11, false]),
      );
    });

    it("opens Show all when none is active, and turns a card on inside its group", async () => {
      renderHand(current());
      expect(screen.getByRole("button", { name: "Hide all" })).toBeDefined();
      await userEvent.click(
        within(group("B")).getByRole("button", { name: "Turn on" }),
      );
      await waitFor(() =>
        expect(sa_setCardSelected.mock.calls[0].arguments).toEqual([12, true]),
      );
      const x = group("X");
      expect(within(x).queryByRole("button", { name: /Turn o/ })).toBeNull();
    });

    it("offers no toggle to a reader, who can still open Show all", async () => {
      renderHand(
        current({
          canEdit: false,
          cards: [A({ isSelected: true }), B(), C(), X()],
        }),
      );
      expect(screen.getByText("A")).toBeDefined();
      expect(screen.queryByRole("button", { name: /Turn o/ })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Show all" }));
      expect(group("B")).toBeDefined();
      expect(screen.queryByRole("button", { name: /Turn o/ })).toBeNull();
      expect(sa_setCardSelected.mock.calls).toHaveLength(0);
    });
  });
});
