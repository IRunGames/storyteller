import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { StorySystemDecks } from "@/components/stories/actions";

// The page is a server component: its gate and its reads are mocked, and
// the form and the system decks section under it are stood in for by ones
// that show what they were given, since each has its own test.
const values = {
  title: "The Keep on the Borderlands",
  idSystem: -122,
  summary: "",
  isLookingForPlayers: false,
  isActive: true,
  isArchived: false,
  isPublic: false,
  joinCode: "",
};
const systemDecks: StorySystemDecks = {
  idSystem: -122,
  systemLabel: "Basic D&D",
  designs: [
    {
      design: {
        idDeckDesign: -1,
        name: "Basic D&D Spells",
        version: 5,
        cardCount: 201,
        systemIds: [-122],
      },
      copies: [{ idDeck: 30, name: "Cleric spells", copiedVersion: 3 }],
    },
  ],
};

let storyValues: typeof values | null = values;
let theSystemDecks: StorySystemDecks | null = systemDecks;
const sa_getStorySystemDecks = mock.fn(async (_idStory: number) => theSystemDecks);

let EditStoryPage: typeof import("./page").default;

describe("EditStoryPage", () => {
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
        sa_getStoryForEdit: async () => storyValues,
        sa_listSystems: async () => [{ idSystem: -122, label: "Basic D&D" }],
        sa_getStorySystemDecks,
      },
    });
    mock.module("@/app/(app)/(nav)/stories/[id]/actions", {
      namedExports: { sa_getStoryStatBlockDefinition: async () => null },
    });
    mock.module("@/app/(app)/(nav)/stories/story-form", {
      namedExports: { StoryForm: () => <p>Story form</p> },
    });
    mock.module("@/components/decks/system-decks-section", {
      namedExports: {
        SystemDecksSection: (props: object) => <pre>{JSON.stringify(props)}</pre>,
      },
    });
    ({ default: EditStoryPage } = await import("./page"));
  });

  beforeEach(() => {
    storyValues = values;
    theSystemDecks = systemDecks;
    sa_getStorySystemDecks.mock.resetCalls();
  });

  const open = () => EditStoryPage({ params: Promise.resolve({ id: "4" }) });

  it("puts the story's system's decks under the form", async () => {
    renderWithProviders(await open());
    expect(screen.getByText("Story form")).toBeInTheDocument();
    expect(sa_getStorySystemDecks.mock.calls[0].arguments).toEqual([4]);
    expect(JSON.parse(screen.getByText(/"idStory"/).textContent ?? "{}")).toEqual({
      idStory: 4,
      data: systemDecks,
    });
  });

  it("is the storyteller's only", async () => {
    storyValues = null;
    theSystemDecks = null;
    await expect(open()).rejects.toThrow("notFound");
  });
});
