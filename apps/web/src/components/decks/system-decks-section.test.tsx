import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { StorySystemDecks } from "@/components/stories/actions";
import type { Deck, DesignChoice } from "./actions";

const design = (over: Partial<DesignChoice> = {}): DesignChoice => ({
  idDeckStock: -1,
  name: "Basic D&D Spells",
  version: 5,
  cardCount: 201,
  systemIds: [-122],
  ...over,
});

const SPELLS = design();
const MONSTERS = design({
  idDeckStock: -2,
  name: "Wandering monsters",
  version: 1,
  cardCount: 40,
});

const DATA: StorySystemDecks = {
  systemLabel: "Basic D&D",
  designs: [
    {
      design: SPELLS,
      copies: [
        { idDeck: 30, name: "Cleric spells", copiedVersion: 3 },
        { idDeck: 31, name: "Night elf spells", copiedVersion: 5 },
      ],
    },
    { design: MONSTERS, copies: [] },
  ],
};

let reread: StorySystemDecks | null = DATA;
const sa_getStorySystemDecks = mock.fn(
  async (_idStory: number): Promise<StorySystemDecks | null> => reread,
);
const sa_addDeck = mock.fn(
  async (_idStory: number, _idDeckStock: number | null): Promise<unknown> => ({
    ok: true,
    idDeck: 32,
  }),
);

// The dialog has its own test; this one shows what it was opened for and
// answers as the dialog would once done.
const updated = { idDeck: 30, name: "Cleric spells" } as Deck;
function UpdateDeckDialog(props: {
  idDeck: number;
  deckName: string;
  designName: string;
  onDone: (deck: Deck | null) => void;
}) {
  return (
    <div role="dialog" aria-label={`Update ${props.deckName}`}>
      <p>
        {props.idDeck} from {props.designName}
      </p>
      <button type="button" onClick={() => props.onDone(updated)}>
        Apply stub
      </button>
      <button type="button" onClick={() => props.onDone(null)}>
        Cancel stub
      </button>
    </div>
  );
}

let SystemDecksSection: typeof import("./system-decks-section").SystemDecksSection;

describe("SystemDecksSection", () => {
  before(async () => {
    mock.module("@/components/stories/actions", {
      namedExports: { sa_getStorySystemDecks },
    });
    mock.module("./actions", { namedExports: { sa_addDeck } });
    mock.module("./update-deck-dialog", { namedExports: { UpdateDeckDialog } });
    ({ SystemDecksSection } = await import("./system-decks-section"));
  });

  beforeEach(() => {
    reread = DATA;
    sa_getStorySystemDecks.mock.resetCalls();
    sa_addDeck.mock.resetCalls();
  });

  const draw = (data: StorySystemDecks = DATA) =>
    renderWithProviders(<SystemDecksSection idStory={4} data={data} />);

  /** A design's part of the section, by its name, version and cards. */
  const designGroup = (label: string) =>
    within(screen.getByRole("group", { name: label }));

  it("lists each design of the system's set with the story's copies of it, and Update only on a copy behind its design", () => {
    draw();
    const section = within(
      screen.getByRole("region", { name: "Basic D&D's decks" }),
    );
    expect(
      section.getByRole("group", { name: "Basic D&D Spells · v5 · 201 cards" }),
    ).toBeInTheDocument();
    const spells = designGroup("Basic D&D Spells · v5 · 201 cards");
    expect(
      spells.getByText("Cleric spells · copied from v3"),
    ).toBeInTheDocument();
    expect(
      spells.getByText("Night elf spells · copied from v5"),
    ).toBeInTheDocument();
    expect(
      spells.getByRole("button", { name: "Update Cleric spells" }),
    ).toBeInTheDocument();
    expect(
      spells.queryByRole("button", { name: "Update Night elf spells" }),
    ).toBeNull();
    expect(
      spells.getByRole("button", { name: "Import Basic D&D Spells" }),
    ).toBeInTheDocument();

    const monsters = designGroup("Wandering monsters · v1 · 40 cards");
    expect(
      monsters.getByText("This story has no copy of it yet."),
    ).toBeInTheDocument();
    expect(
      monsters.getByRole("button", { name: "Import Wandering monsters" }),
    ).toBeInTheDocument();
  });

  it("Import copies the design into the story, then shows the copy", async () => {
    const user = userEvent.setup();
    reread = {
      ...DATA,
      designs: [
        DATA.designs[0],
        {
          design: MONSTERS,
          copies: [{ idDeck: 32, name: "Wandering monsters", copiedVersion: 1 }],
        },
      ],
    };
    draw();
    await user.click(
      screen.getByRole("button", { name: "Import Wandering monsters" }),
    );
    expect(
      await designGroup("Wandering monsters · v1 · 40 cards").findByText(
        "Wandering monsters · copied from v1",
      ),
    ).toBeInTheDocument();
    expect(sa_addDeck.mock.calls[0].arguments).toEqual([4, -2]);
    expect(sa_getStorySystemDecks.mock.calls[0].arguments).toEqual([4]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps Import's refusal inline, and a failure too", async () => {
    const user = userEvent.setup();
    sa_addDeck.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That deck design no longer exists.",
    }));
    draw();
    await user.click(
      screen.getByRole("button", { name: "Import Basic D&D Spells" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That deck design no longer exists.",
    );
    expect(sa_getStorySystemDecks.mock.callCount()).toBe(0);

    sa_addDeck.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    await user.click(
      screen.getByRole("button", { name: "Import Basic D&D Spells" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Basic D&D Spells could not be imported. Try again.",
      ),
    );
  });

  it("Update opens the Update dialog for that copy, and the section is read again once it took something", async () => {
    const user = userEvent.setup();
    reread = {
      ...DATA,
      designs: [
        {
          design: SPELLS,
          copies: [
            { idDeck: 30, name: "Cleric spells", copiedVersion: 5 },
            { idDeck: 31, name: "Night elf spells", copiedVersion: 5 },
          ],
        },
        DATA.designs[1],
      ],
    };
    draw();
    await user.click(
      screen.getByRole("button", { name: "Update Cleric spells" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Update Cleric spells" });
    expect(
      within(dialog).getByText("30 from Basic D&D Spells"),
    ).toBeInTheDocument();

    // Closed with nothing taken: nothing to read again.
    await user.click(within(dialog).getByRole("button", { name: "Cancel stub" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sa_getStorySystemDecks.mock.callCount()).toBe(0);

    await user.click(
      screen.getByRole("button", { name: "Update Cleric spells" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply stub" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const spells = designGroup("Basic D&D Spells · v5 · 201 cards");
    expect(
      await spells.findByText("Cleric spells · copied from v5"),
    ).toBeInTheDocument();
    expect(
      spells.queryByRole("button", { name: "Update Cleric spells" }),
    ).toBeNull();
    expect(sa_getStorySystemDecks.mock.calls[0].arguments).toEqual([4]);
  });

  it("says so when the set cannot be read again", async () => {
    const user = userEvent.setup();
    sa_getStorySystemDecks.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    draw();
    await user.click(
      screen.getByRole("button", { name: "Import Wandering monsters" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The decks could not be read again. Reload the page.",
    );
  });

  it("says so for a story with no system", () => {
    draw({ systemLabel: null, designs: [] });
    const section = within(
      screen.getByRole("region", { name: "The system's decks" }),
    );
    expect(section.getByText("This story has no system.")).toBeInTheDocument();
    expect(section.queryByRole("button")).toBeNull();
  });

  it("says so for a system whose set is empty", () => {
    draw({ systemLabel: "Basic D&D", designs: [] });
    const section = within(
      screen.getByRole("region", { name: "Basic D&D's decks" }),
    );
    expect(
      section.getByText("Basic D&D comes with no decks."),
    ).toBeInTheDocument();
    expect(section.queryByRole("button")).toBeNull();
  });
});
