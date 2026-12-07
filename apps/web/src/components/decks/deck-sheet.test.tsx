import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { CardType, Deck, DeckCardData, StatBlockChoice } from "@/components/decks/actions";
import type { DeckOrder, DeckOwner } from "@/lib/deck-schemas";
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
  idDeck: 5,
  owner: DESIGNS,
  name: "Basic D&D Spells",
  description: "Every spell a cleric or magic user can learn.",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: order(),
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

const cardType = (over: Partial<CardType> = {}): CardType => ({
  idCardType: 9,
  typeTitle: "Ability",
  details: "",
  tags: [],
  cardCount: 0,
  ...over,
});

// What the server holds: sa_getDeck answers it, and a save replaces its
// deck, or makes design 8 when there is none.
type Held = { deck: Deck; cards: DeckCardData[]; cardTypes: CardType[] };
let held: Held | null = null;
// It answers a moment later, as over the network: the sheet hides the page
// behind it a frame after it opens, and rows drawn before that would have
// their popovers, which open at the end of the page, hidden with it.
const sa_getDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return held;
});
const sa_saveDeck = mock.fn(
  async (input: {
    idDeck?: number;
    name: string;
    statBlockNeeds?: unknown[];
  }): Promise<unknown> => {
    const saved = deck({ idDeck: input.idDeck ?? 8, name: input.name, version: 4 });
    held = { deck: saved, cards: held?.cards ?? [], cardTypes: held?.cardTypes ?? [] };
    return { ok: true, deck: saved };
  },
);
const sa_saveCard = mock.fn(async (_owner: DeckOwner, _input: unknown): Promise<unknown> => ({
  ok: true,
  card: card(),
}));
const sa_deleteCard = mock.fn(async (_owner: DeckOwner, _id: number): Promise<unknown> => ({
  ok: true,
}));
const sa_moveCard = mock.fn(
  async (_owner: DeckOwner, _id: number, _delta: -1 | 1, _grouped: boolean) => ({
    ok: true as const,
  }),
);
// Stands in for search_text: a card's title and tags, case ignored.
const sa_searchCards = mock.fn(async (_owner: DeckOwner, _idDeck: number, needle: string) =>
  (held?.cards ?? [])
    .filter((one) =>
      [one.title, ...one.tags].join(" ").toLowerCase().includes(needle.toLowerCase()),
    )
    .map((one) => one.id),
);
// How many copies of a card are out, which its trashcan asks before it is pressed.
let out = 0;
const sa_cardsOutOfCard = mock.fn(async (_owner: DeckOwner, _id: number) => out);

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
const sa_resetDeck = mock.fn(async (_idStory: number, _idDeck: number) => ({
  ok: true as const,
  piles: { inDeck: 12, inHands: 0, discard: 0 },
}));

// The Card types section reads its deck's types itself.
const sa_listCardTypes = mock.fn(
  async (_owner: DeckOwner, _idDeck: number) => held?.cardTypes ?? [],
);
const sa_saveCardType = mock.fn(async (_owner: DeckOwner, _input: unknown): Promise<unknown> => ({
  ok: true,
  cardType: cardType(),
}));

// Update, from a copy's line by its name (the dialog has its own test).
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

const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));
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
        sa_listStatBlockChoices,
        sa_searchCards,
        sa_cardsOutOfCard,
        sa_deleteCard,
        sa_moveCard,
        sa_saveCard,
        sa_listRollStats: async () => [],
        sa_shuffleDiscardIn,
        sa_resetDeck,
      },
    });
    mock.module("./card-type-actions", {
      namedExports: {
        sa_listCardTypes,
        sa_saveCardType,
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
        sa_getDeckUpdate,
        sa_updateDeckFromDesign,
        sa_replaceDeckFromDesign: noop,
      },
    });
    // The picture field talks to the uploads actions, which these tests are not about.
    mock.module("@/components/uploads/holder-pictures", {
      namedExports: { HolderPictures: () => <p>Pictures stub</p> },
    });
    // The card list keeps its view among the user's preferences.
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference },
    });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ DeckSheet } = await import("./deck-sheet"));
  });

  beforeEach(() => {
    held = { deck: deck(), cards: [card()], cardTypes: [] };
    piles = { inDeck: 7, inHands: 2, discard: 3 };
    out = 0;
    deckUpdate = null;
    statBlockChoices = [DND, PALLADIUM];
    for (const fn of [
      sa_getDeck,
      sa_saveDeck,
      sa_saveCard,
      sa_deleteCard,
      sa_moveCard,
      sa_searchCards,
      sa_cardsOutOfCard,
      sa_getDeckPiles,
      sa_shuffleDiscardIn,
      sa_resetDeck,
      sa_listCardTypes,
      sa_saveCardType,
      sa_getDeckUpdate,
      sa_updateDeckFromDesign,
      sa_listStatBlockChoices,
      sa_setUserPreference,
      onChanged,
      onClose,
    ]) {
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

  /** Opens the sheet on a deck the server holds with these cards and card types, its details open. */
  const openDeck = (d: Deck, cards: DeckCardData[] = [card()], cardTypes: CardType[] = []) => {
    held = { deck: d, cards, cardTypes };
    return renderSheet({ owner: d.owner, deck: d });
  };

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

  /** The titles in the card table's first column, in row order, past the headings. */
  async function titles() {
    const table = await screen.findByRole("table", { name: "Cards" });
    const [, ...bodies] = within(table).getAllByRole("rowgroup");
    return bodies
      .flatMap((body) => within(body).getAllByRole("row"))
      .map((row) => within(row).queryAllByRole("cell")[0]?.textContent)
      .filter((title) => title !== undefined);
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

  describe("the cards", () => {
    it("shows the cards in the deck's order", async () => {
      // As sa_getDeck sends them: already in the deck's order.
      openDeck(deck({ order: order({ sortDescending: true }) }), [
        card({ id: 3, title: "Charlie" }),
        card({ id: 2, title: "Bravo" }),
        card({ id: 1, title: "Alpha" }),
      ]);
      expect(await titles()).toEqual(["Charlie", "Bravo", "Alpha"]);
    });

    it("the tag filter narrows the table", async () => {
      openDeck(deck(), [
        card({ id: 1, title: "Alpha", tags: ["fire"] }),
        card({ id: 2, title: "Bravo", tags: ["ice"] }),
      ]);
      expect(await titles()).toEqual(["Alpha", "Bravo"]);
      await userEvent
        .setup()
        .selectOptions(screen.getByRole("combobox", { name: "Filter by tag" }), "ice");
      expect(await titles()).toEqual(["Bravo"]);
    });

    it("Preview opens the card's face in a popover, which turns over to its properties", async () => {
      const source = "https://example.com/alpha";
      openDeck(deck(), [
        card({
          id: 1,
          title: "Alpha",
          tags: ["fire"],
          properties: { level: 3, source_link: source },
        }),
      ]);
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

    it("the filter box hides the cards the search leaves out, by title or tag", async () => {
      // In the deck's order (Title), as sa_getDeck answers.
      openDeck(deck({ owner: STORY }), [
        card({ id: 3, title: "Bless", tags: [] }),
        card({ id: 1, title: "Cure Light Wounds", tags: ["reversible"] }),
        card({ id: 2, title: "Light", tags: [] }),
      ]);
      const user = userEvent.setup();
      expect(await titles()).toEqual(["Bless", "Cure Light Wounds", "Light"]);

      const box = screen.getByRole("searchbox", { name: "Filter cards" });
      await user.type(box, "light");
      await waitFor(async () => expect(await titles()).toEqual(["Cure Light Wounds", "Light"]));
      expect(sa_searchCards.mock.calls.at(-1)?.arguments).toEqual([STORY, 5, "light"]);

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

    it("up/down appear only in Manual order", async () => {
      const cards = [
        card({ id: 1, title: "Alpha", sortOrder: 1 }),
        card({ id: 2, title: "Bravo", sortOrder: 2 }),
      ];
      const user = userEvent.setup();
      const { unmount } = openDeck(deck({ order: order({ sortColumn: "sort_order" }) }), cards);

      await titles();
      expect(screen.getAllByRole("button", { name: /^Move .* up$/ })).toHaveLength(2);
      await user.click(screen.getByRole("button", { name: "Move Bravo up" }));
      await waitFor(() =>
        expect(sa_moveCard.mock.calls[0]?.arguments).toEqual([DESIGNS, 2, -1, true]),
      );
      unmount();

      openDeck(deck(), cards);
      await titles();
      expect(screen.queryByRole("button", { name: /^Move / })).not.toBeInTheDocument();
    });

    it("up and down stop at the edge of a group, where a swap would show nothing", async () => {
      // As sa_getDeck sends them: the fire group first, then the rest.
      openDeck(deck({ order: order({ groupBy: ["property:school"], sortColumn: "sort_order" }) }), [
        card({ id: 1, title: "Alpha", properties: { school: "fire" }, sortOrder: 1 }),
        card({ id: 2, title: "Bravo", properties: { school: "fire" }, sortOrder: 2 }),
        card({ id: 3, title: "Charlie", properties: { school: "ice" }, sortOrder: 3 }),
        card({ id: 4, title: "Delta", properties: { school: "ice" }, sortOrder: 4 }),
      ]);
      const user = userEvent.setup();
      await titles();
      const button = (name: string) => screen.getByRole("button", { name });

      for (const name of [
        "Move Alpha up",
        "Move Bravo down",
        "Move Charlie up",
        "Move Delta down",
      ]) {
        expect(button(name)).toHaveAttribute("aria-disabled", "true");
      }
      for (const name of [
        "Move Alpha down",
        "Move Bravo up",
        "Move Charlie down",
        "Move Delta up",
      ]) {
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
        openDeck(grouped(), spells);
        expect(await headings()).toEqual(["Level 1", "Level 3", "No level"]);
        expect(await titles()).toEqual(["Bless", "Sleep", "Fireball", "Cantrip"]);
      });

      it("Filter hides a value's cards and its heading", async () => {
        openDeck(grouped(), spells);
        await titles();
        const user = userEvent.setup();
        await user.click(screen.getByRole("button", { name: /^Filter/ }));
        await user.click(await screen.findByRole("checkbox", { name: /^Level 1/ }));
        await waitFor(async () => expect(await headings()).toEqual(["Level 3", "No level"]));
        expect(await titles()).toEqual(["Fireball", "Cantrip"]);
        expect(sa_setUserPreference.mock.callCount()).toBe(1);
      });

      it("Ungroup lists every card by the sort field alone, and moves follow that list", async () => {
        openDeck(grouped(), spells);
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

    it("a card's trashcan asks again how many of its copies are out each time the pointer arrives", async () => {
      out = 2;
      const d = deck({ owner: STORY });
      openDeck(d, [card({ id: 1, title: "Alpha" })]);
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: d.name });
      await titles();
      const trash = screen.getByRole("button", { name: "Delete Alpha" });

      await user.hover(trash);
      await waitFor(() => expect(sa_cardsOutOfCard.mock.callCount()).toBe(1));
      expect(sa_cardsOutOfCard.mock.calls[0].arguments).toEqual([STORY, 1]);
      // Away to the sheet's title: the page behind the sheet takes no pointer.
      await user.hover(within(sheet).getByRole("heading", { name: d.name }));
      out = 5;
      await user.hover(trash);
      await waitFor(() => expect(sa_cardsOutOfCard.mock.callCount()).toBe(2));
      await user.click(trash);
      const question = await screen.findByRole("dialog", { name: "Delete Alpha?" });
      expect(question).toHaveTextContent(/\b5\b/);
    });
  });

  describe("the card dialog", () => {
    /** Opens New card on the open deck, once it has been read. */
    async function newCard(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole("button", { name: "New card" }));
      return screen.findByRole("dialog", { name: "New card" });
    }

    it("offers Copies on a supply deck's cards alone", async () => {
      const user = userEvent.setup();
      const { unmount } = openDeck(deck());
      const standard = await newCard(user);
      expect(within(standard).queryByLabelText("Copies")).not.toBeInTheDocument();
      unmount();

      openDeck(deck({ kind: "SUPPLY" }));
      const supply = await newCard(user);
      expect(within(supply).getByLabelText("Copies")).toBeInTheDocument();
    });

    it("offers the deck's own card types, and saves the one chosen", async () => {
      openDeck(
        deck(),
        [],
        [
          cardType({ idCardType: 21, typeTitle: "Fighter" }),
          cardType({ idCardType: 22, typeTitle: "Thief" }),
        ],
      );
      const user = userEvent.setup();
      const dialog = await newCard(user);
      const types = within(dialog).getByRole("combobox", { name: "Card type" });
      expect(
        within(types)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["None", "Fighter", "Thief"]);

      await user.type(within(dialog).getByLabelText("Title"), "Backstab");
      await user.selectOptions(types, "Thief");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
      expect(sa_saveCard.mock.calls[0].arguments).toEqual([
        DESIGNS,
        expect.objectContaining({ idDeck: 5, title: "Backstab", idCardType: 22 }),
      ]);
    });

    it("a refusal on copies shows on the field", async () => {
      sa_saveCard.mock.mockImplementationOnce(async () => ({
        ok: false,
        errors: { copies: "Copies cannot go below the 4 dealt." },
      }));
      openDeck(deck({ owner: STORY, kind: "SUPPLY", name: "Potions" }), []);
      const user = userEvent.setup();
      const dialog = await newCard(user);
      await user.type(within(dialog).getByLabelText("Title"), "Healing");
      await user.type(within(dialog).getByLabelText("Copies"), "2");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(
        await within(dialog).findByText("Copies cannot go below the 4 dealt."),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Copies")).toBeInvalid();
      expect(sa_saveCard.mock.calls[0].arguments).toEqual([
        STORY,
        expect.objectContaining({ idDeck: 5, title: "Healing", copies: 2 }),
      ]);
    });

    async function newSupplyCard() {
      openDeck(deck({ kind: "SUPPLY", name: "Potions" }), []);
      const user = userEvent.setup();
      const dialog = await newCard(user);
      await user.type(within(dialog).getByLabelText("Title"), "Healing");
      return { user, dialog };
    }

    it("blank Copies and blank Counter max are sent as null", async () => {
      const { user, dialog } = await newSupplyCard();
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
      expect(sa_saveCard.mock.calls[0].arguments[1]).toMatchObject({
        copies: null,
        counterMax: null,
      });
    });

    it("a non-numeric Copies marks the field invalid and saves nothing", async () => {
      const { user, dialog } = await newSupplyCard();
      await user.type(within(dialog).getByLabelText("Copies"), "abc");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(within(dialog).getByLabelText("Copies")).toBeInvalid());
      expect(sa_saveCard.mock.callCount()).toBe(0);
    });
  });

  describe("Deck Details", () => {
    it("offers Spent cards return directly on a supply deck alone", async () => {
      const switchName = { name: "Spent cards return directly" };
      const user = userEvent.setup();
      const { unmount } = openDeck(deck());
      await firstCard();
      expect(screen.queryByRole("switch", switchName)).not.toBeInTheDocument();
      // Choosing Supply in the form offers it too.
      await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "Supply");
      expect(screen.getByRole("switch", switchName)).toBeInTheDocument();
      unmount();

      openDeck(deck({ kind: "SUPPLY" }));
      expect(await screen.findByRole("switch", switchName)).toBeInTheDocument();
    });

    it("a new design starts ungrouped, Title ascending, with no card types, and saves that untouched", async () => {
      held = null;
      renderSheet({ deck: null });
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: "New deck" });

      expect(within(sheet).queryByRole("combobox", { name: /^Grouping / })).toBeNull();
      expect(within(sheet).getByRole("combobox", { name: "Sort by" })).toHaveValue("title");
      expect(within(sheet).queryByRole("combobox", { name: "Sort by property" })).toBeNull();
      expect(within(sheet).getByRole("combobox", { name: "Direction" })).toHaveValue("asc");
      // A deck that is not saved yet has no card types to keep.
      expect(within(sheet).queryByRole("group", { name: "Card types" })).toBeNull();

      await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "Fresh");
      await user.click(within(sheet).getByRole("button", { name: "Save details" }));
      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
        owner: DESIGNS,
        name: "Fresh",
        groupBy: [],
        sortColumn: "title",
        sortDescending: false,
      });
      expect(sa_saveDeck.mock.calls[0].arguments[0]).not.toHaveProperty(
        "idDeck",
        expect.anything(),
      );
    });

    it("once a new design is saved its card types can be added, and a second save changes the deck it made", async () => {
      held = null;
      renderSheet({ deck: null });
      const user = userEvent.setup();
      await user.type(await screen.findByRole("textbox", { name: "Name" }), "Fresh");
      await user.click(screen.getByRole("button", { name: "Save details" }));

      const sheet = await screen.findByRole("dialog", { name: "Fresh" });
      const types = await within(sheet).findByRole("group", { name: "Card types" });
      await waitFor(() =>
        expect(sa_listCardTypes.mock.calls.at(-1)?.arguments).toEqual([DESIGNS, 8]),
      );
      expect(within(types).getByRole("button", { name: "New card type" })).toBeInTheDocument();

      await user.click(within(sheet).getByRole("button", { name: "Save details" }));
      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(2));
      expect(sa_saveDeck.mock.calls[1].arguments[0]).toMatchObject({ idDeck: 8 });
    });

    it("groups by card type and then a property, sorts by another property, and saves them", async () => {
      held = null;
      renderSheet({ deck: null });
      const user = userEvent.setup();
      await user.type(await screen.findByRole("textbox", { name: "Name" }), "Spells");

      await user.click(screen.getByRole("button", { name: "Add grouping" }));
      await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 1" }), "card_type");
      await user.click(screen.getByRole("button", { name: "Add grouping" }));
      await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 2" }), "property");
      await user.type(screen.getByRole("combobox", { name: "Grouping 2 property" }), "level");
      await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "property");
      await user.type(screen.getByRole("combobox", { name: "Sort by property" }), "range");
      await user.click(screen.getByRole("button", { name: "Save details" }));

      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
        groupBy: ["card_type", "property:level"],
        sortColumn: "property:range",
      });
    });

    it("moves and removes a grouping, and adds no more than three", async () => {
      openDeck(deck({ order: order({ groupBy: ["card_type", "kind", "property:level"] }) }));
      const user = userEvent.setup();
      await screen.findByRole("button", { name: "New card" });

      expect(screen.queryByRole("button", { name: "Add grouping" })).toBeNull();
      expect(screen.getByRole("combobox", { name: "Grouping 3 property" })).toHaveValue("level");
      await user.click(screen.getByRole("button", { name: "Move grouping 2 up" }));
      await user.click(screen.getByRole("button", { name: "Remove grouping 3" }));
      expect(screen.getByRole("button", { name: "Add grouping" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Save details" }));

      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(sa_saveDeck.mock.calls[0].arguments[0]).toMatchObject({
        groupBy: ["kind", "card_type"],
      });
    });

    it("a property grouping needs its key, and a refusal of the groupings shows on them", async () => {
      sa_saveDeck.mock.mockImplementationOnce(async () => ({
        ok: false,
        errors: { groupBy: "Group by at most 3 fields." },
      }));
      openDeck(deck());
      const user = userEvent.setup();
      await firstCard();

      await user.click(screen.getByRole("button", { name: "Add grouping" }));
      await user.selectOptions(screen.getByRole("combobox", { name: "Grouping 1" }), "property");
      await user.click(screen.getByRole("button", { name: "Save details" }));
      expect(screen.getByRole("combobox", { name: "Grouping 1 property" })).toBeInvalid();
      expect(sa_saveDeck.mock.callCount()).toBe(0);

      await user.type(screen.getByRole("combobox", { name: "Grouping 1 property" }), "level");
      await user.click(screen.getByRole("button", { name: "Save details" }));
      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(await screen.findByText("Group by at most 3 fields.")).toBeInTheDocument();
    });

    it("a refusal on kind shows on the Kind field", async () => {
      sa_saveDeck.mock.mockImplementationOnce(async () => ({
        ok: false,
        errors: { kind: "Return every card of this deck before changing its kind." },
      }));
      openDeck(deck());
      const user = userEvent.setup();
      await firstCard();
      await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "Supply");
      await user.click(screen.getByRole("button", { name: "Save details" }));

      expect(
        await screen.findByText("Return every card of this deck before changing its kind."),
      ).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Kind" })).toBeInvalid();
    });

    it("keeps a design's card types beside its settings, and a design shows no piles", async () => {
      openDeck(
        deck(),
        [card()],
        [
          cardType({ idCardType: 11, typeTitle: "Cleric", cardCount: 56 }),
          cardType({ idCardType: 12, typeTitle: "Druid", cardCount: 28 }),
        ],
      );
      const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });
      await firstCard();
      expect(screen.queryByText(/In hands/)).toBeNull();
      expect(sa_getDeckPiles.mock.callCount()).toBe(0);

      const types = within(sheet).getByRole("group", { name: "Card types" });
      expect(await within(types).findByText("Cleric")).toBeInTheDocument();
      expect(within(types).getByText("Druid")).toBeInTheDocument();
      expect(sa_listCardTypes.mock.calls[0].arguments).toEqual([DESIGNS, 5]);
    });

    it("a card type added in the details reaches the card dialog", async () => {
      openDeck(deck({ owner: STORY, name: "House spells" }), [card()], []);
      const nightElf = cardType({ idCardType: 40, typeTitle: "Night elf" });
      sa_saveCardType.mock.mockImplementationOnce(async () => {
        // The deck as the server now has it, which the sheet reads again.
        if (held) held = { ...held, cardTypes: [nightElf] };
        return { ok: true, cardType: nightElf };
      });
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: "House spells" });
      await firstCard();

      const types = within(sheet).getByRole("group", { name: "Card types" });
      await user.click(within(types).getByRole("button", { name: "New card type" }));
      await user.type(within(types).getByLabelText("Title"), "Night elf");
      await user.click(within(types).getByRole("button", { name: "Save card type" }));
      await waitFor(() =>
        expect(sa_saveCardType.mock.calls[0]?.arguments).toEqual([
          STORY,
          { idDeck: 5, typeTitle: "Night elf", details: "", tags: [] },
        ]),
      );
      expect(await within(types).findByText("Night elf")).toBeInTheDocument();
      await waitFor(() => expect(sa_getDeck.mock.callCount()).toBe(2));

      await user.click(within(sheet).getByRole("button", { name: "New card" }));
      const dialog = await screen.findByRole("dialog", { name: "New card" });
      expect(
        within(within(dialog).getByRole("combobox", { name: "Card type" }))
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["None", "Night elf"]);
    });
  });

  describe("the version and where a copy came from", () => {
    /** The open deck as the server has it after one more save, a day later. */
    function savedOnce() {
      if (!held) return;
      held = {
        ...held,
        deck: {
          ...held.deck,
          version: held.deck.version + 1,
          editedAt: new Date("2026-12-01T12:00:00Z"),
        },
      };
    }

    it("follows a card saved: the version by the deck's name moves with it", async () => {
      const d = deck({ owner: STORY });
      openDeck(d, [card({ id: 1, title: "Alpha" })]);
      sa_saveCard.mock.mockImplementationOnce(async () => {
        savedOnce();
        return { ok: true, card: card({ id: 1, title: "Alpha prime" }) };
      });
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: d.name });
      await firstCard();
      expect(nameLine(sheet, d.name).getByText(/^v3 · edited/)).toHaveTextContent(
        "v3 · edited Nov 30, 2026",
      );

      await user.click(within(sheet).getByRole("button", { name: "Edit Alpha" }));
      const dialog = await screen.findByRole("dialog", { name: "Edit card" });
      await user.clear(within(dialog).getByLabelText("Title"));
      await user.type(within(dialog).getByLabelText("Title"), "Alpha prime");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
      await waitFor(() =>
        expect(nameLine(sheet, d.name).getByText(/^v4 · edited/)).toHaveTextContent(
          "v4 · edited Dec 1, 2026",
        ),
      );
      expect(sa_getDeck.mock.calls.at(-1)?.arguments).toEqual([STORY, 5]);
    });

    it("follows a card deleted: the version by the deck's name moves with it", async () => {
      const d = deck({ owner: STORY });
      openDeck(d, [card({ id: 1, title: "Alpha" }), card({ id: 2, title: "Bravo" })]);
      sa_deleteCard.mock.mockImplementationOnce(async () => {
        savedOnce();
        if (held) held = { ...held, cards: held.cards.filter((one) => one.id !== 2) };
        return { ok: true };
      });
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: d.name });
      await firstCard();

      await user.click(within(sheet).getByRole("button", { name: "Delete Bravo" }));
      const question = await screen.findByRole("dialog", { name: "Delete Bravo?" });
      await user.click(within(question).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(sa_deleteCard.mock.calls.at(-1)?.arguments).toEqual([STORY, 2]));
      await waitFor(() =>
        expect(nameLine(sheet, d.name).getByText(/^v4 · edited/)).toHaveTextContent(
          "v4 · edited Dec 1, 2026",
        ),
      );
      expect(await titles()).toEqual(["Alpha"]);
    });

    it("offers Update once a copy's design has moved on, and none when it has not or was deleted", async () => {
      const copy = (copiedVersion: number, currentVersion: number | null) =>
        deck({
          owner: STORY,
          name: "Cleric spells",
          source: {
            idDeckDesign: currentVersion === null ? null : -1,
            name: currentVersion === null ? null : "Basic D&D Spells",
            copiedVersion,
            currentVersion,
          },
        });

      for (const [copied, current, offered] of [
        [3, 5, true],
        [5, 5, false],
        [3, null, false],
      ] as const) {
        const { unmount } = openDeck(copy(copied, current));
        const sheet = await screen.findByRole("dialog", { name: "Cleric spells" });
        await firstCard();
        // Every copy says where it came from behind the info icon.
        expect(
          nameLine(sheet, "Cleric spells").getByRole("button", { name: "About this deck" }),
        ).toBeVisible();
        expect(within(sheet).queryAllByRole("button", { name: "Update" })).toHaveLength(
          offered ? 1 : 0,
        );
        unmount();
      }
    });

    it("a deck neither copied from a design nor in a set has no info icon", async () => {
      const { unmount } = openDeck(deck());
      await firstCard();
      expect(screen.queryByRole("button", { name: "About this deck" })).toBeNull();
      unmount();

      openDeck(deck({ owner: STORY }));
      await firstCard();
      expect(screen.queryByRole("button", { name: "About this deck" })).toBeNull();
    });

    it("Update reads the deck again once it took something: its cards, its version and its piles", async () => {
      const source = {
        idDeckDesign: -1,
        name: "Basic D&D Spells",
        copiedVersion: 3,
        currentVersion: 5,
      };
      const copy = deck({ owner: STORY, name: "Cleric spells", version: 4, source });
      openDeck(copy, [card({ id: 1, title: "Alpha" })]);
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
      // The server after the update: Light taken, one save more, at the
      // design's version, and the cards dealt from it returned.
      sa_updateDeckFromDesign.mock.mockImplementationOnce(async () => {
        const updated: Held = {
          deck: { ...copy, version: 5, source: { ...source, copiedVersion: 5 } },
          cards: [card({ id: 1, title: "Alpha" }), card({ id: 2, title: "Light" })],
          cardTypes: [],
        };
        held = updated;
        piles = { inDeck: 9, inHands: 0, discard: 0 };
        return { ok: true, deck: updated.deck };
      });
      const user = userEvent.setup();
      const sheet = await screen.findByRole("dialog", { name: "Cleric spells" });
      expect(await within(sheet).findByText("In hands: 2")).toBeVisible();

      await user.click(within(sheet).getByRole("button", { name: "Update" }));
      const dialog = await screen.findByRole("dialog", { name: "Update Cleric spells" });
      expect(sa_getDeckUpdate.mock.calls[0].arguments).toEqual([5]);
      await within(dialog).findByRole("checkbox", { name: "Take Light" });
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Update Cleric spells" })).toBeNull(),
      );
      expect(sa_updateDeckFromDesign.mock.calls[0].arguments).toEqual([5, 5, 4, ["card:-41"]]);
      await waitFor(async () => expect(await titles()).toEqual(["Alpha", "Light"]));
      expect(nameLine(sheet, "Cleric spells").getByText(/^v5 · edited/)).toBeVisible();
      expect(within(sheet).queryByRole("button", { name: "Update" })).toBeNull();
      // The piles are read again, so the cards the update returned are not shown dealt.
      expect(await within(sheet).findByText("In hands: 0")).toBeVisible();
      expect(within(sheet).getByText("In deck: 9")).toBeVisible();
    });
  });

  describe("a story's deck's piles", () => {
    it("shows the piles and shuffles the discard pile in", async () => {
      openDeck(deck({ owner: STORY }));
      expect(await screen.findByText("In deck: 7")).toBeVisible();
      expect(screen.getByText("In hands: 2")).toBeVisible();
      expect(screen.getByText("Discard pile: 3")).toBeVisible();
      expect(sa_getDeckPiles.mock.calls[0].arguments).toEqual([4, 5]);

      await userEvent.setup().click(screen.getByRole("button", { name: "Shuffle discard in" }));
      expect(await screen.findByText("Discard pile: 0")).toBeVisible();
      expect(screen.getByText("In deck: 10")).toBeVisible();
      expect(sa_shuffleDiscardIn.mock.calls[0].arguments).toEqual([4, 5]);
      expect(screen.getByRole("button", { name: "Shuffle discard in" })).toBeDisabled();
    });

    it("an unlimited deck says so, and an empty discard pile cannot be shuffled in", async () => {
      piles = { inDeck: null, inHands: 0, discard: 0 };
      openDeck(deck({ owner: STORY }));
      expect(await screen.findByText("In deck: unlimited")).toBeVisible();
      expect(screen.getByRole("button", { name: "Shuffle discard in" })).toBeDisabled();
    });

    it("shows an error from the piles inline", async () => {
      sa_shuffleDiscardIn.mock.mockImplementationOnce(async () => ({
        ok: false,
        error: "That deck is not in play in this story.",
      }));
      openDeck(deck({ owner: STORY }));
      await userEvent
        .setup()
        .click(await screen.findByRole("button", { name: "Shuffle discard in" }));
      expect(await screen.findByText("That deck is not in play in this story.")).toBeVisible();
    });
  });

  describe("stat blocks needed", () => {
    const NEEDS_NOTE = "No system has a stat block template yet.";

    /** A new design's sheet. */
    async function openNew() {
      held = null;
      renderSheet({ deck: null });
      const user = userEvent.setup();
      const dialog = await screen.findByRole("dialog", { name: "New deck" });
      return { user, dialog };
    }

    /** The sheet of a deck the server holds, its details open. */
    async function openEdit(d: Deck) {
      openDeck(d, []);
      const user = userEvent.setup();
      const dialog = await screen.findByRole("dialog", { name: d.name });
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

      await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Fresh");
      await user.click(within(dialog).getByRole("button", { name: "Save details" }));
      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      const sent = sa_saveDeck.mock.calls[0].arguments[0];
      expect(sent).toMatchObject({ statBlockNeeds: [{ idSystem: -122, group: "stats" }] });
      expect(sent.statBlockNeeds?.[0]).not.toHaveProperty("label");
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
      expect(within(dialog).getByRole("combobox", { name: "System" })).toHaveValue("");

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
      const { dialog } = await openEdit(deck({ owner: STORY }));

      const select = await within(dialog).findByRole("combobox", { name: "Stat block" });
      expect(within(dialog).queryByRole("combobox", { name: "System" })).toBeNull();
      expect(
        within(select)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["", "Stats (stats)", "attack"]);
      expect(sa_listStatBlockChoices.mock.calls[0].arguments).toEqual([STORY]);
    });

    it("removing a need saves the deck without it", async () => {
      const { user, dialog } = await openEdit(
        deck({
          statBlockNeeds: [
            { idSystem: -122, group: "stats", label: "Dungeons & Dragons (Basic) · stats" },
            { idSystem: -122, group: "attack", label: "Dungeons & Dragons (Basic) · attack" },
          ],
        }),
      );

      await user.click(
        within(dialog).getByRole("button", {
          name: "Remove Dungeons & Dragons (Basic) · attack",
        }),
      );
      expect(within(dialog).queryByText("Dungeons & Dragons (Basic) · attack")).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Save details" }));

      await waitFor(() => expect(sa_saveDeck.mock.callCount()).toBe(1));
      expect(sa_saveDeck.mock.calls[0].arguments[0].statBlockNeeds).toEqual([
        { idSystem: -122, group: "stats" },
      ]);
    });

    it("a need whose system is gone keeps its label", async () => {
      const { dialog } = await openEdit(
        deck({
          statBlockNeeds: [{ idSystem: -999, group: "stats", label: "A deleted system · stats" }],
        }),
      );
      expect(within(dialog).getByText("A deleted system · stats")).toBeVisible();
    });

    it("with nothing to pick, the form says so", async () => {
      statBlockChoices = [];
      const { dialog } = await openNew();
      expect(await within(dialog).findByText(NEEDS_NOTE)).toBeVisible();
      expect(within(dialog).queryByRole("button", { name: "Add stat block" })).toBeNull();
    });

    it("a story's deck with no template says so", async () => {
      statBlockChoices = [];
      const { dialog } = await openEdit(deck({ owner: STORY }));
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
      const { user, dialog } = await openEdit(
        deck({
          statBlockNeeds: [
            { idSystem: -122, group: "stats", label: "Dungeons & Dragons (Basic) · stats" },
          ],
        }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Save details" }));
      expect(
        await within(dialog).findByText("This deck already needs a stat block named stats."),
      ).toBeVisible();
    });

    it("a failed load offers no adding but keeps the needs removable", async () => {
      sa_listStatBlockChoices.mock.mockImplementationOnce(async () => {
        throw new Error("down");
      });
      const { dialog } = await openEdit(
        deck({
          statBlockNeeds: [{ idSystem: -5, group: "attributes", label: "Palladium · attributes" }],
        }),
      );
      expect(
        await within(dialog).findByText("The stat blocks to pick from could not be loaded."),
      ).toBeVisible();
      expect(within(dialog).queryByText(NEEDS_NOTE)).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Add stat block" })).toBeNull();
      expect(
        within(dialog).getByRole("button", { name: "Remove Palladium · attributes" }),
      ).toBeVisible();
    });
  });
});
