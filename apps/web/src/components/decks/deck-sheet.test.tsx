import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { Deck, DeckCardData } from "@/components/decks/actions";
import type { DeckOwner } from "@/lib/deck-schemas";

const DESIGNS: DeckOwner = { design: true };
const STORY: DeckOwner = { idStory: 4 };

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: 5,
  owner: DESIGNS,
  name: "Basic D&D Spells",
  description: "Every spell a cleric or magic user can learn.",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: { groupBy: [], sortColumn: "title", sortDescending: false },
  version: 3,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 1,
  cardTypeCounts: [],
  canEdit: true,
  ...over,
});

const card = (over: Partial<DeckCardData> = {}): DeckCardData => ({
  id: 1,
  idDeck: 5,
  title: "Bless",
  description: "",
  kind: "STATIC",
  idCardType: null,
  cardTypeTitle: null,
  isSelectable: true,
  tags: ["level 1"],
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

// What the server holds: sa_getDeck answers it, and a save replaces its
// deck, or makes design 8 when there is none.
let held: { deck: Deck; cards: DeckCardData[]; cardTypes: [] } | null = null;
const sa_getDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => held);
const sa_saveDeck = mock.fn(async (input: { idDeck?: number; name: string }) => {
  const saved = deck({ idDeck: input.idDeck ?? 8, name: input.name, version: 4 });
  held = { deck: saved, cards: held?.cards ?? [], cardTypes: [] };
  return { ok: true as const, deck: saved };
});
const sa_getDeckPiles = mock.fn(async (_idStory: number, _idDeck: number) => ({
  inDeck: 7,
  inHands: 2,
  discard: 3,
}));
const sa_resetDeck = mock.fn(async (_idStory: number, _idDeck: number) => ({
  ok: true as const,
  piles: { inDeck: 12, inHands: 0, discard: 0 },
}));
const noop = async () => null;

const onChanged = mock.fn((_deck: Deck) => {});
const onClose = mock.fn(() => {});

let DeckSheet: typeof import("./deck-sheet").DeckSheet;
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;

describe("DeckSheet", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_getDeck,
        sa_saveDeck,
        sa_getDeckPiles,
        sa_listStatBlockChoices: async () => [],
        sa_searchCards: async () => [],
        sa_cardsOutOfCard: async () => 0,
        sa_deleteCard: noop,
        sa_moveCard: noop,
        sa_saveCard: noop,
        sa_listRollStats: async () => [],
        sa_shuffleDiscardIn: noop,
        sa_resetDeck,
      },
    });
    mock.module("./card-type-actions", {
      namedExports: {
        sa_listCardTypes: async () => [],
        sa_saveCardType: noop,
        sa_deleteCardType: noop,
      },
    });
    mock.module("./hand-template-actions", {
      namedExports: {
        sa_listHandTemplates: async () => [],
        sa_saveHandTemplate: noop,
        sa_deleteHandTemplate: noop,
      },
    });
    mock.module("./update-actions", {
      namedExports: {
        sa_getDeckUpdate: noop,
        sa_updateDeckFromDesign: noop,
        sa_replaceDeckFromDesign: noop,
      },
    });
    // The picture field talks to the uploads actions, which these tests are not about.
    mock.module("@/components/uploads/holder-pictures", {
      namedExports: { HolderPictures: () => <p>Pictures stub</p> },
    });
    // The card list keeps its view among the user's preferences.
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference: async () => ({ ok: true }) },
    });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ DeckSheet } = await import("./deck-sheet"));
  });

  beforeEach(() => {
    held = { deck: deck(), cards: [card()], cardTypes: [] };
    for (const fn of [sa_getDeck, sa_saveDeck, sa_getDeckPiles, sa_resetDeck, onChanged, onClose]) {
      fn.mock.resetCalls();
    }
  });

  afterEach(clearToasts);

  const renderSheet = (props: Partial<Parameters<typeof DeckSheet>[0]> = {}) =>
    renderWithProviders(
      <UserPreferencesProvider preferences={{}}>
        <DeckSheet
          owner={DESIGNS}
          deck={deck()}
          detailsOpen
          onChanged={onChanged}
          onClose={onClose}
          {...props}
        />
        <Toaster />
      </UserPreferencesProvider>,
    );

  /** What sits by the sheet's title: the deck's name, its info icon and its version. */
  const nameLine = (sheet: HTMLElement, name: string) =>
    within(within(sheet).getByRole("heading", { name }).parentElement as HTMLElement);

  /** The title in the first row of the cards' table. */
  async function firstCard() {
    const table = await screen.findByRole("table", { name: "Cards" });
    const [, body] = within(table).getAllByRole("rowgroup");
    const [first] = within(body).getAllByRole("row");
    return within(first).getAllByRole("cell")[0];
  }

  it("shows a design's name with its version, its sets behind an info icon, its details open and its cards under them", async () => {
    renderSheet({ inSets: ["Rules Cyclopedia"] });
    const user = userEvent.setup();

    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    const line = nameLine(sheet, "Basic D&D Spells");
    expect(line.getByText(/^v3 · edited/)).toBeVisible();
    await user.hover(line.getByRole("button", { name: "About this deck" }));
    await waitFor(() => expect(within(sheet).getByText(/Rules Cyclopedia/)).toBeVisible());
    // Reset deck is a story's deck's: a design is never dealt from.
    expect(within(sheet).queryByRole("button", { name: "Reset deck" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Deck Details" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(sheet).getByRole("textbox", { name: "Name" })).toHaveValue("Basic D&D Spells");
    expect(await firstCard()).toHaveTextContent("Bless");
    expect(sa_getDeck.mock.calls[0].arguments).toEqual([DESIGNS, 5]);
  });

  it("saves the details in place, reads the cards again and hands each to the list behind", async () => {
    renderSheet();
    await firstCard();
    const user = userEvent.setup();

    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Cleric spells");
    await user.click(screen.getByRole("button", { name: "Save details" }));

    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
      owner: DESIGNS,
      idDeck: 5,
      name: "Cleric spells",
    });
    expect(await screen.findByRole("dialog", { name: "Cleric spells" })).toBeInTheDocument();
    await waitFor(() => expect(sa_getDeck.mock.callCount()).toBe(2));
    expect(onChanged.mock.calls.map((call) => call.arguments[0].name)).toContain("Cleric spells");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Cleric spells");
    expect(onClose.mock.callCount()).toBe(0);
  });

  it("the Deck Details heading folds the card and opens it again, keeping what was typed", async () => {
    renderSheet();
    await firstCard();
    const user = userEvent.setup();

    await user.type(screen.getByRole("textbox", { name: "Name" }), " too");
    const details = screen.getByRole("button", { name: "Deck Details" });

    await user.click(details);
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument(),
    );
    expect(details).toHaveAttribute("aria-expanded", "false");

    await user.click(details);
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue(
      "Basic D&D Spells too",
    );
  });

  it("a new design has no cards until saved, then stays open on it and reads its cards", async () => {
    held = null;
    renderSheet({ deck: null });
    const user = userEvent.setup();

    await screen.findByRole("dialog", { name: "New deck" });
    expect(screen.queryByRole("table", { name: "Cards" })).toBeNull();
    expect(screen.queryByRole("button", { name: "About this deck" })).toBeNull();
    expect(sa_getDeck.mock.callCount()).toBe(0);

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Loot");
    await user.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByRole("dialog", { name: "Loot" })).toBeInTheDocument();
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({ owner: DESIGNS, name: "Loot" });
    expect(sa_saveDeck.mock.calls[0].arguments[0]).not.toHaveProperty("idDeck", 8);
    expect(onChanged.mock.calls[0].arguments[0]).toMatchObject({ idDeck: 8, name: "Loot" });
    await waitFor(() => expect(sa_getDeck.mock.calls[0]?.arguments).toEqual([DESIGNS, 8]));
    expect(onClose.mock.callCount()).toBe(0);
  });

  it("draws the actions it is given beside the name, with the deck as last read", async () => {
    renderSheet({
      actions: (shown) => <button type="button">{`Act on ${shown.name} v${shown.version}`}</button>,
    });
    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    expect(within(sheet).getByRole("button", { name: "Act on Basic D&D Spells v3" })).toBeVisible();
  });

  it("opens a story's deck with its details folded, its cards and piles under them", async () => {
    held = { deck: deck({ owner: STORY }), cards: [card()], cardTypes: [] };
    renderSheet({ owner: STORY, deck: deck({ owner: STORY }), detailsOpen: false });
    const user = userEvent.setup();

    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    const details = within(sheet).getByRole("button", { name: "Deck Details" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(within(sheet).queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(await firstCard()).toHaveTextContent("Bless");
    expect(sa_getDeck.mock.calls[0].arguments).toEqual([STORY, 5]);
    await waitFor(() => expect(sa_getDeckPiles.mock.calls[0]?.arguments).toEqual([4, 5]));
    // Its version by its name, and not again above its cards.
    expect(nameLine(sheet, "Basic D&D Spells").getByText(/^v3 · edited/)).toBeVisible();
    expect(within(sheet).getAllByText(/^v3 · edited/)).toHaveLength(1);
    expect(within(sheet).getByRole("button", { name: "Reset deck" })).toBeVisible();

    await user.click(details);
    expect(await within(sheet).findByRole("textbox", { name: "Name" })).toHaveValue(
      "Basic D&D Spells",
    );
  });

  it("has no details for a deck that cannot be changed", async () => {
    held = { deck: deck({ owner: STORY, canEdit: false }), cards: [card()], cardTypes: [] };
    renderSheet({ owner: STORY, deck: deck({ owner: STORY, canEdit: false }), detailsOpen: false });

    await firstCard();
    expect(screen.queryByRole("button", { name: "Deck Details" })).toBeNull();
  });

  it("says where a story's copy came from behind the info icon, and offers Update once its design has moved on", async () => {
    const copy = deck({
      owner: STORY,
      source: { idDeckDesign: 2, name: "Clerical magic", copiedVersion: 3, currentVersion: 5 },
    });
    held = { deck: copy, cards: [card()], cardTypes: [] };
    renderSheet({ owner: STORY, deck: copy, detailsOpen: false });
    const user = userEvent.setup();

    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    await firstCard();
    await user.hover(
      nameLine(sheet, "Basic D&D Spells").getByRole("button", { name: "About this deck" }),
    );
    await waitFor(() => expect(within(sheet).getByText(/Clerical magic v3/)).toBeVisible());

    await user.click(within(sheet).getByRole("button", { name: "Update" }));
    expect(
      await screen.findByRole("dialog", { name: "Update Basic D&D Spells" }),
    ).toBeInTheDocument();
  });

  it("resets a story's deck from its top line, then reads its piles and cards again", async () => {
    held = { deck: deck({ owner: STORY }), cards: [card()], cardTypes: [] };
    renderSheet({ owner: STORY, deck: deck({ owner: STORY }), detailsOpen: false });
    const user = userEvent.setup();

    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    await firstCard();
    await waitFor(() => expect(sa_getDeckPiles.mock.callCount()).toBe(1));
    // Once, by the name: the piles above the cards no longer carry it.
    const [reset] = within(sheet).getAllByRole("button", { name: "Reset deck" });
    expect(within(sheet).getAllByRole("button", { name: "Reset deck" })).toHaveLength(1);

    await user.click(reset);
    await user.click(await within(sheet).findByRole("button", { name: "Reset" }));

    await waitFor(() => expect(sa_resetDeck.mock.calls[0]?.arguments).toEqual([4, 5]));
    await waitFor(() => expect(sa_getDeckPiles.mock.callCount()).toBe(2));
    await waitFor(() => expect(sa_getDeck.mock.callCount()).toBe(2));
    expect(onClose.mock.callCount()).toBe(0);
  });

  it("closes from its close button", async () => {
    renderSheet();
    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(onClose.mock.callCount()).toBe(1);
  });
});
