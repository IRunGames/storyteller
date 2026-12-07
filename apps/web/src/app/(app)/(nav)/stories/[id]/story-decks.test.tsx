import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import type { ReactNode } from "react";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { Deck, DesignChoice } from "@/components/decks/actions";
import type { StorySystemDecks } from "@/components/stories/actions";
import type { DeckOwner } from "@/lib/deck-schemas";

const STORY: DeckOwner = { idStory: 4 };

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: 1,
  owner: STORY,
  name: "Monsters",
  description: "",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  order: { groupBy: [], sortColumn: "title", sortDescending: false },
  statBlockNeeds: [],
  version: 1,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 3,
  cardTypeCounts: [],
  canEdit: true,
  ...over,
});

const design = (over: Partial<DesignChoice> = {}): DesignChoice => ({
  idDeckDesign: -1,
  name: "Basic D&D Spells",
  version: 3,
  cardCount: 201,
  systemIds: [-122],
  ...over,
});

const spellsDesign = design();
const lootDesign = design({ idDeckDesign: -2, name: "Loot", version: 1, cardCount: 4 });
const starsDesign = design({ idDeckDesign: -3, name: "Star charts", systemIds: [-9] });

const systemDecks: StorySystemDecks = {
  idSystem: -122,
  systemLabel: "Basic D&D",
  designs: [
    { design: spellsDesign, copies: [] },
    { design: lootDesign, copies: [] },
  ],
};
const designs = [spellsDesign, lootDesign, starsDesign];
const monsters = deck();
const spells = deck({ idDeck: 2, name: "Basic D&D Spells" });

let onServer: Deck[] = [];
const sa_listDecks = mock.fn(async (_owner: DeckOwner) => onServer);
const sa_addDeck = mock.fn(async (_idStory: number, _idDeckDesign: number | null) => ({
  ok: true as const,
  idDeck: 2,
}));
const sa_deleteDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => ({
  ok: true as const,
}));
let out = 0;
const sa_cardsOut = mock.fn(async (_owner: DeckOwner, _idDeck: number) => out);

// The deck's sheet has its own test file; here, which deck it was opened
// on and how, the actions it is given and a change it hands back.
type SheetProps = {
  owner: DeckOwner;
  deck: Deck;
  detailsOpen: boolean;
  actions?: (deck: Deck) => ReactNode;
  onChanged: (deck: Deck) => void;
  onClose: () => void;
};
const sheets: SheetProps[] = [];
function DeckSheet(props: SheetProps) {
  const { deck: shown, actions, onChanged, onClose } = props;
  sheets.push(props);
  return (
    <div role="dialog" aria-label={shown.name}>
      {actions?.(shown)}
      <button type="button" onClick={() => onChanged({ ...shown, name: "Beasts", cardCount: 5 })}>
        Rename
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

let StoryDecks: typeof import("./story-decks").StoryDecks;

describe("StoryDecks", () => {
  before(async () => {
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks, sa_addDeck, sa_deleteDeck, sa_cardsOut },
    });
    mock.module("@/components/decks/deck-sheet", { namedExports: { DeckSheet } });
    ({ StoryDecks } = await import("./story-decks"));
  });

  beforeEach(() => {
    sheets.length = 0;
    onServer = [];
    out = 0;
    window.history.replaceState(null, "", "/stories/4");
    for (const fn of [sa_listDecks, sa_addDeck, sa_deleteDeck, sa_cardsOut]) fn.mock.resetCalls();
  });

  afterEach(clearToasts);

  const renderDecks = (props: Partial<Parameters<typeof StoryDecks>[0]> = {}) =>
    renderWithProviders(
      <>
        <StoryDecks
          idStory={4}
          decks={[monsters]}
          systemDecks={systemDecks}
          designs={designs}
          onImage={false}
          mutedColor="fg.muted"
          {...props}
        />
        <Toaster />
      </>,
    );

  it("shows the story's decks as tiles, each opening it in a sheet with its details folded, and its changes on its tile", async () => {
    renderDecks();
    const user = userEvent.setup();

    const region = screen.getByRole("region", { name: "Decks" });
    expect(within(region).queryByRole("link")).toBeNull();
    await user.click(within(region).getByRole("button", { name: "Open Monsters" }));
    const dialog = await screen.findByRole("dialog", { name: "Monsters" });
    expect(sheets.at(-1)).toMatchObject({ owner: { idStory: 4 }, detailsOpen: false });

    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    const tile = await screen.findByRole("article", { name: "Beasts" });
    expect(within(tile).getByText("5 cards")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Add deck offers a blank deck and every design, the system's set first, then opens the deck it made", async () => {
    onServer = [spells, monsters];
    renderDecks();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Add deck" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(within(dialog).getByRole("button", { name: /^Blank deck/ })).toBeInTheDocument();
    const set = within(dialog).getByRole("group", { name: "Basic D&D's decks" });
    const all = within(dialog).getByRole("group", { name: "All designs" });
    expect(
      within(set)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Basic D&D Spells · v3 · 201 cards", "Loot · v1 · 4 cards"]);
    expect(
      within(all)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Star charts · v3 · 201 cards"]);
    await user.click(
      within(set).getByRole("button", { name: "Basic D&D Spells · v3 · 201 cards" }),
    );

    await waitFor(() => expect(sa_addDeck.mock.calls[0]?.arguments).toEqual([4, -1]));
    expect(await screen.findByRole("article", { name: "Basic D&D Spells" })).toBeInTheDocument();
    expect(sa_listDecks.mock.calls[0].arguments).toEqual([STORY]);
    expect(await screen.findByRole("dialog", { name: "Basic D&D Spells" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add a deck" })).toBeNull();
  });

  it("a story with no system is offered a blank deck and every design", async () => {
    renderDecks({ systemDecks: { idSystem: null, systemLabel: null, designs: [] } });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Add deck" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(within(dialog).getByRole("button", { name: /^Blank deck/ })).toBeInTheDocument();
    expect(
      within(within(dialog).getByRole("group", { name: "All designs" })).getAllByRole("button"),
    ).toHaveLength(3);
  });

  it("keeps the open deck in the address, and takes it off when the sheet closes", async () => {
    renderDecks();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Open Monsters" }));
    await screen.findByRole("dialog", { name: "Monsters" });
    expect(window.location.search).toBe("?deck=1");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("opens the deck a ?deck= address names, and nothing for one that is not the story's", async () => {
    window.history.replaceState(null, "", "/stories/4?deck=1");
    const { unmount } = renderDecks({ openDeck: 1 });
    expect(await screen.findByRole("dialog", { name: "Monsters" })).toBeInTheDocument();
    expect(window.location.search).toBe("?deck=1");
    unmount();

    window.history.replaceState(null, "", "/stories/4?deck=99");
    renderDecks({ openDeck: 99 });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("deletes a deck after asking, warning of its cards out, and takes its tile away", async () => {
    out = 2;
    renderDecks();
    const user = userEvent.setup();

    const tile = screen.getByRole("article", { name: "Monsters" });
    await user.click(within(tile).getByRole("button", { name: "Delete Monsters" }));
    const popover = await screen.findByRole("dialog", { name: "Delete Monsters?" });
    await waitFor(() => expect(sa_cardsOut.mock.callCount()).toBeGreaterThan(0));
    expect(sa_cardsOut.mock.calls[0].arguments).toEqual([STORY, 1]);
    await user.click(within(popover).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(sa_deleteDeck.mock.callCount()).toBe(1));
    expect(sa_deleteDeck.mock.calls[0].arguments).toEqual([STORY, 1]);
    await waitFor(() => expect(screen.queryByRole("article", { name: "Monsters" })).toBeNull());
  });

  it("deletes the open deck from its sheet, after asking, then closes the sheet and takes its tile away", async () => {
    out = 2;
    renderDecks();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Open Monsters" }));
    const sheet = await screen.findByRole("dialog", { name: "Monsters" });
    await user.click(within(sheet).getByRole("button", { name: "Delete deck" }));
    const popover = await screen.findByRole("dialog", { name: "Delete Monsters?" });
    await waitFor(() => expect(sa_cardsOut.mock.callCount()).toBeGreaterThan(0));
    expect(sa_cardsOut.mock.calls[0].arguments).toEqual([STORY, 1]);
    await user.click(within(popover).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(sa_deleteDeck.mock.calls[0]?.arguments).toEqual([STORY, 1]));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Monsters" })).toBeNull());
    expect(screen.queryByRole("article", { name: "Monsters" })).toBeNull();
  });
});
