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

const hand = (over: Partial<Hand> = {}): Hand => ({
  idHand: 10,
  idStory: 3,
  owner: { idElement: 4 },
  name: "Gear",
  layout: "character",
  state: null,
  idDeck: 1,
  slots: ["Head", "Body", "Off hand"],
  cards: [
    card({ idCard: 21, id: 1, title: "Helm", slot: "Head" }),
    card({ idCard: 22, id: 2, title: "Sword" }),
    card({ idCard: 23, id: 3, title: "Shield", slot: "Gone" }),
  ],
  decks: [home],
  canEdit: true,
  ...over,
});

const ok = (h: Hand) => ({ ok: true as const, hand: h });
const sa_setCardSlot = mock.fn(
  async (_id: number, _slot: string | null): Promise<unknown> => ok(hand()),
);
const sa_listDecks = mock.fn(async (_owner: unknown) => [] as Deck[]);
const any = mock.fn(async () => ok(hand()));

let HandView: typeof import("./hand-view").HandView;

describe("Equipment layout", () => {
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
        sa_setCardSelected: any,
        sa_stepTrack: any,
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

  beforeEach(() => sa_setCardSlot.mock.resetCalls());
  afterEach(() => mock.restoreAll());

  const renderHand = (h: Hand) =>
    renderWithProviders(
      <HandView
        hand={h}
        idStory={3}
        onChanged={() => {}}
        onDeleted={() => {}}
      />,
    );
  const group = (name: string) => screen.getByRole("group", { name });

  it("shows a row per slot in order, a blank one reading Empty", () => {
    renderHand(hand());
    const rows = ["Head", "Body", "Off hand"].map(group);
    expect(
      rows[0].compareDocumentPosition(rows[1]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      rows[1].compareDocumentPosition(rows[2]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(rows[0]).getByRole("group", { name: "Helm" })).toBeDefined();
    expect(within(rows[1]).getByText("Empty")).toBeDefined();
    expect(within(rows[2]).getByText("Empty")).toBeDefined();
  });

  it("shows every slot as Empty in a hand with no cards", () => {
    renderHand(hand({ cards: [] }));
    for (const name of ["Head", "Body", "Off hand"])
      expect(within(group(name)).getByText("Empty")).toBeDefined();
  });

  it("unequips a card from its slot", async () => {
    renderHand(hand());
    await userEvent.click(
      within(group("Helm")).getByRole("button", { name: "Unequip" }),
    );
    await waitFor(() =>
      expect(sa_setCardSlot.mock.calls[0].arguments).toEqual([21, null]),
    );
  });

  it("lists cards in no slot, or in one the hand lacks, under Not equipped", () => {
    renderHand(hand());
    const heading = screen.getByRole("heading", { name: "Not equipped" });
    for (const title of ["Sword", "Shield"]) {
      expect(
        heading.compareDocumentPosition(group(title)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(group(title)).getByLabelText("Equip in…")).toBeDefined();
    }
  });

  it("equips a card into the chosen slot", async () => {
    renderHand(hand());
    await userEvent.selectOptions(
      within(group("Sword")).getByLabelText("Equip in…"),
      "Body",
    );
    await waitFor(() =>
      expect(sa_setCardSlot.mock.calls[0].arguments).toEqual([22, "Body"]),
    );
  });

  it("shows no Equip in… and no Unequip when the hand cannot be changed", () => {
    renderHand(hand({ canEdit: false }));
    expect(screen.queryByLabelText("Equip in…")).toBeNull();
    expect(screen.queryByRole("button", { name: "Unequip" })).toBeNull();
    expect(
      within(group("Head")).getByRole("group", { name: "Helm" }),
    ).toBeDefined();
  });
});
