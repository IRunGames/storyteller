import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { NeedStats } from "@/lib/card-rolls";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { FormErrors } from "@/lib/forms";
import type { Deck, DeckCardData } from "./actions";

const STORY: DeckOwner = { idStory: 4 };

const deck = (over: Partial<Deck> = {}): Deck => ({
  idDeck: 12,
  owner: STORY,
  name: "Abilities",
  description: "",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  statBlockNeeds: [],
  order: {
    sortByTags: false,
    sortTags: [],
    sortColumn: "title",
    sortDescending: false,
  },
  version: 1,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 0,
  cardTypeCounts: [],
  canEdit: true,
  ...over,
});

const card = (over: Partial<DeckCardData> = {}): DeckCardData => ({
  id: 5,
  idDeck: 12,
  title: "Fireball",
  description: "",
  kind: "STATIC",
  idCardType: null,
  cardTypeTitle: null,
  isSelectable: true,
  tags: [],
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

const NEEDS: NeedStats[] = [
  {
    idSystem: -122,
    group: "stats",
    label: "Dungeons & Dragons (Basic) · stats",
    stats: [
      { ref: "stats.str", statLabel: "Strength", yields: "number", die: "1d20" },
      { ref: "stats.ac", statLabel: "AC", yields: "number", die: "" },
      { ref: "stats.hd", statLabel: "Hit dice", yields: "dice", die: "" },
    ],
  },
  { idSystem: -122, group: "magic", label: "Magic", stats: null },
];

let needs: NeedStats[] | null = NEEDS;
const sa_listRollStats = mock.fn(
  async (_owner: DeckOwner, _idDeck: number): Promise<NeedStats[] | null> =>
    needs,
);
type SaveResult =
  | { ok: true; card: DeckCardData }
  | { ok: false; errors: FormErrors };
const sa_saveCard = mock.fn<
  (owner: DeckOwner, input: Record<string, unknown>) => Promise<SaveResult>
>(async () => ({ ok: true, card: card() }));

let CardDialog: typeof import("./card-dialog").CardDialog;

const onSaved = mock.fn(() => {});
const onClose = mock.fn(() => {});

async function draw(over: { card?: DeckCardData; deck?: Deck } = {}) {
  renderWithProviders(
    <CardDialog
      deck={over.deck ?? deck()}
      cardTypes={[]}
      card={over.card}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  await waitFor(() => expect(sa_listRollStats.mock.callCount()).toBe(1));
  // Saving waits for the stats, so the Save button says they have come.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
  );
}

describe("CardDialog rolls", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: { sa_saveCard, sa_listRollStats },
    });
    mock.module("@/components/uploads/holder-pictures", {
      namedExports: { HolderPictures: () => <p>Pictures stub</p> },
    });
    ({ CardDialog } = await import("./card-dialog"));
  });

  beforeEach(() => {
    needs = NEEDS;
    for (const fn of [sa_saveCard, sa_listRollStats, onSaved, onClose]) {
      fn.mock.resetCalls();
    }
    sa_saveCard.mock.mockImplementation(async () => ({
      ok: true,
      card: card(),
    }));
  });

  it("asks for the deck's stats once, as the owner", async () => {
    await draw();
    expect(sa_listRollStats.mock.calls[0].arguments).toEqual([STORY, 12]);
    expect(screen.getByText("No rolls.")).toBeVisible();
  });

  it("adds rolls and saves them tidied", async () => {
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    await user.type(screen.getByLabelText("Roll 1 label"), "Damage");
    await user.type(screen.getByLabelText("Roll 1 dice"), "2D6");
    await user.selectOptions(screen.getByLabelText("Roll 1 stat"), "stats.str");
    await user.type(screen.getByLabelText("Roll 2 label"), "Hit dice");
    await user.selectOptions(screen.getByLabelText("Roll 2 stat"), "stats.hd");
    await user.type(screen.getByLabelText("Title"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
    expect(sa_saveCard.mock.calls[0].arguments[1].rolls).toEqual([
      { label: "Damage", dice: "2d6", stat: "stats.str" },
      { label: "Hit dice", dice: "", stat: "stats.hd" },
    ]);
  });

  it("offers the stats of each stat block the deck needs", async () => {
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    const select = screen.getByLabelText("Roll 1 stat");
    const options = within(select).getAllByRole("option");
    expect(options[0]).toHaveTextContent("None");
    expect(options[0]).toHaveValue("");
    const groups = within(select).getAllByRole("group");
    expect(groups.map((group) => group.getAttribute("label"))).toEqual([
      "Dungeons & Dragons (Basic) · stats",
      "Magic",
    ]);
    expect(
      within(groups[0])
        .getAllByRole("option")
        .map((option) => [option.getAttribute("value"), option.textContent]),
    ).toEqual([
      ["stats.str", "Strength"],
      ["stats.ac", "AC"],
      ["stats.hd", "Hit dice"],
    ]);
    const none = within(groups[1]).getByRole("option", {
      name: "No stats to pick",
    });
    expect(none).toBeDisabled();
  });

  it("refuses blank dice with a stat that has no die, and a roll with neither", async () => {
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    await user.type(screen.getByLabelText("Title"), "x");
    await user.type(screen.getByLabelText("Roll 1 label"), "Armour");
    await user.selectOptions(screen.getByLabelText("Roll 1 stat"), "stats.ac");
    await user.type(screen.getByLabelText("Roll 2 label"), "Nothing");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "AC has no die of its own, so give the roll dice.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Give the roll dice, a stat, or both."),
    ).toBeVisible();
    expect(sa_saveCard.mock.callCount()).toBe(0);
  });

  it("fills the rows from the card, and Remove roll takes one out", async () => {
    const user = userEvent.setup();
    await draw({
      card: card({
        rolls: [
          { label: "Damage", dice: "2d6", stat: "stats.str" },
          { label: "Save", dice: "1d20", stat: "" },
        ],
      }),
    });
    expect(screen.getByLabelText("Roll 1 label")).toHaveValue("Damage");
    expect(screen.getByLabelText("Roll 1 dice")).toHaveValue("2d6");
    expect(screen.getByLabelText("Roll 1 stat")).toHaveValue("stats.str");
    expect(screen.getByLabelText("Roll 2 label")).toHaveValue("Save");
    expect(screen.getByLabelText("Roll 2 stat")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Remove roll 1" }));
    expect(screen.queryByLabelText("Roll 2 label")).toBeNull();
    expect(screen.getByLabelText("Roll 1 label")).toHaveValue("Save");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
    expect(sa_saveCard.mock.calls[0].arguments[1].rolls).toEqual([
      { label: "Save", dice: "1d20", stat: "" },
    ]);
  });

  it("hides Add roll at ten rolls", async () => {
    await draw({
      card: card({
        rolls: Array.from({ length: 10 }, (_, index) => ({
          label: `Roll ${index}`,
          dice: "1d6",
          stat: "",
        })),
      }),
    });
    expect(screen.queryByRole("button", { name: "Add roll" })).toBeNull();
  });

  it("a roll whose stat block the deck no longer needs shows it and asks for another", async () => {
    const user = userEvent.setup();
    await draw({
      card: card({
        rolls: [{ label: "Strike", dice: "", stat: "attack.damage" }],
      }),
    });
    const select = screen.getByLabelText("Roll 1 stat");
    expect(select).toHaveValue("attack.damage");
    expect(
      within(select).getByRole("option", {
        name: "attack.damage (no longer offered)",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Pick a stat of a stat block this deck needs, or none.",
      ),
    ).toBeVisible();
    expect(sa_saveCard.mock.callCount()).toBe(0);
  });

  it("a refusal from the server lands on the roll's field", async () => {
    const user = userEvent.setup();
    sa_saveCard.mock.mockImplementation(async () => ({
      ok: false,
      errors: { "rolls.0.dice": "The server does not like these dice." },
    }));
    await draw({
      card: card({ rolls: [{ label: "Damage", dice: "2d6", stat: "" }] }),
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("The server does not like these dice."),
    ).toBeVisible();
  });

  it("shows a server refusal of a roll's label and stat too", async () => {
    const user = userEvent.setup();
    sa_saveCard.mock.mockImplementation(async () => ({
      ok: false,
      errors: {
        "rolls.0.label": "Name the roll.",
        "rolls.0.stat": "Pick a stat of a stat block this deck needs, or none.",
      },
    }));
    await draw({
      card: card({ rolls: [{ label: "Damage", dice: "2d6", stat: "" }] }),
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Name the roll.")).toBeVisible();
    expect(
      screen.getByText("Pick a stat of a stat block this deck needs, or none."),
    ).toBeVisible();
  });

  it("while the stats load, says so beside the disabled Save, and stops once they come", async () => {
    let answer: (stats: NeedStats[] | null) => void = () => {};
    sa_listRollStats.mock.mockImplementationOnce(
      () => new Promise<NeedStats[] | null>((resolve) => (answer = resolve)),
    );
    renderWithProviders(
      <CardDialog
        deck={deck()}
        cardTypes={[]}
        onSaved={onSaved}
        onClose={onClose}
      />,
    );
    expect(
      await screen.findByText("Loading the stats to pick from…"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    answer(NEEDS);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    expect(screen.queryByText("Loading the stats to pick from…")).toBeNull();
  });

  it("a deck that needs nothing says where to add stat blocks", async () => {
    needs = [];
    const user = userEvent.setup();
    await draw({
      card: card({ rolls: [{ label: "Damage", dice: "2d6", stat: "" }] }),
    });
    expect(
      screen.getByText(
        "This deck needs no stat blocks yet. Add them in the deck's settings to let a roll add a stat.",
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText("Roll 1 stat")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
  });

  it("a failed load keeps each row's own stat, says so, and saves the rolls unchanged", async () => {
    sa_listRollStats.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    const user = userEvent.setup();
    await draw({
      card: card({
        rolls: [{ label: "Strike", dice: "", stat: "attack.damage" }],
      }),
    });
    expect(
      screen.getByText("The stats to pick from could not be loaded."),
    ).toBeVisible();
    expect(screen.queryByText(/needs no stat blocks yet/)).toBeNull();
    const select = screen.getByLabelText("Roll 1 stat");
    expect(select).toHaveValue("attack.damage");
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["None", "attack.damage"]);
    await user.type(screen.getByLabelText("Title"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveCard.mock.callCount()).toBe(1));
    expect(sa_saveCard.mock.calls[0].arguments[1].rolls).toEqual([
      { label: "Strike", dice: "", stat: "attack.damage" },
    ]);
  });

  it("shows a list-level rolls refusal beside a row's own", async () => {
    const user = userEvent.setup();
    await draw({
      card: card({
        rolls: Array.from({ length: 11 }, (_, index) => ({
          label: `Roll ${index}`,
          dice: index === 0 ? "" : "1d6",
          stat: index === 0 ? "attack.damage" : "",
        })),
      }),
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Keep a card to 10 rolls.")).toBeVisible();
    expect(
      screen.getByText("Pick a stat of a stat block this deck needs, or none."),
    ).toBeVisible();
    expect(sa_saveCard.mock.callCount()).toBe(0);
  });

  it("a stat block with no stats to pick says so, as one that is unknown does", async () => {
    needs = [{ ...NEEDS[0], stats: [] }];
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Add roll" }));
    const group = within(screen.getByLabelText("Roll 1 stat")).getByRole(
      "group",
    );
    expect(
      within(group).getByRole("option", { name: "No stats to pick" }),
    ).toBeDisabled();
  });

  it("treats a stat list that could not be read as no needs", async () => {
    needs = null;
    await draw({
      card: card({ rolls: [{ label: "Damage", dice: "2d6", stat: "" }] }),
    });
    expect(screen.queryByLabelText("Roll 1 stat")).toBeNull();
  });
});
