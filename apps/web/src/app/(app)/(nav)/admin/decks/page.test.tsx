import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { Deck, DesignChoice } from "@/components/decks/actions";

// The page is a server component: its gate and its reads are mocked, and the
// table under it is stood in for by one that shows what it was given, since
// the table has its own test.
const spells = { idDeck: -1, name: "Basic D&D Spells" } as Deck;
const loot = { idDeck: -2, name: "Loot" } as Deck;
const designs: DesignChoice[] = [
  {
    idDeckDesign: -1,
    name: "Basic D&D Spells",
    version: 3,
    cardCount: 201,
    systemIds: [-122, -7],
  },
  { idDeckDesign: -2, name: "Loot", version: 1, cardCount: 4, systemIds: [] },
];
const systems = [
  { idSystem: -7, label: "Rules Cyclopedia" },
  { idSystem: -122, label: "Basic D&D" },
];

let userType = -100;
const sa_listDecks = mock.fn(async (_owner: unknown) => [spells, loot]);

let DeckDesignsPage: typeof import("./page").default;

describe("DeckDesignsPage", () => {
  before(async () => {
    mock.module("next/navigation", {
      namedExports: {
        notFound: () => {
          throw new Error("notFound");
        },
      },
    });
    mock.module("@/lib/authorize", {
      namedExports: {
        requireUser: async () => ({ isAnonymous: false, idUserType: userType }),
      },
    });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks, sa_listDesigns: async () => designs },
    });
    mock.module("@/components/stories/actions", {
      namedExports: { sa_listSystems: async () => systems },
    });
    mock.module("./deck-designs-admin", {
      namedExports: {
        DeckDesignsAdmin: (props: object) => <pre>{JSON.stringify(props)}</pre>,
      },
    });
    ({ default: DeckDesignsPage } = await import("./page"));
  });

  beforeEach(() => {
    userType = -100;
    sa_listDecks.mock.resetCalls();
  });

  it("lists the deck designs, each with the systems whose sets hold it", async () => {
    renderWithProviders(await DeckDesignsPage({ searchParams: Promise.resolve({}) }));

    expect(sa_listDecks.mock.calls[0].arguments).toEqual([{ design: true }]);
    expect(JSON.parse(screen.getByText(/"initial"/).textContent ?? "{}")).toEqual({
      initial: [
        { ...spells, sets: ["Basic D&D", "Rules Cyclopedia"] },
        { ...loot, sets: [] },
      ],
      openDeck: null,
    });
  });

  it("opens the design a ?deck= link names, as a system's set links to it", async () => {
    renderWithProviders(await DeckDesignsPage({ searchParams: Promise.resolve({ deck: "-1" }) }));

    expect(JSON.parse(screen.getByText(/"initial"/).textContent ?? "{}")).toMatchObject({
      openDeck: -1,
    });
  });

  it("is for administrators only", async () => {
    userType = 3;
    await expect(DeckDesignsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "notFound",
    );
  });
});
