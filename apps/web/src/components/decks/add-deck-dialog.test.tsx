import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { DesignChoice } from "./actions";

const design = (over: Partial<DesignChoice> = {}): DesignChoice => ({
  idDeckStock: -1,
  name: "Basic D&D Spells",
  version: 3,
  cardCount: 201,
  systemIds: [],
  ...over,
});

const designs = [
  design({ idDeckStock: -4, name: "Arcane relics", version: 2, cardCount: 1 }),
  design({ idDeckStock: -1, name: "Basic D&D Spells", systemIds: [5, 9] }),
  design({
    idDeckStock: -2,
    name: "Monsters",
    version: 1,
    cardCount: 40,
    systemIds: [5],
  }),
  design({
    idDeckStock: -3,
    name: "Tarot",
    version: 7,
    cardCount: 78,
    systemIds: [9],
  }),
];

const sa_addDeck = mock.fn(
  async (_idStory: number, _idDeckStock: number | null): Promise<unknown> => ({
    ok: true,
    idDeck: 30,
  }),
);

let AddDeckDialog: typeof import("./add-deck-dialog").AddDeckDialog;

/** The design buttons by their text, in the order a group lists them. */
const choicesIn = (group: HTMLElement) =>
  within(group)
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("AddDeckDialog", () => {
  before(async () => {
    mock.module("./actions", { namedExports: { sa_addDeck } });
    ({ AddDeckDialog } = await import("./add-deck-dialog"));
  });

  beforeEach(() => {
    sa_addDeck.mock.resetCalls();
  });

  function draw(props: Partial<Parameters<typeof AddDeckDialog>[0]> = {}) {
    const onAdded = mock.fn((_idDeck: number) => {});
    const onClose = mock.fn(() => {});
    renderWithProviders(
      <AddDeckDialog
        idStory={4}
        idSystem={5}
        systemLabel="Basic D&D"
        designs={designs}
        onAdded={onAdded}
        onClose={onClose}
        {...props}
      />,
    );
    return { onAdded, onClose };
  }

  it("offers a blank deck, then the system's set, then every other design, each with its version and cards", async () => {
    draw();
    const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(
      within(dialog).getByRole("button", { name: /^Blank deck/ }),
    ).toBeInTheDocument();
    expect(
      choicesIn(
        within(dialog).getByRole("group", { name: "Basic D&D's decks" }),
      ),
    ).toEqual([
      "Basic D&D Spells · v3 · 201 cards",
      "Monsters · v1 · 40 cards",
    ]);
    expect(
      choicesIn(within(dialog).getByRole("group", { name: "All designs" })),
    ).toEqual(["Arcane relics · v2 · 1 card", "Tarot · v7 · 78 cards"]);
  });

  it("copies the design chosen into the story and hands back the new deck", async () => {
    const user = userEvent.setup();
    const { onAdded, onClose } = draw();
    await user.click(
      await screen.findByRole("button", { name: "Tarot · v7 · 78 cards" }),
    );
    await waitFor(() => expect(onAdded.mock.callCount()).toBe(1));
    expect(sa_addDeck.mock.calls[0].arguments).toEqual([4, -3]);
    expect(onAdded.mock.calls[0].arguments).toEqual([30]);
    expect(onClose.mock.callCount()).toBe(1);
  });

  it("Blank deck asks for a deck made from nothing", async () => {
    const user = userEvent.setup();
    const { onAdded } = draw();
    await user.click(
      await screen.findByRole("button", { name: /^Blank deck/ }),
    );
    await waitFor(() => expect(onAdded.mock.callCount()).toBe(1));
    expect(sa_addDeck.mock.calls[0].arguments).toEqual([4, null]);
  });

  it("a story with no system lists every design under All designs", async () => {
    draw({ idSystem: null, systemLabel: null });
    const dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(
      within(dialog).queryByRole("group", { name: /'s decks$/ }),
    ).toBeNull();
    expect(
      choicesIn(within(dialog).getByRole("group", { name: "All designs" })),
    ).toEqual([
      "Arcane relics · v2 · 1 card",
      "Basic D&D Spells · v3 · 201 cards",
      "Monsters · v1 · 40 cards",
      "Tarot · v7 · 78 cards",
    ]);
  });

  it("leaves out the system's group when its set is empty, and All designs when nothing is left", async () => {
    const { unmount } = renderWithProviders(
      <AddDeckDialog
        idStory={4}
        idSystem={77}
        systemLabel="GURPS"
        designs={designs}
        onAdded={() => {}}
        onClose={() => {}}
      />,
    );
    let dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(
      within(dialog).queryByRole("group", { name: "GURPS's decks" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("group", { name: "All designs" }),
    ).toBeInTheDocument();
    unmount();

    draw({ designs: [designs[2]] });
    dialog = await screen.findByRole("dialog", { name: "Add a deck" });
    expect(
      within(dialog).getByRole("group", { name: "Basic D&D's decks" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("group", { name: "All designs" }),
    ).toBeNull();
  });

  it("keeps a refusal in the dialog, and a failure too", async () => {
    const user = userEvent.setup();
    sa_addDeck.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That deck design no longer exists.",
    }));
    const { onAdded, onClose } = draw();
    await user.click(
      await screen.findByRole("button", { name: "Monsters · v1 · 40 cards" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That deck design no longer exists.",
    );
    expect(onAdded.mock.callCount()).toBe(0);
    expect(onClose.mock.callCount()).toBe(0);

    sa_addDeck.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    await user.click(screen.getByRole("button", { name: /^Blank deck/ }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "The deck could not be added. Try again.",
      ),
    );
  });
});
