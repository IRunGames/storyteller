import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { Deck, DesignChoice } from "@/components/decks/actions";

// The page is a server component: its gate and its reads are mocked, and the
// design's editor is stood in for by one that shows what it was given, since
// the editor has its own test.
const spells = { idDeck: -1, name: "Basic D&D Spells" } as Deck;
const designs: DesignChoice[] = [
  {
    idDeckDesign: -1,
    name: "Basic D&D Spells",
    version: 3,
    cardCount: 201,
    systemIds: [-122, -7],
  },
];
const systems = [
  { idSystem: -7, label: "Rules Cyclopedia" },
  { idSystem: -122, label: "Basic D&D" },
];

let userType = -100;
const sa_getDeck = mock.fn(async (_owner: unknown, idDeck: number) =>
  idDeck === -1 ? { deck: spells, cards: [], cardTypes: [] } : null,
);

let DeckDesignPage: typeof import("./page").default;

describe("DeckDesignPage", () => {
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
      namedExports: { sa_getDeck, sa_listDesigns: async () => designs },
    });
    mock.module("@/components/stories/actions", {
      namedExports: { sa_listSystems: async () => systems },
    });
    mock.module("../design-editor", {
      namedExports: {
        DesignEditor: (props: object) => <pre>{JSON.stringify(props)}</pre>,
      },
    });
    ({ default: DeckDesignPage } = await import("./page"));
  });

  beforeEach(() => {
    userType = -100;
    sa_getDeck.mock.resetCalls();
  });

  it("edits the design the address names, with the systems whose sets hold it", async () => {
    renderWithProviders(await DeckDesignPage({ params: Promise.resolve({ id: "-1" }) }));

    expect(sa_getDeck.mock.calls[0].arguments).toEqual([{ design: true }, -1]);
    expect(JSON.parse(screen.getByText(/"deck"/).textContent ?? "{}")).toEqual({
      deck: spells,
      inSets: ["Basic D&D", "Rules Cyclopedia"],
    });
  });

  it("a design that is not there is not found", async () => {
    await expect(DeckDesignPage({ params: Promise.resolve({ id: "-9" }) })).rejects.toThrow(
      "notFound",
    );
    await expect(DeckDesignPage({ params: Promise.resolve({ id: "spells" }) })).rejects.toThrow(
      "notFound",
    );
  });

  it("is for administrators only", async () => {
    userType = 3;
    await expect(DeckDesignPage({ params: Promise.resolve({ id: "-1" }) })).rejects.toThrow(
      "notFound",
    );
  });
});
