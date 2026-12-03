import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { toaster } from "@/components/ui/toaster";
import type { NeedStats } from "@/lib/card-rolls";
import type { DeckOrder, DeckOwner } from "@/lib/deck-schemas";
import type { CardType, Deck, DeckCardData, DesignChoice, StatBlockChoice } from "./actions";
import type { DeckUpdate } from "./update-actions";

const DESIGNS: DeckOwner = { design: true };
const STORY: DeckOwner = { idStory: 4 };

const order = (over: Partial<DeckOrder> = {}): DeckOrder => ({
  groupBy: [],
  sortColumn: "title",
  sortDescending: false,
  ...over,
});

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: 1,
  owner: DESIGNS,
  name: "Abilities",
  description: "",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: order(),
  version: 1,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 2,
  cardTypeCounts: [],
  canEdit: true,
  ...over,
});

const card = (over: Partial<DeckCardData> = {}): DeckCardData => ({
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

const cardType = (over: Partial<CardType> = {}): CardType => ({
  idCardType: 9,
  typeTitle: "Ability",
  details: "",
  tags: [],
  cardCount: 0,
  ...over,
});

const design = (over: Partial<DesignChoice> = {}): DesignChoice => ({
  idDeckDesign: -1,
  name: "Basic D&D Spells",
  version: 3,
  cardCount: 201,
  systemIds: [],
  ...over,
});

type Loaded = { deck: Deck; cards: DeckCardData[]; cardTypes: CardType[] };
let loaded: Record<number, Loaded> = {};

const sa_getDeck = mock.fn(async (_owner: DeckOwner, idDeck: number) => loaded[idDeck] ?? null);
const sa_saveDeck = mock.fn(async (_input: unknown): Promise<unknown> => ({
  ok: true,
  deck: deck(),
}));
const sa_deleteDeck = mock.fn(async (_owner: DeckOwner, _id: number) => ({
  ok: true as const,
}));
const sa_cardsOut = mock.fn(async (_owner: DeckOwner, _id: number) => 0);
const sa_cardsOutOfCard = mock.fn(async (_owner: DeckOwner, _id: number) => 0);
const sa_saveCard = mock.fn(async (_owner: DeckOwner, _input: unknown): Promise<unknown> => ({
  ok: true,
  card: card(),
}));
const sa_deleteCard = mock.fn(async (_owner: DeckOwner, _id: number) => ({
  ok: true as const,
}));
const sa_moveCard = mock.fn(async (_owner: DeckOwner, _id: number, _direction: -1 | 1) => ({
  ok: true as const,
}));
// Stands in for search_text: a card's title and tags, case ignored.
const sa_searchCards = mock.fn(async (_owner: DeckOwner, idDeck: number, needle: string) =>
  (loaded[idDeck]?.cards ?? [])
    .filter((one) =>
      [one.title, ...one.tags].join(" ").toLowerCase().includes(needle.toLowerCase()),
    )
    .map((one) => one.id),
);
const sa_addDeck = mock.fn(
  async (_idStory: number, _idDeckDesign: number | null): Promise<unknown> => ({
    ok: true,
    idDeck: 30,
  }),
);

type Piles = { inDeck: number | null; inHands: number; discard: number };
let piles: Piles = { inDeck: 7, inHands: 2, discard: 3 };
const sa_getDeckPiles = mock.fn(
  async (_idStory: number, _idDeck: number): Promise<Piles | null> => piles,
);
const sa_shuffleDiscardIn = mock.fn(
  async (_idStory: number, _idDeck: number): Promise<unknown> => ({
    ok: true,
    piles: { inDeck: 10, inHands: 2, discard: 0 },
  }),
);
const sa_resetDeck = mock.fn(async (_idStory: number, _idDeck: number): Promise<unknown> => ({
  ok: true,
  piles: { inDeck: 12, inHands: 0, discard: 0 },
}));

// The Card types section reads its deck's types itself.
const sa_listCardTypes = mock.fn(
  async (_owner: DeckOwner, idDeck: number) => loaded[idDeck]?.cardTypes ?? [],
);
const sa_saveCardType = mock.fn(async (_owner: DeckOwner, _input: unknown): Promise<unknown> => ({
  ok: true,
  cardType: cardType(),
}));
const sa_deleteCardType = mock.fn(async (_owner: DeckOwner, _id: number): Promise<unknown> => ({
  ok: true,
  cardsCleared: 0,
}));

// Update, from a copy's "Copied from" line (the dialog has its own test).
let deckUpdate: DeckUpdate | null = null;
const sa_getDeckUpdate = mock.fn(async (_idDeck: number): Promise<DeckUpdate | null> => deckUpdate);
const sa_updateDeckFromDesign = mock.fn(
  async (
    _idDeck: number,
    _designVersion: number,
    _deckVersion: number,
    _takeKeys: string[],
  ): Promise<unknown> => ({ ok: false, error: "Not set up." }),
);
const sa_replaceDeckFromDesign = mock.fn(
  async (_idDeck: number, _designVersion: number, _deckVersion: number): Promise<unknown> => ({
    ok: false,
    error: "Not set up.",
  }),
);

// The Stat blocks needed picker's choices, which a test replaces.
const DND: StatBlockChoice = {
  idSystem: -122,
  systemLabel: "Dungeons & Dragons (Basic)",
  groups: [
    { name: "stats", label: "Stats" },
    { name: "attack", label: "Attack" },
  ],
};
const PALLADIUM: StatBlockChoice = {
  idSystem: -5,
  systemLabel: "Palladium",
  groups: [{ name: "attributes", label: "Attributes" }],
};
let statBlockChoices: StatBlockChoice[] | null = [DND, PALLADIUM];
const sa_listStatBlockChoices = mock.fn(
  async (_owner: DeckOwner): Promise<StatBlockChoice[] | null> => statBlockChoices,
);

// The card dialog's rolls editor asks which stats the deck's needs offer.
const sa_listRollStats = mock.fn(
  async (_owner: DeckOwner, _idDeck: number): Promise<NeedStats[] | null> => [],
);

let DeckEditor: typeof import("./deck-editor").DeckEditor;
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;
const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));

describe("DeckEditor", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: {
        sa_getDeck,
        sa_saveDeck,
        sa_deleteDeck,
        sa_cardsOut,
        sa_cardsOutOfCard,
        sa_saveCard,
        sa_deleteCard,
        sa_moveCard,
        sa_searchCards,
        sa_addDeck,
        sa_getDeckPiles,
        sa_shuffleDiscardIn,
        sa_resetDeck,
        sa_listStatBlockChoices,
        sa_listRollStats,
      },
    });
    mock.module("./card-type-actions", {
      namedExports: { sa_listCardTypes, sa_saveCardType, sa_deleteCardType },
    });
    mock.module("./hand-template-actions", {
      namedExports: {
        sa_listHandTemplates: async () => [],
        sa_saveHandTemplate: async () => null,
        sa_deleteHandTemplate: async () => null,
      },
    });
    mock.module("./update-actions", {
      namedExports: {
        sa_getDeckUpdate,
        sa_updateDeckFromDesign,
        sa_replaceDeckFromDesign,
      },
    });
    // The picture field talks to the uploads actions, which these tests are not about.
    mock.module("@/components/uploads/holder-pictures", {
      namedExports: { HolderPictures: () => <p>Pictures stub</p> },
    });
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference },
    });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ DeckEditor } = await import("./deck-editor"));
  });

  beforeEach(() => {
    loaded = {};
    piles = { inDeck: 7, inHands: 2, discard: 3 };
    for (const fn of [
      sa_getDeckPiles,
      sa_shuffleDiscardIn,
      sa_resetDeck,
      sa_cardsOut,
      sa_getDeck,
      sa_saveDeck,
      sa_saveCard,
      sa_moveCard,
      sa_deleteCard,
      sa_searchCards,
      sa_addDeck,
      sa_listCardTypes,
      sa_saveCardType,
      sa_getDeckUpdate,
      sa_updateDeckFromDesign,
      sa_listStatBlockChoices,
      sa_listRollStats,
    ]) {
      fn.mock.resetCalls();
    }
    sa_setUserPreference.mock.resetCalls();
    deckUpdate = null;
    statBlockChoices = [DND, PALLADIUM];
    sa_saveCard.mock.mockImplementation(async () => ({
      ok: true,
      card: card(),
    }));
  });

  afterEach(() => toaster.remove());

  const cardTypes = [cardType()];

  function show(decks: Deck[], cards: DeckCardData[], extra: Partial<Loaded> = {}) {
    for (const d of decks) loaded[d.idDeck] = { deck: d, cards, cardTypes, ...extra };
  }

  const renderEditor = (decks: Deck[], props: Partial<Parameters<typeof DeckEditor>[0]> = {}) =>
    renderWithProviders(
      <UserPreferencesProvider preferences={{}}>
        <DeckEditor owner={DESIGNS} decks={decks} {...props} />
      </UserPreferencesProvider>,
    );

  /** The titles in the card table's first column, in row order, past the headings. */
  async function titles() {
    const table = await screen.findByRole("table", { name: "Cards" });
    const [, ...bodies] = within(table).getAllByRole("rowgroup");
    return bodies
      .flatMap((body) => within(body).getAllByRole("row"))
      .map((row) => within(row).queryAllByRole("cell")[0]?.textContent)
      .filter((title) => title !== undefined);
  }

  it("shows cards in the deck's order", async () => {
    const d = deck({
      order: order({ sortColumn: "title", sortDescending: true }),
    });
    // As sa_getDeck sends them: already in the deck's order.
    show(
      [d],
      [
        card({ id: 3, title: "Charlie" }),
        card({ id: 2, title: "Bravo" }),
        card({ id: 1, title: "Alpha" }),
      ],
    );
    renderEditor([d]);
    expect(await titles()).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(sa_getDeck.mock.calls[0].arguments).toEqual([DESIGNS, 1]);
  });

  it("the tag filter narrows the table", async () => {
    const d = deck();
    show(
      [d],
      [
        card({ id: 1, title: "Alpha", tags: ["fire"] }),
        card({ id: 2, title: "Bravo", tags: ["ice"] }),
      ],
    );
    renderEditor([d]);
    expect(await titles()).toEqual(["Alpha", "Bravo"]);
    await userEvent
      .setup()
      .selectOptions(screen.getByRole("combobox", { name: "Filter by tag" }), "ice");
    expect(await titles()).toEqual(["Bravo"]);
  });

  it("Preview opens the card's face in a popover, which turns over to its properties", async () => {
    const d = deck();
    const source = "https://example.com/alpha";
    show(
      [d],
      [
        card({
          id: 1,
          title: "Alpha",
          tags: ["fire"],
          properties: { level: 3, source_link: source },
        }),
      ],
    );
    renderEditor([d]);
    const user = userEvent.setup();

    await titles();
    expect(screen.queryByRole("dialog", { name: "Alpha" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Preview Alpha" }));
    const preview = await screen.findByRole("dialog", { name: "Alpha" });
    expect(within(preview).getByText("fire")).toBeInTheDocument();
    expect(within(preview).queryByRole("region", { name: "Properties" })).not.toBeInTheDocument();

    await user.click(within(preview).getByRole("button", { name: "Show properties" }));
    const properties = within(preview).getByRole("region", { name: "Properties" });
    // Sorted by name: Level, then Source link.
    const [level, sourceLink] = within(properties).getAllByRole("definition");
    expect(within(properties).getAllByRole("term")[0]).toHaveTextContent("Level");
    expect(level).toHaveTextContent("3");
    const link = within(sourceLink).getByRole("link", { name: "Open Source link" });
    expect(link).toHaveAttribute("href", source);
    expect(link).toHaveAttribute("target", "_blank");

    await user.click(within(preview).getByRole("button", { name: "Show face" }));
    expect(within(preview).queryByRole("region", { name: "Properties" })).not.toBeInTheDocument();
  });

  it("Copies is offered only on a supply deck", async () => {
    const standard = deck({ idDeck: 1, name: "Abilities" });
    const supply = deck({ idDeck: 2, name: "Potions", kind: "SUPPLY" });
    show([standard, supply], []);
    renderEditor([standard, supply]);
    const user = userEvent.setup();

    await screen.findByRole("table", { name: "Cards" });
    await user.click(screen.getByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    expect(screen.queryByLabelText("Copies")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.selectOptions(screen.getByRole("combobox", { name: "Deck" }), "Potions");
    await user.click(await screen.findByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    expect(screen.getByLabelText("Copies")).toBeInTheDocument();
  });

  it("the card dialog's card types are the open deck's own", async () => {
    const clerics = deck({ idDeck: 1, name: "Cleric spells" });
    const fighters = deck({ idDeck: 2, name: "Fighter moves" });
    loaded[1] = {
      deck: clerics,
      cards: [],
      cardTypes: [cardType({ idCardType: 11, typeTitle: "Cleric" })],
    };
    loaded[2] = {
      deck: fighters,
      cards: [],
      cardTypes: [
        cardType({ idCardType: 21, typeTitle: "Fighter" }),
        cardType({ idCardType: 22, typeTitle: "Thief" }),
      ],
    };
    renderEditor([clerics, fighters]);
    const user = userEvent.setup();
    const typeOptions = () =>
      within(screen.getByRole("combobox", { name: "Card type" }))
        .getAllByRole("option")
        .map((option) => option.textContent);

    await screen.findByRole("table", { name: "Cards" });
    await user.click(screen.getByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    expect(typeOptions()).toEqual(["None", "Cleric"]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.selectOptions(screen.getByRole("combobox", { name: "Deck" }), "Fighter moves");
    await waitFor(() => expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 2]));
    await user.click(await screen.findByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    expect(typeOptions()).toEqual(["None", "Fighter", "Thief"]);
    await user.type(screen.getByLabelText("Title"), "Backstab");
    await user.selectOptions(screen.getByRole("combobox", { name: "Card type" }), "Thief");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
    expect(sa_saveCard.mock.calls[0].arguments).toEqual([
      DESIGNS,
      expect.objectContaining({ idDeck: 2, title: "Backstab", idCardType: 22 }),
    ]);
  });

  it("Spent cards return directly is offered only on a supply deck", async () => {
    const standard = deck({ idDeck: 1, name: "Abilities" });
    const supply = deck({ idDeck: 2, name: "Potions", kind: "SUPPLY" });
    show([standard, supply], []);
    renderEditor([standard, supply]);
    const user = userEvent.setup();
    const switchName = { name: "Spent cards return directly" };

    await user.click(await screen.findByRole("button", { name: "Edit Abilities" }));
    await screen.findByRole("dialog", { name: "Edit deck" });
    expect(screen.queryByRole("switch", switchName)).not.toBeInTheDocument();
    // Choosing Supply in the form offers it too.
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "Supply");
    expect(screen.getByRole("switch", switchName)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // Edit and delete are of the open deck alone.
    expect(screen.queryByRole("button", { name: "Edit Potions" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Deck" }), "Potions");
    await user.click(await screen.findByRole("button", { name: "Edit Potions" }));
    await screen.findByRole("dialog", { name: "Edit deck" });
    expect(screen.getByRole("switch", switchName)).toBeInTheDocument();
  });

  it("saves a deck's settings under its owner", async () => {
    const d = deck({ idDeck: 4, name: "Spells" });
    show([d], []);
    // The server's deck after the save, as the editor reads it again.
    sa_saveDeck.mock.mockImplementationOnce(async () => {
      loaded[4] = { ...loaded[4], deck: { ...d, name: "Arcane spells" } };
      return { ok: true, deck: loaded[4].deck };
    });
    renderEditor([d]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Edit Spells" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit deck" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Arcane spells");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
      owner: DESIGNS,
      idDeck: 4,
      name: "Arcane spells",
    });
    expect(sa_saveDeck.mock.calls[0].arguments[0]).not.toHaveProperty("moveTo");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Deck" })).toHaveDisplayValue("Arcane spells"),
    );
  });

  it("a refusal on copies shows on the field", async () => {
    const supply = deck({
      idDeck: 2,
      name: "Potions",
      kind: "SUPPLY",
      owner: STORY,
    });
    show([supply], []);
    sa_saveCard.mock.mockImplementation(async () => ({
      ok: false,
      errors: { copies: "Copies cannot go below the 4 dealt." },
    }));
    renderEditor([supply], { owner: STORY });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    await user.type(screen.getByLabelText("Title"), "Healing");
    await user.type(screen.getByLabelText("Copies"), "2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Copies cannot go below the 4 dealt.")).toBeInTheDocument();
    expect(screen.getByLabelText("Copies")).toBeInvalid();
    expect(sa_saveCard.mock.calls[0].arguments).toEqual([
      STORY,
      expect.objectContaining({ idDeck: 2, title: "Healing", copies: 2 }),
    ]);
  });

  async function openNewSupplyCard() {
    const supply = deck({ idDeck: 2, name: "Potions", kind: "SUPPLY" });
    show([supply], []);
    renderEditor([supply]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New card" }));
    await screen.findByRole("dialog", { name: "New card" });
    await user.type(screen.getByLabelText("Title"), "Healing");
    return user;
  }

  it("blank Copies and blank Counter max are sent as null", async () => {
    const user = await openNewSupplyCard();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
    expect(sa_saveCard.mock.calls[0].arguments[1]).toMatchObject({
      copies: null,
      counterMax: null,
    });
  });

  it("a non-numeric Copies shows its message on Copies and saves nothing", async () => {
    const user = await openNewSupplyCard();
    await user.type(screen.getByLabelText("Copies"), "abc");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a whole number, or leave it blank.")).toBeInTheDocument();
    expect(screen.getByLabelText("Copies")).toBeInvalid();
    expect(sa_saveCard.mock.callCount()).toBe(0);
  });

  it("the filter box hides the cards the search leaves out, by title or tag", async () => {
    const d = deck({ idDeck: 3, name: "Spells", owner: STORY });
    show(
      [d],
      // In the deck's order (Title), as sa_getDeck answers.
      [
        card({ id: 3, title: "Bless" }),
        card({ id: 1, title: "Cure Light Wounds", tags: ["reversible"] }),
        card({ id: 2, title: "Light" }),
      ],
    );
    renderEditor([d], { owner: STORY });
    const user = userEvent.setup();
    expect(await titles()).toEqual(["Bless", "Cure Light Wounds", "Light"]);

    const box = screen.getByRole("searchbox", { name: "Filter cards" });
    await user.type(box, "light");
    await waitFor(async () => expect(await titles()).toEqual(["Cure Light Wounds", "Light"]));
    expect(sa_searchCards.mock.calls.at(-1)?.arguments).toEqual([STORY, 3, "light"]);

    await user.clear(box);
    await user.type(box, "REVERSIBLE");
    await waitFor(async () => expect(await titles()).toEqual(["Cure Light Wounds"]));

    await user.clear(box);
    await user.type(box, "nothing like it");
    expect(await screen.findByText("No card matches the filter.")).toBeInTheDocument();

    // A cleared box shows the whole deck again without asking.
    const asked = sa_searchCards.mock.callCount();
    await user.clear(box);
    expect(await titles()).toEqual(["Bless", "Cure Light Wounds", "Light"]);
    expect(sa_searchCards.mock.callCount()).toBe(asked);
  });

  it("opens the deck a link names, and the first when it names none of these", async () => {
    const first = deck({ idDeck: 1, name: "First" });
    const second = deck({ idDeck: 2, name: "Second" });
    show([first, second], []);
    const { unmount } = renderEditor([first, second], { initialDeckId: 2 });
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveDisplayValue("Second");
    await waitFor(() => expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 2]));
    unmount();

    renderEditor([first, second], { initialDeckId: 99 });
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveDisplayValue("First");
    // Let its load land inside the test.
    await waitFor(() => expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 1]));
    expect(await screen.findByText("This deck has no cards yet.")).toBeVisible();
  });

  it("deleting a design says its copies stay, and deletes it under its owner", async () => {
    const d = deck({ idDeck: 6, name: "Basic D&D Spells" });
    show([d], []);
    renderEditor([d]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Delete Basic D&D Spells" }));
    const question = await screen.findByRole("dialog", {
      name: "Delete Basic D&D Spells?",
    });
    expect(question).toHaveTextContent(
      "Basic D&D Spells and all of its cards will be deleted. Stories that copied it keep their copies. This cannot be undone.",
    );
    await user.click(within(question).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(sa_deleteDeck.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 6]));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Deck" })).toBeNull());
    expect(screen.getByText("No decks yet.")).toBeInTheDocument();
  });

  it("up/down appear only in Manual order", async () => {
    const manual = deck({
      idDeck: 1,
      name: "Manual",
      order: order({ sortColumn: "sort_order" }),
    });
    const byTitle = deck({ idDeck: 2, name: "Titled" });
    const cards = [
      card({ id: 1, title: "Alpha", sortOrder: 1 }),
      card({ id: 2, title: "Bravo", sortOrder: 2 }),
    ];
    show([manual, byTitle], cards);
    renderEditor([manual, byTitle]);
    const user = userEvent.setup();

    await titles();
    expect(screen.getAllByRole("button", { name: /^Move .* up$/ })).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Move Bravo up" }));
    await waitFor(() =>
      expect(sa_moveCard.mock.calls[0]?.arguments).toEqual([DESIGNS, 2, -1, true]),
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Deck" }), "Titled");
    await waitFor(() => expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 2]));
    await titles();
    expect(screen.queryByRole("button", { name: /^Move / })).not.toBeInTheDocument();
  });

  it("a new design starts ungrouped, Title ascending, and saves that untouched", async () => {
    renderEditor([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New deck" }));
    await screen.findByRole("dialog", { name: "New deck" });

    expect(screen.queryByRole("combobox", { name: /^Grouping / })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("title");
    expect(screen.queryByRole("combobox", { name: "Sort by property" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Direction" })).toHaveValue("asc");
    // A deck that is not saved yet has no card types to keep.
    expect(screen.getByText("Card types can be added once the deck is saved.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Fresh");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
      owner: DESIGNS,
      name: "Fresh",
      groupBy: [],
      sortColumn: "title",
      sortDescending: false,
    });
    expect(sa_saveDeck.mock.calls[0].arguments[0]).not.toHaveProperty("idDeck", expect.anything());
  });

  it("groups by card type and then a property, sorts by another property, and saves them", async () => {
    renderEditor([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New deck" }));
    await screen.findByRole("dialog", { name: "New deck" });
    await user.type(screen.getByLabelText("Name"), "Spells");

    await user.click(screen.getByRole("button", { name: "Add grouping" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 1" }), "card_type");
    await user.click(screen.getByRole("button", { name: "Add grouping" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 2" }), "property");
    await user.type(screen.getByRole("combobox", { name: "Grouping 2 property" }), "level");
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "property");
    await user.type(screen.getByRole("combobox", { name: "Sort by property" }), "range");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
      groupBy: ["card_type", "property:level"],
      sortColumn: "property:range",
    });
  });

  it("moves and removes a grouping, and adds no more than three", async () => {
    const d = deck({ order: order({ groupBy: ["card_type", "kind", "property:level"] }) });
    show([d], []);
    renderEditor([d]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Abilities" }));
    await screen.findByRole("dialog", { name: "Edit deck" });

    expect(screen.queryByRole("button", { name: "Add grouping" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Grouping 3 property" })).toHaveValue("level");
    await user.click(screen.getByRole("button", { name: "Move grouping 2 up" }));
    await user.click(screen.getByRole("button", { name: "Remove grouping 3" }));
    expect(screen.getByRole("button", { name: "Add grouping" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
      groupBy: ["kind", "card_type"],
    });
  });

  it("a property grouping needs its key, and a refusal of the groupings shows on them", async () => {
    const d = deck();
    show([d], []);
    sa_saveDeck.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: { groupBy: "Group by at most 3 fields." },
    }));
    renderEditor([d]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Abilities" }));
    await screen.findByRole("dialog", { name: "Edit deck" });

    await user.click(screen.getByRole("button", { name: "Add grouping" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 1" }), "property");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("combobox", { name: "Grouping 1 property" })).toBeInvalid();
    expect(sa_saveDeck.mock.callCount()).toBe(0);

    await user.type(screen.getByRole("combobox", { name: "Grouping 1 property" }), "level");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
    expect(await screen.findByText("Group by at most 3 fields.")).toBeInTheDocument();
  });

  it("a new design stays open once saved, so its card types can be added", async () => {
    const fresh = deck({ idDeck: 8, name: "Fresh" });
    loaded[8] = { deck: fresh, cards: [], cardTypes: [] };
    sa_saveDeck.mock.mockImplementationOnce(async () => ({
      ok: true,
      deck: fresh,
    }));
    renderEditor([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New deck" }));
    const dialog = await screen.findByRole("dialog", { name: "New deck" });
    await user.type(within(dialog).getByLabelText("Name"), "Fresh");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    const types = await within(dialog).findByRole("group", {
      name: "Card types",
    });
    await waitFor(() =>
      expect(sa_listCardTypes.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 8]),
    );
    expect(await within(types).findByText("This deck has no card types yet.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
    // The new deck is open behind it (hidden from the reader while the
    // dialog is open).
    expect(screen.getByRole("combobox", { name: "Deck", hidden: true })).toHaveDisplayValue(
      "Fresh",
    );

    // A second Save changes the deck it made rather than making another.
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(2));
    expect(sa_saveDeck.mock.calls[1].arguments[0]).toMatchObject({
      idDeck: 8,
    });
  });

  it("a refusal on kind shows on the Kind field", async () => {
    const d = deck();
    show([d], []);
    sa_saveDeck.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: {
        kind: "Return every card of this deck before changing its kind.",
      },
    }));
    renderEditor([d]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Abilities" }));
    await screen.findByRole("dialog", { name: "Edit deck" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "Supply");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Return every card of this deck before changing its kind."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Kind" })).toBeInvalid();
  });

  it("up and down stop at the edge of a group, where a swap would show nothing", async () => {
    const d = deck({ order: order({ groupBy: ["property:school"], sortColumn: "sort_order" }) });
    // As sa_getDeck sends them: the fire group first, then the rest.
    show(
      [d],
      [
        card({ id: 1, title: "Alpha", properties: { school: "fire" }, sortOrder: 1 }),
        card({ id: 2, title: "Bravo", properties: { school: "fire" }, sortOrder: 2 }),
        card({ id: 3, title: "Charlie", properties: { school: "ice" }, sortOrder: 3 }),
        card({ id: 4, title: "Delta", properties: { school: "ice" }, sortOrder: 4 }),
      ],
    );
    renderEditor([d]);
    const user = userEvent.setup();
    await titles();
    const button = (name: string) => screen.getByRole("button", { name });

    for (const name of ["Move Alpha up", "Move Bravo down", "Move Charlie up", "Move Delta down"]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
    }
    for (const name of ["Move Alpha down", "Move Bravo up", "Move Charlie down", "Move Delta up"]) {
      expect(button(name)).not.toHaveAttribute("aria-disabled", "true");
    }

    // aria-disabled stops nothing by itself: a press on one does nothing.
    await user.click(button("Move Bravo down"));
    expect(sa_moveCard.mock.callCount()).toBe(0);
    await user.click(button("Move Alpha down"));
    await waitFor(() => expect(sa_moveCard.mock.callCount()).toBe(1));
    expect(sa_moveCard.mock.calls[0].arguments.slice(1)).toEqual([1, 1, true]);
  });

  describe("groups", () => {
    const grouped = () =>
      deck({ order: order({ groupBy: ["property:level"], sortColumn: "sort_order" }) });
    const spells = [
      card({ id: 1, title: "Sleep", properties: { level: 1 }, sortOrder: 4 }),
      card({ id: 2, title: "Bless", properties: { level: 1 }, sortOrder: 1 }),
      card({ id: 3, title: "Fireball", properties: { level: 3 }, sortOrder: 2 }),
      card({ id: 4, title: "Cantrip", sortOrder: 3 }),
    ];
    /** The card table's groups by their headings, in order. */
    const headings = async () => {
      const table = await screen.findByRole("table", { name: "Cards" });
      return within(table)
        .getAllByRole("rowgroup")
        .map((group) => group.getAttribute("aria-label"))
        .filter(Boolean);
    };

    it("shows each group of cards under its heading, in order", async () => {
      const d = grouped();
      show([d], spells);
      renderEditor([d]);
      expect(await headings()).toEqual(["Level 1", "Level 3", "No level"]);
      expect(await titles()).toEqual(["Bless", "Sleep", "Fireball", "Cantrip"]);
    });

    it("Filter hides a value's cards and its heading", async () => {
      const d = grouped();
      show([d], spells);
      renderEditor([d]);
      await titles();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /^Filter/ }));
      await user.click(await screen.findByRole("checkbox", { name: /^Level 1/ }));
      await waitFor(async () => expect(await headings()).toEqual(["Level 3", "No level"]));
      expect(await titles()).toEqual(["Fireball", "Cantrip"]);
      expect(sa_setUserPreference.mock.callCount()).toBe(1);
    });

    it("Ungroup lists every card by the sort field alone, and moves follow that list", async () => {
      const d = grouped();
      show([d], spells);
      renderEditor([d]);
      await titles();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Ungroup" }));
      await waitFor(async () => expect(await headings()).toEqual([]));
      expect(await titles()).toEqual(["Bless", "Fireball", "Cantrip", "Sleep"]);
      expect(screen.getByRole("button", { name: "Move Cantrip down" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user.click(screen.getByRole("button", { name: "Move Cantrip down" }));
      await waitFor(() => expect(sa_moveCard.mock.callCount()).toBe(1));
      expect(sa_moveCard.mock.calls[0].arguments.slice(1)).toEqual([4, 1, false]);
    });
  });

  describe("the deck's version and where it came from", () => {
    it("shows the open deck's version and when it was last edited", async () => {
      const d = deck({
        version: 5,
        editedAt: new Date("2026-11-30T12:00:00Z"),
      });
      show([d], []);
      renderEditor([d]);
      expect(await screen.findByText(/^v5 · edited/)).toHaveTextContent("v5 · edited Nov 30, 2026");
    });

    /** The open deck as the server has it after one more save, a day later. */
    function savedOnce(idDeck: number) {
      loaded[idDeck] = {
        ...loaded[idDeck],
        deck: {
          ...loaded[idDeck].deck,
          version: loaded[idDeck].deck.version + 1,
          editedAt: new Date("2026-12-01T12:00:00Z"),
        },
      };
    }

    it("follows a card saved: the deck's version moves with it", async () => {
      const d = deck({ owner: STORY, version: 3 });
      show([d], [card({ id: 1, title: "Alpha" })]);
      sa_saveCard.mock.mockImplementationOnce(async () => {
        savedOnce(1);
        return { ok: true, card: card({ id: 1, title: "Alpha prime" }) };
      });
      renderEditor([d], { owner: STORY });
      const user = userEvent.setup();
      expect(await screen.findByText(/^v3 · edited/)).toHaveTextContent("v3 · edited Nov 30, 2026");

      await user.click(screen.getByRole("button", { name: "Edit Alpha" }));
      const dialog = await screen.findByRole("dialog", { name: "Edit card" });
      await user.clear(within(dialog).getByLabelText("Title"));
      await user.type(within(dialog).getByLabelText("Title"), "Alpha prime");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
      expect(await screen.findByText(/^v4 · edited/)).toHaveTextContent("v4 · edited Dec 1, 2026");
      expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([STORY, 1]);
    });

    it("follows a card deleted: the deck's version moves with it", async () => {
      const d = deck({ owner: STORY, version: 3 });
      show([d], [card({ id: 1, title: "Alpha" }), card({ id: 2, title: "Bravo" })]);
      sa_deleteCard.mock.mockImplementationOnce(async () => {
        savedOnce(1);
        loaded[1] = {
          ...loaded[1],
          cards: loaded[1].cards.filter((one) => one.id !== 2),
        };
        return { ok: true as const };
      });
      renderEditor([d], { owner: STORY });
      const user = userEvent.setup();
      await screen.findByText(/^v3 · edited/);

      await user.click(screen.getByRole("button", { name: "Delete Bravo" }));
      const question = await screen.findByRole("dialog", {
        name: "Delete Bravo?",
      });
      await user.click(within(question).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(sa_deleteCard.mock.calls.at(-1)?.arguments).toEqual([STORY, 2]));
      expect(await screen.findByText(/^v4 · edited/)).toHaveTextContent("v4 · edited Dec 1, 2026");
      expect(await titles()).toEqual(["Alpha"]);
    });

    it("a copy says which design and version it came from, and that the design has moved on", async () => {
      const copy = deck({
        owner: STORY,
        name: "Cleric spells",
        source: {
          idDeckDesign: -1,
          name: "Basic D&D Spells",
          copiedVersion: 3,
          currentVersion: 5,
        },
      });
      show([copy], []);
      renderEditor([copy], { owner: STORY });
      expect(
        await screen.findByText("Copied from Basic D&D Spells v3 · the design is now v5"),
      ).toBeInTheDocument();
    });

    it("a copy of a design that has not moved names its version alone", async () => {
      const copy = deck({
        owner: STORY,
        source: {
          idDeckDesign: -1,
          name: "Basic D&D Spells",
          copiedVersion: 3,
          currentVersion: 3,
        },
      });
      show([copy], []);
      renderEditor([copy], { owner: STORY });
      expect(await screen.findByText("Copied from Basic D&D Spells v3")).toBeInTheDocument();
      expect(screen.queryByText(/the design is now/)).toBeNull();
    });

    it("a copy of a deleted design says so", async () => {
      const copy = deck({
        owner: STORY,
        source: {
          idDeckDesign: null,
          name: null,
          copiedVersion: 3,
          currentVersion: null,
        },
      });
      show([copy], []);
      renderEditor([copy], { owner: STORY });
      expect(await screen.findByText("Copied from a deleted design")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
    });

    it("Update on a copy's line opens the Update dialog, and the deck is read again once it took something", async () => {
      const source = {
        idDeckDesign: -1,
        name: "Basic D&D Spells",
        copiedVersion: 3,
        currentVersion: 5,
      };
      const copy = deck({
        owner: STORY,
        name: "Cleric spells",
        version: 4,
        source,
      });
      show([copy], [card({ id: 1, title: "Alpha" })]);
      deckUpdate = {
        designVersion: 5,
        deckVersion: 4,
        items: [
          {
            key: "card:-41",
            group: "newCard",
            change: "new",
            title: "Light",
            cardTypeTitle: null,
            ticked: true,
            changedByYou: false,
            fields: [],
            dealt: 0,
            following: 0,
          },
        ],
        replaceLosses: {
          overwritten: 0,
          restored: 0,
          ownCards: 0,
          dealtReturned: 0,
          handsLetGo: 0,
        },
      };
      // The server's deck after the update: Light taken, one save more, at the design's version.
      sa_updateDeckFromDesign.mock.mockImplementationOnce(async () => {
        loaded[1] = {
          ...loaded[1],
          deck: {
            ...copy,
            version: 5,
            source: { ...source, copiedVersion: 5 },
          },
          cards: [...loaded[1].cards, card({ id: 2, title: "Light" })],
        };
        return { ok: true, deck: loaded[1].deck };
      });
      renderEditor([copy], { owner: STORY });
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Update Cleric spells" }));
      const dialog = await screen.findByRole("dialog", {
        name: "Update Cleric spells",
      });
      expect(sa_getDeckUpdate.mock.calls[0].arguments).toEqual([1]);
      await within(dialog).findByRole("checkbox", { name: "Take Light" });
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Update Cleric spells" })).toBeNull(),
      );
      expect(sa_updateDeckFromDesign.mock.calls[0].arguments).toEqual([1, 5, 4, ["card:-41"]]);
      expect(await screen.findByText("Copied from Basic D&D Spells v5")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Update Cleric spells" })).toBeNull();
      expect(await titles()).toEqual(["Alpha", "Light"]);
      expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([STORY, 1]);
    });

    it("reads the piles again once the deck's version changes, so cards the dialog returned are not shown dealt", async () => {
      const source = {
        idDeckDesign: -1,
        name: "Basic D&D Spells",
        copiedVersion: 3,
        currentVersion: 5,
      };
      const copy = deck({ owner: STORY, name: "Cleric spells", version: 4, source });
      show([copy], [card({ id: 1, title: "Alpha" })]);
      deckUpdate = {
        designVersion: 5,
        deckVersion: 4,
        items: [
          {
            key: "card:-41",
            group: "newCard",
            change: "new",
            title: "Light",
            cardTypeTitle: null,
            ticked: true,
            changedByYou: false,
            fields: [],
            dealt: 0,
            following: 0,
          },
        ],
        replaceLosses: {
          overwritten: 0,
          restored: 0,
          ownCards: 0,
          dealtReturned: 0,
          handsLetGo: 0,
        },
      };
      piles = { inDeck: 7, inHands: 2, discard: 3 };
      sa_updateDeckFromDesign.mock.mockImplementationOnce(async () => {
        piles = { inDeck: 9, inHands: 0, discard: 0 };
        loaded[1] = {
          ...loaded[1],
          deck: { ...copy, version: 5, source: { ...source, copiedVersion: 5 } },
        };
        return { ok: true, deck: loaded[1].deck };
      });
      renderEditor([copy], { owner: STORY });
      expect(await screen.findByText("In hands: 2")).toBeVisible();
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Update Cleric spells" }));
      const dialog = await screen.findByRole("dialog", { name: "Update Cleric spells" });
      await within(dialog).findByRole("checkbox", { name: "Take Light" });
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      expect(await screen.findByText("In hands: 0")).toBeVisible();
      expect(screen.getByText("In deck: 9")).toBeVisible();
      expect(sa_getDeckPiles.mock.callCount()).toBe(2);
    });

    it("offers no Update on a copy whose design has not moved on", async () => {
      const copy = deck({
        owner: STORY,
        name: "Cleric spells",
        source: {
          idDeckDesign: -1,
          name: "Basic D&D Spells",
          copiedVersion: 5,
          currentVersion: 5,
        },
      });
      show([copy], []);
      renderEditor([copy], { owner: STORY });
      await screen.findByText("Copied from Basic D&D Spells v5");
      expect(screen.queryByRole("button", { name: "Update Cleric spells" })).toBeNull();
    });

    it("a blank deck and a design say nothing of a source", async () => {
      const d = deck();
      show([d], []);
      renderEditor([d]);
      await screen.findByRole("table", { name: "Cards" });
      expect(screen.queryByText(/Copied from/)).toBeNull();
    });

    it("lists under a design the systems whose sets hold it", async () => {
      const spells = deck({ idDeck: 1, name: "Basic D&D Spells" });
      const loot = deck({ idDeck: 2, name: "Loot" });
      show([spells, loot], []);
      renderEditor([spells, loot], {
        inSets: { 1: ["Basic D&D", "Rules Cyclopedia"] },
      });
      expect(await screen.findByText("In Basic D&D's set")).toBeInTheDocument();
      expect(screen.getByText("In Rules Cyclopedia's set")).toBeInTheDocument();

      await userEvent.setup().selectOptions(screen.getByRole("combobox", { name: "Deck" }), "Loot");
      await waitFor(() => expect(screen.queryByText(/'s set$/)).toBeNull());
    });
  });

  describe("card types", () => {
    it("a design's deck form keeps its card types, and the editor shows no piles", async () => {
      const d = deck({ name: "Basic D&D Spells" });
      show([d], [], {
        cardTypes: [
          cardType({ idCardType: 11, typeTitle: "Cleric", cardCount: 56 }),
          cardType({ idCardType: 12, typeTitle: "Druid", cardCount: 28 }),
        ],
      });
      renderEditor([d]);
      const user = userEvent.setup();

      await screen.findByRole("table", { name: "Cards" });
      expect(screen.queryByText(/In hands/)).toBeNull();
      expect(sa_getDeckPiles.mock.calls).toHaveLength(0);

      await user.click(screen.getByRole("button", { name: "Edit Basic D&D Spells" }));
      const dialog = await screen.findByRole("dialog", { name: "Edit deck" });
      const types = within(dialog).getByRole("group", { name: "Card types" });
      expect(await within(types).findByText("Cleric")).toBeInTheDocument();
      expect(within(types).getByText("Druid")).toBeInTheDocument();
      expect(sa_listCardTypes.mock.calls[0].arguments).toEqual([DESIGNS, 1]);
    });

    it("a card type added in the deck form reaches the card dialog", async () => {
      const d = deck({ owner: STORY, name: "House spells" });
      show([d], [], { cardTypes: [] });
      sa_saveCardType.mock.mockImplementationOnce(async () => {
        // The deck as the server now has it, read again by the editor.
        loaded[1] = {
          ...loaded[1],
          cardTypes: [cardType({ idCardType: 40, typeTitle: "Night elf" })],
        };
        return {
          ok: true,
          cardType: cardType({ idCardType: 40, typeTitle: "Night elf" }),
        };
      });
      renderEditor([d], { owner: STORY });
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Edit House spells" }));
      const dialog = await screen.findByRole("dialog", { name: "Edit deck" });
      const types = within(dialog).getByRole("group", { name: "Card types" });
      await within(types).findByText("This deck has no card types yet.");
      await user.click(within(types).getByRole("button", { name: "New card type" }));
      await user.type(within(types).getByLabelText("Title"), "Night elf");
      await user.click(within(types).getByRole("button", { name: "Save card type" }));
      await waitFor(() =>
        expect(sa_saveCardType.mock.calls[0]?.arguments).toEqual([
          STORY,
          { idDeck: 1, typeTitle: "Night elf", details: "", tags: [] },
        ]),
      );
      expect(await within(types).findByText("Night elf")).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      await user.click(screen.getByRole("button", { name: "New card" }));
      await screen.findByRole("dialog", { name: "New card" });
      await waitFor(() =>
        expect(
          within(screen.getByRole("combobox", { name: "Card type" }))
            .getAllByRole("option")
            .map((option) => option.textContent),
        ).toEqual(["None", "Night elf"]),
      );
    });
  });

  describe("a story's decks", () => {
    const own = (over: Partial<Deck> = {}) => deck({ owner: STORY, ...over });
    const choices = {
      idSystem: 5,
      systemLabel: "Basic D&D",
      designs: [
        design({
          idDeckDesign: -3,
          name: "Arcane relics",
          version: 1,
          cardCount: 12,
        }),
        design({ idDeckDesign: -1, name: "Basic D&D Spells", systemIds: [5] }),
      ],
    };

    it("shows the piles and shuffles the discard pile in", async () => {
      const d = own();
      show([d], []);
      renderEditor([d], { owner: STORY });
      expect(await screen.findByText("In deck: 7")).toBeVisible();
      expect(screen.getByText("In hands: 2")).toBeVisible();
      expect(screen.getByText("Discard pile: 3")).toBeVisible();
      expect(sa_getDeckPiles.mock.calls[0].arguments).toEqual([4, 1]);

      await userEvent.setup().click(screen.getByRole("button", { name: "Shuffle discard in" }));
      expect(await screen.findByText("Discard pile: 0")).toBeVisible();
      expect(screen.getByText("In deck: 10")).toBeVisible();
      expect(sa_shuffleDiscardIn.mock.calls[0].arguments).toEqual([4, 1]);
      expect(screen.getByRole("button", { name: "Shuffle discard in" })).toBeDisabled();
    });

    it("an unlimited deck says so, and an empty discard pile cannot be shuffled in", async () => {
      piles = { inDeck: null, inHands: 0, discard: 0 };
      const d = own();
      show([d], []);
      renderEditor([d], { owner: STORY });
      expect(await screen.findByText("In deck: unlimited")).toBeVisible();
      expect(screen.getByRole("button", { name: "Shuffle discard in" })).toBeDisabled();
    });

    it("resetting the deck asks first, then shows the new piles", async () => {
      const d = own();
      show([d], []);
      renderEditor([d], { owner: STORY });
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Reset deck" }));
      expect(
        await screen.findByText(
          "Every card of this deck goes back, from every hand in this story too, except hands in completed scenes.",
        ),
      ).toBeVisible();
      expect(sa_resetDeck.mock.calls).toHaveLength(0);
      await user.click(screen.getByRole("button", { name: "Reset" }));
      await waitFor(() => expect(sa_resetDeck.mock.calls[0].arguments).toEqual([4, 1]));
      expect(await screen.findByText("In deck: 12")).toBeVisible();
    });

    it("shows an error from the piles inline", async () => {
      sa_shuffleDiscardIn.mock.mockImplementationOnce(async () => ({
        ok: false,
        error: "That deck is not in play in this story.",
      }));
      const d = own();
      show([d], []);
      renderEditor([d], { owner: STORY });
      await userEvent
        .setup()
        .click(await screen.findByRole("button", { name: "Shuffle discard in" }));
      expect(await screen.findByText("That deck is not in play in this story.")).toBeVisible();
    });

    it("the delete warning asks again each time the pointer arrives", async () => {
      const d = own();
      show([d], []);
      sa_cardsOut.mock.mockImplementation(async () => 2);
      renderEditor([d], { owner: STORY });
      const user = userEvent.setup();
      const trash = await screen.findByRole("button", {
        name: `Delete ${d.name}`,
      });
      await user.hover(trash);
      await waitFor(() => expect(sa_cardsOut.mock.calls).toHaveLength(1));
      expect(sa_cardsOut.mock.calls[0].arguments).toEqual([STORY, 1]);
      await user.unhover(trash);
      sa_cardsOut.mock.mockImplementation(async () => 5);
      await user.hover(trash);
      await waitFor(() => expect(sa_cardsOut.mock.calls).toHaveLength(2));
      await user.click(trash);
      expect(await screen.findByText(/5 cards of this deck are out in this story/)).toBeVisible();
      sa_cardsOut.mock.mockImplementation(async () => 0);
    });

    it("offers Add a deck rather than New deck, and a design's editor the other way round", async () => {
      const d = own();
      show([d], []);
      const { unmount } = renderEditor([d], {
        owner: STORY,
        addDeck: choices,
      });
      expect(screen.getByRole("button", { name: "Add a deck" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New deck" })).toBeNull();
      unmount();

      show([deck()], []);
      renderEditor([deck()]);
      expect(screen.getByRole("button", { name: "New deck" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add a deck" })).toBeNull();
      // Let its load land inside the test.
      expect(await screen.findByText("This deck has no cards yet.")).toBeVisible();
    });

    it("Add a deck copies a design of the system's set, then opens the copy", async () => {
      const first = own({ idDeck: 1, name: "Monsters" });
      const copy = own({
        idDeck: 30,
        name: "Basic D&D Spells",
        source: {
          idDeckDesign: -1,
          name: "Basic D&D Spells",
          copiedVersion: 3,
          currentVersion: 3,
        },
      });
      show([first], []);
      loaded[30] = {
        deck: copy,
        cards: [card({ id: 300, idDeck: 30, title: "Bless" })],
        cardTypes: [],
      };
      renderEditor([first], { owner: STORY, addDeck: choices });
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Add a deck" }));
      const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
      // The system's set first, then every other design.
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((button) => button.textContent)
          .filter((text) => text?.includes("·")),
      ).toEqual(["Basic D&D Spells · v3 · 201 cards", "Arcane relics · v1 · 12 cards"]);
      await user.click(
        within(dialog).getByRole("button", {
          name: "Basic D&D Spells · v3 · 201 cards",
        }),
      );

      await waitFor(() => expect(sa_addDeck.mock.calls[0]?.arguments).toEqual([4, -1]));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Deck" })).toHaveDisplayValue(
          "Basic D&D Spells",
        ),
      );
      expect(await titles()).toEqual(["Bless"]);
      expect(
        within(screen.getByRole("combobox", { name: "Deck" }))
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["Basic D&D Spells", "Monsters"]);
    });

    it("Blank deck asks for a deck made from nothing", async () => {
      const blank = own({ idDeck: 31, name: "New deck" });
      loaded[31] = { deck: blank, cards: [], cardTypes: [] };
      sa_addDeck.mock.mockImplementationOnce(async () => ({
        ok: true,
        idDeck: 31,
      }));
      renderEditor([], { owner: STORY, addDeck: choices });
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Add a deck" }));
      const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
      await user.click(within(dialog).getByRole("button", { name: /^Blank deck/ }));
      await waitFor(() => expect(sa_addDeck.mock.calls[0]?.arguments).toEqual([4, null]));
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Deck" })).toHaveDisplayValue("New deck"),
      );
    });
  });

  describe("stat blocks needed", () => {
    const NEEDS_NOTE = "No system has a stat block template yet.";

    async function openNew() {
      renderEditor([]);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "New deck" }));
      const dialog = await screen.findByRole("dialog", { name: "New deck" });
      return { user, dialog };
    }

    async function openEdit(d: Deck, props: Parameters<typeof renderEditor>[1] = {}) {
      show([d], []);
      renderEditor([d], props);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: `Edit ${d.name}` }));
      const dialog = await screen.findByRole("dialog", { name: "Edit deck" });
      return { user, dialog };
    }

    it("a design picks the stat blocks it needs, a system and then one of its stat blocks", async () => {
      const { user, dialog } = await openNew();

      expect(await within(dialog).findByText("Stat blocks needed")).toBeVisible();
      await user.selectOptions(
        await within(dialog).findByRole("combobox", { name: "System" }),
        // By value: user-event matches an option's text as HTML, where & is &amp;.
        String(DND.idSystem),
      );
      await user.selectOptions(
        within(dialog).getByRole("combobox", { name: "Stat block" }),
        "stats",
      );
      await user.click(within(dialog).getByRole("button", { name: "Add stat block" }));

      expect(within(dialog).getByText("Dungeons & Dragons (Basic) · stats")).toBeVisible();
      expect(
        within(dialog).getByRole("button", {
          name: "Remove Dungeons & Dragons (Basic) · stats",
        }),
      ).toBeVisible();
      expect(within(dialog).queryByRole("option", { name: "Stats (stats)" })).toBeNull();
      expect(within(dialog).getByRole("option", { name: "Attack (attack)" })).toBeInTheDocument();

      await user.type(within(dialog).getByLabelText("Name"), "Fresh");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
        statBlockNeeds: [{ idSystem: -122, group: "stats" }],
      });
      const sent = sa_saveDeck.mock.calls[0].arguments[0] as {
        statBlockNeeds: object[];
      };
      expect(sent.statBlockNeeds[0]).not.toHaveProperty("label");
    });

    it("a system with nothing left to offer is let go, and does not come back when a need is removed", async () => {
      const { user, dialog } = await openNew();
      await user.selectOptions(
        await within(dialog).findByRole("combobox", { name: "System" }),
        String(DND.idSystem),
      );
      for (const group of ["stats", "attack"]) {
        await user.selectOptions(
          within(dialog).getByRole("combobox", { name: "Stat block" }),
          group,
        );
        await user.click(within(dialog).getByRole("button", { name: "Add stat block" }));
      }
      const select = within(dialog).getByRole("combobox", { name: "System" });
      expect(select).toHaveValue("");

      await user.click(
        within(dialog).getByRole("button", {
          name: "Remove Dungeons & Dragons (Basic) · stats",
        }),
      );
      expect(within(dialog).getByRole("combobox", { name: "System" })).toHaveValue("");
    });

    it("a story's deck offers its story's template alone, each stat block by its label and name", async () => {
      // A stat block whose template gives it no label of its own reads as
      // its name (sa_listStatBlockChoices fills the label with it).
      statBlockChoices = [
        {
          ...DND,
          groups: [
            { name: "stats", label: "Stats" },
            { name: "attack", label: "attack" },
          ],
        },
      ];
      const { dialog } = await openEdit(deck({ owner: STORY }), {
        owner: STORY,
      });

      const select = await within(dialog).findByRole("combobox", {
        name: "Stat block",
      });
      expect(within(dialog).queryByRole("combobox", { name: "System" })).toBeNull();
      expect(
        within(select)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["", "Stats (stats)", "attack"]);
      expect(sa_listStatBlockChoices.mock.calls[0].arguments).toEqual([STORY]);
    });

    it("removing a need saves the deck without it", async () => {
      const d = deck({
        statBlockNeeds: [
          {
            idSystem: -122,
            group: "stats",
            label: "Dungeons & Dragons (Basic) · stats",
          },
          {
            idSystem: -122,
            group: "attack",
            label: "Dungeons & Dragons (Basic) · attack",
          },
        ],
      });
      const { user, dialog } = await openEdit(d);

      await user.click(
        within(dialog).getByRole("button", {
          name: "Remove Dungeons & Dragons (Basic) · attack",
        }),
      );
      expect(within(dialog).queryByText("Dungeons & Dragons (Basic) · attack")).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      const sent = sa_saveDeck.mock.calls[0].arguments[0] as {
        statBlockNeeds: unknown[];
      };
      expect(sent.statBlockNeeds).toEqual([{ idSystem: -122, group: "stats" }]);
    });

    it("a need whose system is gone keeps its label", async () => {
      const d = deck({
        statBlockNeeds: [{ idSystem: -999, group: "stats", label: "A deleted system · stats" }],
      });
      const { dialog } = await openEdit(d);
      expect(within(dialog).getByText("A deleted system · stats")).toBeVisible();
    });

    it("with nothing to pick, the form says so", async () => {
      statBlockChoices = [];
      const first = await openNew();
      expect(await within(first.dialog).findByText(NEEDS_NOTE)).toBeVisible();
      expect(within(first.dialog).queryByRole("button", { name: "Add stat block" })).toBeNull();
    });

    it("a story's deck with no template says so", async () => {
      statBlockChoices = [];
      const { dialog } = await openEdit(deck({ owner: STORY }), {
        owner: STORY,
      });
      expect(
        await within(dialog).findByText("This story has no stat block template."),
      ).toBeVisible();
    });

    it("shows a refusal of one need, which names a path under it", async () => {
      sa_saveDeck.mock.mockImplementationOnce(async () => ({
        ok: false,
        errors: {
          "statBlockNeeds.1.group": "This deck already needs a stat block named stats.",
        },
      }));
      const d = deck({
        statBlockNeeds: [
          { idSystem: -122, group: "stats", label: "Dungeons & Dragons (Basic) · stats" },
        ],
      });
      const { user, dialog } = await openEdit(d);
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(
        await within(dialog).findByText("This deck already needs a stat block named stats."),
      ).toBeVisible();
    });

    it("a failed load offers no adding but keeps the needs removable", async () => {
      sa_listStatBlockChoices.mock.mockImplementationOnce(async () => {
        throw new Error("down");
      });
      const d = deck({
        statBlockNeeds: [{ idSystem: -5, group: "attributes", label: "Palladium · attributes" }],
      });
      const { dialog } = await openEdit(d);
      expect(
        await within(dialog).findByText("The stat blocks to pick from could not be loaded."),
      ).toBeVisible();
      expect(within(dialog).queryByText(NEEDS_NOTE)).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Add stat block" })).toBeNull();
      expect(
        within(dialog).getByRole("button", {
          name: "Remove Palladium · attributes",
        }),
      ).toBeVisible();
    });
  });
});
