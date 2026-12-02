import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { Hand } from "./actions";
import type { HandDeck } from "@/lib/hands";
import type { Deck } from "@/components/decks/actions";

const order = {
  sortByTags: false,
  sortTags: [],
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

const sa_listHands = mock.fn(async (_owner: unknown): Promise<Hand[] | null> => []);
const sa_saveHand = mock.fn(async (_input: unknown): Promise<unknown> => ({
  ok: true,
  hand: hand(),
}));
const none = async () => ({ ok: true as const, hand: hand() });
const sa_listDecks = mock.fn(async (_owner: unknown) => [] as Deck[]);
const sa_listHandTemplateChoices = mock.fn(async (_owner: unknown) => [
  {
    idDeck: 1,
    deckName: "Abilities",
    templates: [{ idHandTemplate: 21, name: "Spells", layout: "grid" as const, startingDraw: 0 }],
  },
]);
const sa_addHandFromTemplate = mock.fn(async (_owner: unknown, _id: number): Promise<unknown> => ({
  ok: true,
  hand: hand({ idHand: 13, name: "Spells", template: { idHandTemplate: 21, name: "Spells" } }),
  drawn: 0,
  short: 0,
}));

const sa_heldStatBlocks = mock.fn(
  async (_owner: unknown, _from: unknown): Promise<string[] | null> => [],
);

let HandsSection: typeof import("./hands-section").HandsSection;

describe("HandsSection", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_listHands,
        sa_saveHand,
        sa_deleteHand: async () => ({ ok: true }),
        sa_setHandState: none,
        sa_drawCards: none,
        sa_getPickList: none,
        sa_pickCards: none,
        sa_spendCard: none,
        sa_discardCard: none,
        sa_returnCard: none,
        sa_setCardTapped: none,
        sa_setCardCounter: none,
        sa_untapHand: none,
        sa_setCardSelected: none,
        sa_stepTrack: none,
        sa_setCardSlot: none,
        sa_listHandTemplateChoices,
        sa_addHandFromTemplate,
      },
    });
    mock.module("./roll-actions", {
      namedExports: { sa_rollCard: async () => ({ ok: true }), sa_heldStatBlocks },
    });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks },
    });
    ({ HandsSection } = await import("./hands-section"));
  });

  beforeEach(() => {
    sa_listHands.mock.resetCalls();
    sa_saveHand.mock.resetCalls();
    sa_heldStatBlocks.mock.resetCalls();
  });

  function show(props: Partial<React.ComponentProps<typeof HandsSection>> = {}) {
    return renderWithProviders(
      <HandsSection
        idStory={3}
        owner={{ idElement: 4 }}
        heading="Hands"
        headingLevel={2}
        {...props}
      />,
    );
  }

  it("lists each hand the owner has", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => [
      hand({ idHand: 10, name: "Spell hand" }),
      hand({ idHand: 11, name: "Loot hand" }),
    ]);
    show();
    expect(await screen.findByText("Spell hand")).toBeTruthy();
    expect(screen.getByText("Loot hand")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Hands", level: 2 })).toBeTruthy();
    expect(sa_listHands.mock.calls[0].arguments[0]).toEqual({ idElement: 4 });
  });

  it("says so when there are none, and New hand adds the saved one", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => []);
    sa_saveHand.mock.mockImplementationOnce(async () => ({
      ok: true,
      hand: hand({ idHand: 12, name: "Fresh hand" }),
    }));
    show();
    expect(await screen.findByText("No hands yet.")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New hand" }));
    await user.type(await screen.findByLabelText("Name"), "Fresh hand");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("group", { name: "Fresh hand" })).toBeTruthy();
    expect(screen.queryByText("No hands yet.")).toBeNull();
  });

  it("offers no New hand when the hands cannot be changed", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => [
      hand({ name: "Locked hand", canEdit: false }),
    ]);
    show();
    expect(await screen.findByText("Locked hand")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New hand" })).toBeNull();
  });

  it("offers no New hand for an empty owner that cannot take one", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => []);
    show({ canAdd: false });
    expect(await screen.findByText("No hands yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New hand" })).toBeNull();
  });

  it("shows nothing when the hands cannot be read", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => null);
    show();
    await waitFor(() => expect(sa_listHands.mock.callCount()).toBe(1));
    expect(screen.queryByText("Hands")).toBeNull();
  });

  it("asks what the holder carries, from the section's link, and says what a deck needs", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => [
      hand({
        decks: [
          {
            ...home,
            statBlockNeeds: [
              { idSystem: 1, group: "stats" },
              { idSystem: 1, group: "attack" },
            ],
          },
        ],
      }),
    ]);
    sa_heldStatBlocks.mock.mockImplementationOnce(async () => ["stats"]);
    show({ rollFrom: { idSceneElement: 9 } });
    expect(await screen.findByText("Needs: attack")).toBeTruthy();
    expect(sa_heldStatBlocks.mock.calls[0].arguments).toEqual([
      { idElement: 4 },
      { idSceneElement: 9 },
    ]);
  });

  it("shows no note when what the holder carries cannot be read", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => [
      hand({
        decks: [{ ...home, statBlockNeeds: [{ idSystem: 1, group: "stats" }] }],
      }),
    ]);
    sa_heldStatBlocks.mock.mockImplementationOnce(async () => {
      throw new Error("nope");
    });
    show();
    expect(await screen.findByText("Spell hand")).toBeTruthy();
    await waitFor(() => expect(sa_heldStatBlocks.mock.callCount()).toBe(1));
    expect(screen.queryByText(/Needs:/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an element is offered From template; a scene element is not", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => []);
    const { unmount } = show();
    expect(await screen.findByRole("button", { name: "From template" })).toBeTruthy();
    unmount();

    sa_listHands.mock.mockImplementationOnce(async () => []);
    show({ owner: { idSceneElement: 9 } });
    expect(await screen.findByRole("button", { name: "New hand" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "From template" })).toBeNull();
  });

  it("a hand made from a template joins the list", async () => {
    sa_listHands.mock.mockImplementationOnce(async () => []);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "From template" }));
    await user.click(await screen.findByRole("button", { name: /^Spells/ }));
    expect(await screen.findByRole("group", { name: "Spells" })).toBeTruthy();
    expect(sa_addHandFromTemplate.mock.calls[0].arguments).toEqual([{ idElement: 4 }, 21]);
  });
});
