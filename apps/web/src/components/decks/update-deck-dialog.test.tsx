import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { Deck, DeckUpdate, ReplaceLosses, UpdateItem } from "./update-actions";

const item = (over: Partial<UpdateItem> & Pick<UpdateItem, "key">) => ({
  group: "changedCard" as const,
  change: "changed" as const,
  title: "",
  cardTypeTitle: null,
  ticked: true,
  changedByYou: false,
  fields: [],
  dealt: 0,
  following: 0,
  ...over,
});

// What Update offers a Cleric's copy of Basic D&D Spells once the design is
// at v5: its settings, a new and a removed card type, four new spells of two
// classes, a spell the storyteller reworded too, one only the design
// changed, and a spell the design removed with two of it dealt.
const ITEMS: UpdateItem[] = [
  item({
    key: "settings",
    group: "settings",
    title: "Cleric spells",
    fields: [
      {
        field: "description",
        designThen: "",
        designNow: "The spells of the Basic set.",
        yours: "",
      },
    ],
  }),
  item({ key: "type:-7", group: "cardType", change: "new", title: "Druid" }),
  item({
    key: "type:-3",
    group: "cardType",
    change: "removed",
    title: "Illusionist",
  }),
  item({
    key: "card:-41",
    group: "newCard",
    change: "new",
    title: "Light",
    cardTypeTitle: "Cleric",
  }),
  item({
    key: "card:-42",
    group: "newCard",
    change: "new",
    title: "Remove Fear",
    cardTypeTitle: "Cleric",
  }),
  item({
    key: "card:-43",
    group: "newCard",
    change: "new",
    title: "Charm Person",
    cardTypeTitle: "Magic User",
  }),
  item({
    key: "card:-44",
    group: "newCard",
    change: "new",
    title: "Read Magic",
    cardTypeTitle: "Magic User",
  }),
  item({
    key: "card:-10",
    title: "Cure Light Wounds",
    cardTypeTitle: "Cleric",
    ticked: false,
    changedByYou: true,
    fields: [
      {
        field: "description",
        designThen: "Heals 1d6.",
        designNow: "Heals 1d6+1.",
        yours: "Heals 1d8.",
      },
      // Only the storyteller changed it: taking the card undoes it.
      {
        field: "tags",
        designThen: ["Cleric"],
        designNow: ["Cleric"],
        yours: ["Cleric", "House rule"],
      },
    ],
  }),
  item({
    key: "card:-11",
    title: "Bless",
    cardTypeTitle: "Cleric",
    fields: [
      {
        field: "counter_max",
        designThen: null,
        designNow: 3,
        yours: null,
      },
    ],
  }),
  item({
    key: "card:-12",
    group: "removedCard",
    change: "removed",
    title: "Purify Food",
    cardTypeTitle: "Cleric",
    dealt: 2,
  }),
];

const LOSSES: ReplaceLosses = {
  overwritten: 1,
  restored: 2,
  ownCards: 0,
  dealtReturned: 3,
  handsLetGo: 0,
};

let update: DeckUpdate | null;
const sa_getDeckUpdate = mock.fn(async (_idDeck: number): Promise<DeckUpdate | null> => update);
const updated = { idDeck: 30, name: "Cleric spells" } as Deck;
const sa_updateDeckFromDesign = mock.fn(
  async (
    _idDeck: number,
    _designVersion: number,
    _deckVersion: number,
    _takeKeys: string[],
  ): Promise<unknown> => ({ ok: true, deck: updated }),
);
const sa_replaceDeckFromDesign = mock.fn(
  async (_idDeck: number, _designVersion: number, _deckVersion: number): Promise<unknown> => ({
    ok: true,
    deck: updated,
  }),
);

let UpdateDeckDialog: typeof import("./update-deck-dialog").UpdateDeckDialog;

const DESIGN_CHANGED = "The design changed while you were looking; review it again.";
const DECK_CHANGED = "This deck changed while you were looking; review it again.";

describe("UpdateDeckDialog", () => {
  before(async () => {
    mock.module("./update-actions", {
      namedExports: {
        sa_getDeckUpdate,
        sa_updateDeckFromDesign,
        sa_replaceDeckFromDesign,
      },
    });
    ({ UpdateDeckDialog } = await import("./update-deck-dialog"));
  });

  beforeEach(() => {
    update = {
      designVersion: 5,
      deckVersion: 9,
      items: ITEMS,
      replaceLosses: LOSSES,
    };
    for (const fn of [sa_getDeckUpdate, sa_updateDeckFromDesign, sa_replaceDeckFromDesign]) {
      fn.mock.resetCalls();
    }
  });

  function draw() {
    const onDone = mock.fn((_deck: Deck | null) => {});
    renderWithProviders(
      <UpdateDeckDialog
        idDeck={30}
        deckName="Cleric spells"
        designName="Basic D&D Spells"
        onDone={onDone}
      />,
    );
    return { onDone };
  }

  const opened = () => screen.findByRole("dialog", { name: "Update Cleric spells" });

  /** The checkbox by its name, once the review has loaded. */
  const box = (name: string) => screen.findByRole("checkbox", { name });

  /** The list item an item's checkbox sits in, where its badge and fields are. */
  async function itemOf(name: string) {
    const row = (await box(name)).closest("li");
    if (!row) throw new Error(`${name} is in no list item`);
    return within(row);
  }

  it("lists what the design changed in its groups, each ticked or not as Update decides", async () => {
    draw();
    const dialog = await opened();
    await box("Take Light");
    expect(sa_getDeckUpdate.mock.calls[0].arguments).toEqual([30]);
    expect(within(dialog).getByText(/^What Basic D&D Spells v5 changed/)).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Deck settings",
      "Card types",
      "New in the design",
      "Changed in the design",
      "Removed from the design",
    ]);

    expect(await box("Take the settings of Cleric spells")).toBeChecked();
    expect(await box("Take card type Druid")).toBeChecked();
    expect(await box("Remove card type Illusionist")).toBeChecked();
    for (const name of [
      "Take Light",
      "Take Remove Fear",
      "Take Charm Person",
      "Take Read Magic",
      "Take Bless",
      "Remove Purify Food",
    ]) {
      expect(await box(name)).toBeChecked();
    }
    expect(await box("Take Cure Light Wounds")).not.toBeChecked();

    // New cards come by card type, each class with a tick of its own.
    const added = within(dialog).getByRole("group", {
      name: "New in the design",
    });
    const cleric = within(added).getByRole("group", { name: "Cleric" });
    const inCleric = within(cleric).getAllByRole("checkbox");
    expect(inCleric).toHaveLength(3);
    ["Take all Cleric cards", "Take Light", "Take Remove Fear"].forEach((name, at) =>
      expect(inCleric[at]).toBe(within(cleric).getByRole("checkbox", { name })),
    );
    expect(
      within(added).getByRole("checkbox", { name: "Take all Magic User cards" }),
    ).toBeChecked();
  });

  it("lists template items under Hand templates", async () => {
    update = {
      designVersion: 5,
      deckVersion: 9,
      items: [
        ...ITEMS.slice(0, 3),
        item({ key: "hand:-21", group: "handTemplate", change: "new", title: "Charms" }),
        item({
          key: "hand:-22",
          group: "handTemplate",
          change: "removed",
          title: "Pouch",
          ticked: false,
          following: 2,
        }),
        ...ITEMS.slice(3),
      ],
      replaceLosses: { ...LOSSES, handsLetGo: 2 },
    };
    draw();
    const dialog = await opened();
    const templates = await within(dialog).findByRole("group", { name: "Hand templates" });
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Deck settings",
      "Card types",
      "Hand templates",
      "New in the design",
      "Changed in the design",
      "Removed from the design",
    ]);
    expect(
      within(templates).getByRole("checkbox", { name: "Take hand template Charms" }),
    ).toBeChecked();
    expect(
      within(templates).getByRole("checkbox", { name: "Remove hand template Pouch" }),
    ).not.toBeChecked();

    const user = userEvent.setup();
    await user.click(
      within(templates).getByRole("checkbox", { name: "Remove hand template Pouch" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sa_updateDeckFromDesign.mock.callCount()).toBe(1));
    expect(sa_updateDeckFromDesign.mock.calls[0].arguments[3]).toEqual(
      expect.arrayContaining(["hand:-21", "hand:-22"]),
    );
  });

  it("flags what the storyteller changed as well, with the fields: the design then and now, and theirs", async () => {
    draw();
    await opened();
    const cure = await itemOf("Take Cure Light Wounds");
    expect(cure.getByText("Changed by you as well")).toBeInTheDocument();
    expect(cure.getByText("Text")).toBeInTheDocument();
    expect(cure.getByText("The design: Heals 1d6. → Heals 1d6+1.")).toBeInTheDocument();
    expect(cure.getByText("Yours: Heals 1d8.")).toBeInTheDocument();
    // A field only the storyteller changed, which taking the card undoes.
    expect(cure.getByText("The design: Cleric, unchanged")).toBeInTheDocument();
    expect(cure.getByText("Yours: Cleric, House rule")).toBeInTheDocument();

    // Theirs is shown only where it differs from the design.
    const bless = await itemOf("Take Bless");
    expect(bless.queryByText("Changed by you as well")).toBeNull();
    expect(bless.getByText("The design: None → 3")).toBeInTheDocument();
    expect(bless.queryByText(/^Yours/)).toBeNull();

    const settings = await itemOf("Take the settings of Cleric spells");
    expect(
      settings.getByText("The design: None → The spells of the Basic set."),
    ).toBeInTheDocument();

    const purify = await itemOf("Remove Purify Food");
    expect(purify.getByText("returns 2 dealt cards")).toBeInTheDocument();
  });

  it("a class's tick takes or leaves all of its new cards", async () => {
    const user = userEvent.setup();
    draw();
    await opened();
    const all = await box("Take all Cleric cards");
    expect(all).toBeChecked();

    await user.click(all);
    expect(await box("Take Light")).not.toBeChecked();
    expect(await box("Take Remove Fear")).not.toBeChecked();
    expect(await box("Take all Cleric cards")).not.toBeChecked();
    // The other class is left as it was.
    expect(await box("Take Charm Person")).toBeChecked();
    expect(await box("Take all Magic User cards")).toBeChecked();

    await user.click(await box("Take Light"));
    // Some of the class ticked: the class's tick is not a tick of all.
    expect(await box("Take all Cleric cards")).not.toBeChecked();
    await user.click(await box("Take all Cleric cards"));
    expect(await box("Take Light")).toBeChecked();
    expect(await box("Take Remove Fear")).toBeChecked();
    expect(await box("Take all Cleric cards")).toBeChecked();
  });

  it("Apply takes only what is ticked, at the versions reviewed, and hands back the deck", async () => {
    const user = userEvent.setup();
    const { onDone } = draw();
    await opened();
    await user.click(await box("Take the settings of Cleric spells"));
    await user.click(await box("Take all Magic User cards"));
    await user.click(await box("Take Cure Light Wounds"));
    await user.click(await box("Remove card type Illusionist"));

    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(onDone.mock.callCount()).toBe(1));
    expect(sa_updateDeckFromDesign.mock.calls[0].arguments).toEqual([
      30,
      5,
      9,
      ["type:-7", "card:-41", "card:-42", "card:-10", "card:-11", "card:-12"],
    ]);
    expect(onDone.mock.calls[0].arguments).toEqual([updated]);
    expect(sa_replaceDeckFromDesign.mock.callCount()).toBe(0);
  });

  it("Take everything first says what of the storyteller's goes, then makes the deck the design", async () => {
    const user = userEvent.setup();
    const { onDone } = draw();
    await opened();
    await box("Take Light");

    await user.click(screen.getByRole("button", { name: "Take everything" }));
    const question = screen.getByRole("group", {
      name: "Take everything from Basic D&D Spells v5?",
    });
    expect(
      within(question).getByText(
        "This deck's settings, card types, hand templates and cards become the design's again.",
      ),
    ).toBeInTheDocument();
    expect(
      within(question)
        .getAllByRole("listitem")
        .map((line) => line.textContent),
    ).toEqual([
      "1 card you changed is overwritten with the design's.",
      "2 cards you removed or skipped come back.",
      "3 dealt cards go back to the deck.",
    ]);
    expect(sa_replaceDeckFromDesign.mock.callCount()).toBe(0);

    // Cancel goes back to the review, having taken nothing.
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /^Take everything from/ })).toBeNull();
    expect(sa_replaceDeckFromDesign.mock.callCount()).toBe(0);
    expect(onDone.mock.callCount()).toBe(0);

    await user.click(screen.getByRole("button", { name: "Take everything" }));
    await user.click(
      within(
        screen.getByRole("group", {
          name: "Take everything from Basic D&D Spells v5?",
        }),
      ).getByRole("button", { name: "Take everything" }),
    );
    await waitFor(() => expect(onDone.mock.callCount()).toBe(1));
    expect(sa_replaceDeckFromDesign.mock.calls[0].arguments).toEqual([30, 5, 9]);
    expect(onDone.mock.calls[0].arguments).toEqual([updated]);
    expect(sa_updateDeckFromDesign.mock.callCount()).toBe(0);
  });

  it("asks Take everything with no list when nothing of the storyteller's goes", async () => {
    const user = userEvent.setup();
    update = {
      designVersion: 5,
      deckVersion: 9,
      items: ITEMS,
      replaceLosses: { overwritten: 0, restored: 0, ownCards: 0, dealtReturned: 0, handsLetGo: 0 },
    };
    draw();
    await opened();
    await box("Take Light");
    await user.click(screen.getByRole("button", { name: "Take everything" }));
    const question = screen.getByRole("group", {
      name: "Take everything from Basic D&D Spells v5?",
    });
    expect(within(question).queryAllByRole("listitem")).toEqual([]);
  });

  it("shows a refusal inline, keeps the dialog open, and reviews again on request", async () => {
    const user = userEvent.setup();
    const { onDone } = draw();
    await opened();
    sa_updateDeckFromDesign.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: DESIGN_CHANGED,
    }));
    await user.click(await box("Take Cure Light Wounds"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(DESIGN_CHANGED);
    expect(onDone.mock.callCount()).toBe(0);
    expect(await opened()).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Review again" }));
    await waitFor(() => expect(sa_getDeckUpdate.mock.callCount()).toBe(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    // Read afresh, the ticks are Update's again.
    expect(await box("Take Cure Light Wounds")).not.toBeChecked();
  });

  it("shows Take everything's refusal inline too", async () => {
    const user = userEvent.setup();
    const { onDone } = draw();
    await opened();
    await box("Take Light");
    sa_replaceDeckFromDesign.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: DECK_CHANGED,
    }));
    await user.click(screen.getByRole("button", { name: "Take everything" }));
    await user.click(
      within(screen.getByRole("group", { name: /^Take everything from/ })).getByRole("button", {
        name: "Take everything",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(DECK_CHANGED);
    expect(onDone.mock.callCount()).toBe(0);
    expect(screen.getByRole("button", { name: "Review again" })).toBeInTheDocument();
  });

  it("says when the design has nothing new for the deck, and Apply then only marks it reviewed", async () => {
    const user = userEvent.setup();
    update = {
      designVersion: 5,
      deckVersion: 9,
      items: [],
      replaceLosses: { overwritten: 0, restored: 0, ownCards: 0, dealtReturned: 0, handsLetGo: 0 },
    };
    const { onDone } = draw();
    const dialog = await opened();
    expect(
      await within(dialog).findByText("The design has nothing new for this deck."),
    ).toBeInTheDocument();
    expect(within(dialog).queryAllByRole("checkbox")).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(onDone.mock.callCount()).toBe(1));
    expect(sa_updateDeckFromDesign.mock.calls[0].arguments).toEqual([30, 5, 9, []]);
  });

  it("says so when the design is gone, offering nothing to take", async () => {
    update = null;
    draw();
    const dialog = await opened();
    expect(
      await within(dialog).findByText("That deck design no longer exists."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Apply" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Take everything" })).toBeNull();
  });

  it("says so when the review cannot be read, and reads it again on request", async () => {
    const user = userEvent.setup();
    sa_getDeckUpdate.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    draw();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "What the design changed could not be read. Try again.",
    );
    await user.click(screen.getByRole("button", { name: "Review again" }));
    expect(await box("Take Light")).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Cancel closes it having taken nothing", async () => {
    const user = userEvent.setup();
    const { onDone } = draw();
    await opened();
    await box("Take Light");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onDone.mock.callCount()).toBe(1));
    expect(onDone.mock.calls[0].arguments).toEqual([null]);
    expect(sa_updateDeckFromDesign.mock.callCount()).toBe(0);
    expect(sa_replaceDeckFromDesign.mock.callCount()).toBe(0);
  });
});
