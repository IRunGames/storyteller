import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { mockNavigation, type MockRouter } from "@/test/mocks";
import { Toaster } from "@/components/ui/toaster";
import type { Deck, DeckCardData } from "@/components/decks/actions";
import type { DeckOwner } from "@/lib/deck-schemas";

const DESIGNS: DeckOwner = { design: true };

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

// What the server holds: sa_getDeck answers it, and a save replaces its deck.
let held: { deck: Deck; cards: DeckCardData[]; cardTypes: [] } | null = null;
const sa_getDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => held);
const sa_saveDeck = mock.fn(async (input: { idDeck?: number; name: string }) => {
  const saved = deck({ idDeck: input.idDeck ?? 8, name: input.name, version: 4 });
  if (held) held = { ...held, deck: saved };
  return { ok: true as const, deck: saved };
});
const sa_deleteDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => ({
  ok: true as const,
}));
const noop = async () => null;

let router: MockRouter;
let DesignEditor: typeof import("./design-editor").DesignEditor;
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;

describe("DesignEditor", () => {
  before(async () => {
    router = mockNavigation();
    mock.module("@/components/decks/actions", {
      namedExports: {
        sa_getDeck,
        sa_saveDeck,
        sa_deleteDeck,
        sa_listStatBlockChoices: async () => [],
        sa_searchCards: async () => [],
        sa_cardsOutOfCard: async () => 0,
        sa_deleteCard: noop,
        sa_moveCard: noop,
        sa_saveCard: noop,
        sa_listRollStats: async () => [],
        sa_getDeckPiles: noop,
        sa_shuffleDiscardIn: noop,
        sa_resetDeck: noop,
      },
    });
    mock.module("@/components/decks/card-type-actions", {
      namedExports: {
        sa_listCardTypes: async () => [],
        sa_saveCardType: noop,
        sa_deleteCardType: noop,
      },
    });
    mock.module("@/components/decks/hand-template-actions", {
      namedExports: {
        sa_listHandTemplates: async () => [],
        sa_saveHandTemplate: noop,
        sa_deleteHandTemplate: noop,
      },
    });
    mock.module("@/components/decks/update-actions", {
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
    ({ DesignEditor } = await import("./design-editor"));
  });

  beforeEach(() => {
    held = { deck: deck(), cards: [card()], cardTypes: [] };
    for (const fn of [sa_getDeck, sa_saveDeck, sa_deleteDeck, router.push, router.replace]) {
      fn.mock.resetCalls();
    }
  });

  afterEach(clearToasts);

  const renderEditor = (props: Parameters<typeof DesignEditor>[0]) =>
    renderWithProviders(
      <UserPreferencesProvider preferences={{}}>
        <DesignEditor {...props} />
        <Toaster />
      </UserPreferencesProvider>,
    );

  it("shows the design's details in a card at the top and its cards below", async () => {
    renderEditor({ deck: deck(), inSets: ["Basic D&D"] });

    expect(screen.getByRole("heading", { name: "Basic D&D Spells" })).toBeInTheDocument();
    expect(screen.getByText("In Basic D&D's set")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Basic D&D Spells");
    const table = await screen.findByRole("table", { name: "Cards" });
    const [, body] = within(table).getAllByRole("rowgroup");
    const [first] = within(body).getAllByRole("row");
    expect(within(first).getAllByRole("cell")[0]).toHaveTextContent("Bless");
    expect(sa_getDeck.mock.calls[0].arguments).toEqual([DESIGNS, 5]);
  });

  it("saves the details in place and reads the cards again", async () => {
    renderEditor({ deck: deck(), inSets: [] });
    await screen.findByRole("table", { name: "Cards" });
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
    expect(await screen.findByRole("heading", { name: "Cleric spells" })).toBeInTheDocument();
    await waitFor(() => expect(sa_getDeck.mock.callCount()).toBe(2));
    // Still on the page, not gone anywhere.
    expect(router.replace.mock.callCount()).toBe(0);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Cleric spells");
  });

  it("the Deck Details heading folds the card and opens it again, keeping what was typed", async () => {
    renderEditor({ deck: deck(), inSets: [] });
    await screen.findByRole("table", { name: "Cards" });
    const user = userEvent.setup();

    await user.type(screen.getByRole("textbox", { name: "Name" }), " too");
    const details = screen.getByRole("button", { name: "Deck Details" });
    expect(details).toHaveAttribute("aria-expanded", "true");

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

  it("a new design has no cards until saved, and its first save goes to its own page", async () => {
    held = null;
    renderEditor({ deck: null, inSets: [] });
    const user = userEvent.setup();

    expect(screen.getByRole("heading", { name: "New deck" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Cards" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete deck" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Loot");
    await user.click(screen.getByRole("button", { name: "Save details" }));

    await waitFor(() => expect(router.replace.mock.callCount()).toBe(1));
    expect(router.replace.mock.calls[0].arguments).toEqual(["/admin/decks/8"]);
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({ owner: DESIGNS, name: "Loot" });
    expect(sa_saveDeck.mock.calls[0].arguments[0]).not.toHaveProperty("idDeck", 8);
  });

  it("Delete asks first, then goes back to the table", async () => {
    renderEditor({ deck: deck(), inSets: [] });
    await screen.findByRole("table", { name: "Cards" });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Delete deck" }));
    const popover = await screen.findByRole("dialog", { name: "Delete Basic D&D Spells?" });
    await user.click(within(popover).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(router.push.mock.callCount()).toBe(1));
    expect(sa_deleteDeck.mock.calls[0].arguments).toEqual([DESIGNS, 5]);
    expect(router.push.mock.calls[0].arguments).toEqual(["/admin/decks"]);
  });
});
