import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, settle } from "@/test/act";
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
  order: { sortByTags: false, sortTags: [], sortColumn: "title", sortDescending: false },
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

const systemDecks: StorySystemDecks = {
  systemLabel: "Basic D&D",
  designs: [
    { design: design(), copies: [] },
    { design: design({ idDeckDesign: -2, name: "Loot", version: 1, cardCount: 4 }), copies: [] },
  ],
};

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

let StoryDecks: typeof import("./story-decks").StoryDecks;

describe("StoryDecks", () => {
  before(async () => {
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks, sa_addDeck, sa_deleteDeck, sa_cardsOut },
    });
    ({ StoryDecks } = await import("./story-decks"));
  });

  beforeEach(() => {
    onServer = [];
    out = 0;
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
          onImage={false}
          mutedColor="fg.muted"
          {...props}
        />
        <Toaster />
      </>,
    );

  it("shows the story's decks as tiles, each opening it on the Decks page", async () => {
    renderDecks();
    await settle();

    const region = screen.getByRole("region", { name: "Decks" });
    expect(within(region).getByRole("link", { name: "Open Monsters" })).toHaveAttribute(
      "href",
      "/stories/4/decks?deck=1",
    );
    expect(within(region).getByRole("link", { name: "Manage decks" })).toHaveAttribute(
      "href",
      "/stories/4/decks",
    );
  });

  it("Add deck offers the system's set alone, copies the one chosen and shows the decks again", async () => {
    onServer = [spells, monsters];
    renderDecks();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Add deck" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(within(dialog).queryByRole("button", { name: /^Blank deck/ })).toBeNull();
    expect(within(dialog).getByRole("group", { name: "Basic D&D's decks" })).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "Basic D&D Spells · v3 · 201 cards" }),
    );

    await waitFor(() => expect(sa_addDeck.mock.calls[0]?.arguments).toEqual([4, -1]));
    expect(await screen.findByRole("article", { name: "Basic D&D Spells" })).toBeInTheDocument();
    expect(sa_listDecks.mock.calls[0].arguments).toEqual([STORY]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Add deck is unavailable when the story's system comes with no decks, or it has no system", async () => {
    const { unmount } = renderDecks({ systemDecks: { systemLabel: "Basic D&D", designs: [] } });
    const user = userEvent.setup();
    const add = screen.getByRole("button", { name: "Add deck" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await user.click(add);
    expect(screen.queryByRole("dialog", { name: "Add a deck" })).toBeNull();
    unmount();

    renderDecks({ systemDecks: { systemLabel: null, designs: [] } });
    await settle();
    expect(screen.getByRole("button", { name: "Add deck" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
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
});
