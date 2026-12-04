import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import type { Hand, TemplateChoice } from "./actions";

const made = {
  idHand: 30,
  idStory: 3,
  owner: { idElement: 7 },
  name: "Spells",
  layout: "select",
  state: null,
  idDeck: 5,
  slots: [],
  cards: [],
  decks: [],
  template: { idHandTemplate: 21, name: "Spells", layout: "select" },
  canEdit: true,
} as Hand;

const CHOICES: TemplateChoice[] = [
  {
    idDeck: 5,
    deckName: "Basic D&D Spells",
    templates: [{ idHandTemplate: 21, name: "Spells", layout: "select", startingDraw: 3 }],
  },
  {
    idDeck: 6,
    deckName: "Loot",
    templates: [{ idHandTemplate: 22, name: "Coins", layout: "grid", startingDraw: 0 }],
  },
];

let choices: TemplateChoice[] | null = CHOICES;
const sa_listHandTemplateChoices = mock.fn(async (_owner: unknown) => choices);
type AddResult =
  { ok: true; hand: Hand; drawn: number; short: number } | { ok: false; error: string };
const sa_addHandFromTemplate = mock.fn<(owner: unknown, id: number) => Promise<AddResult>>(
  async () => ({ ok: true, hand: made, drawn: 3, short: 0 }),
);

let AddHandFromTemplateDialog: typeof import("./add-hand-from-template-dialog").AddHandFromTemplateDialog;

describe("AddHandFromTemplateDialog", () => {
  before(async () => {
    mock.module("./actions", {
      namedExports: { sa_listHandTemplateChoices, sa_addHandFromTemplate },
    });
    ({ AddHandFromTemplateDialog } = await import("./add-hand-from-template-dialog"));
  });

  beforeEach(() => {
    choices = CHOICES;
    sa_listHandTemplateChoices.mock.resetCalls();
    sa_addHandFromTemplate.mock.resetCalls();
  });

  afterEach(clearToasts);

  function draw() {
    const onAdded = mock.fn((_hand: Hand) => {});
    const onClose = mock.fn(() => {});
    renderWithProviders(
      <AddHandFromTemplateDialog owner={{ idElement: 7 }} onAdded={onAdded} onClose={onClose} />,
    );
    return { onAdded, onClose };
  }

  it("lists the templates by deck and adds the one chosen", async () => {
    const { onAdded, onClose } = draw();
    const spells = await screen.findByRole("group", { name: "Basic D&D Spells" });
    expect(screen.getByRole("group", { name: "Loot" })).toBeInTheDocument();
    expect(sa_listHandTemplateChoices.mock.calls[0].arguments).toEqual([{ idElement: 7 }]);

    const user = userEvent.setup();
    await user.click(within(spells).getByRole("button", { name: /^Spells/ }));

    await waitFor(() => expect(onAdded.mock.callCount()).toBe(1));
    expect(sa_addHandFromTemplate.mock.calls[0].arguments).toEqual([{ idElement: 7 }, 21]);
    expect(onAdded.mock.calls[0].arguments).toEqual([made]);
    expect(onClose.mock.callCount()).toBe(1);
  });

  it("with nothing to offer, it says so and offers no button", async () => {
    choices = [];
    draw();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(sa_listHandTemplateChoices.mock.callCount()).toBe(1));
    await waitFor(() => expect(within(dialog).queryByText(/^Loading/)).toBeNull());
    expect(within(dialog).queryAllByRole("group")).toEqual([]);
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Cancel"]);
  });

  it("a refusal stays in the dialog", async () => {
    sa_addHandFromTemplate.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "This element already has a hand from that template.",
    }));
    const { onAdded, onClose } = draw();
    const loot = await screen.findByRole("group", { name: "Loot" });
    const user = userEvent.setup();
    await user.click(within(loot).getByRole("button", { name: /^Coins/ }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(onAdded.mock.callCount()).toBe(0);
    expect(onClose.mock.callCount()).toBe(0);
  });
});
