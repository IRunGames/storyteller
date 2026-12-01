import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { Deck, DesignChoice } from "@/components/decks/actions";

// The page is a server component: its gate and its reads are mocked, and the
// deck editor under it is stood in for by one that shows what it was given,
// since the editor has its own test.
const story = {
  idStory: 4,
  title: "The Keep on the Borderlands",
  systemName: "Basic D&D",
  systemVersion: null,
  variant: null,
  isOwner: true,
};
const decks = [{ idDeck: 30, name: "Cleric spells" }] as Deck[];
const designs: DesignChoice[] = [
  {
    idDeckStock: -1,
    name: "Basic D&D Spells",
    version: 3,
    cardCount: 201,
    systemIds: [-122],
  },
];

let theStory: typeof story | null = story;
let storyValues: { idSystem: number | null } | null = { idSystem: -122 };
const sa_listDecks = mock.fn(async (_owner: unknown) => decks);

let StoryDecksPage: typeof import("./page").default;

describe("StoryDecksPage", () => {
  before(async () => {
    mock.module("next/navigation", {
      namedExports: {
        notFound: () => {
          throw new Error("notFound");
        },
      },
    });
    mock.module("@/lib/require-session", {
      namedExports: { requireSession: async () => ({}) },
    });
    mock.module("@/components/stories/actions", {
      namedExports: {
        sa_getStory: async () => theStory,
        sa_getStoryForEdit: async () => storyValues,
      },
    });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks, sa_listDesigns: async () => designs },
    });
    mock.module("@/components/decks/deck-editor", {
      namedExports: {
        DeckEditor: (props: object) => <pre>{JSON.stringify(props)}</pre>,
      },
    });
    ({ default: StoryDecksPage } = await import("./page"));
  });

  beforeEach(() => {
    theStory = story;
    storyValues = { idSystem: -122 };
    sa_listDecks.mock.resetCalls();
  });

  const open = (searchParams: { deck?: string } = {}) =>
    StoryDecksPage({
      params: Promise.resolve({ id: "4" }),
      searchParams: Promise.resolve(searchParams),
    });

  it("edits the story's own decks, and Add a deck offers the designs with the story's system's set first", async () => {
    renderWithProviders(await open({ deck: "30" }));

    expect(
      screen.getByRole("heading", { name: "The Keep on the Borderlands" }),
    ).toBeInTheDocument();
    expect(sa_listDecks.mock.calls[0].arguments).toEqual([{ idStory: 4 }]);
    expect(JSON.parse(screen.getByText(/"owner"/).textContent ?? "{}")).toEqual(
      {
        owner: { idStory: 4 },
        decks,
        initialDeckId: 30,
        addDeck: { idSystem: -122, systemLabel: "Basic D&D", designs },
      },
    );
  });

  it("is the storyteller's only", async () => {
    theStory = { ...story, isOwner: false };
    storyValues = null;
    await expect(open()).rejects.toThrow("notFound");
  });
});
