import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { FormErrors } from "@/lib/forms";
import type { CardType } from "./card-type-actions";

const STORY: DeckOwner = { idStory: 4 };

const type = (over: Partial<CardType>): CardType => ({
  idCardType: 1,
  typeTitle: "Spell",
  details: "",
  tags: [],
  cardCount: 0,
  ...over,
});

let listed: CardType[] = [];
const sa_listCardTypes = mock.fn(
  async (_owner: DeckOwner, _idDeck: number) => listed,
);
type SaveResult =
  { ok: true; cardType: CardType } | { ok: false; errors: FormErrors };
const sa_saveCardType = mock.fn<
  (owner: DeckOwner, input: unknown) => Promise<SaveResult>
>(async () => ({ ok: true, cardType: type({}) }));
type DeleteResult =
  { ok: true; cardsCleared: number } | { ok: false; error: string };
const sa_deleteCardType = mock.fn<
  (owner: DeckOwner, id: number) => Promise<DeleteResult>
>(async () => ({ ok: true, cardsCleared: 0 }));

let CardTypesSection: typeof import("./card-types-section").CardTypesSection;

const onChanged = mock.fn(() => {});

async function draw(cardTypes: CardType[]) {
  listed = cardTypes;
  renderWithProviders(
    <CardTypesSection owner={STORY} idDeck={12} onChanged={onChanged} />,
  );
  const section = screen.getByRole("group", { name: "Card types" });
  // Loaded once mounted.
  await waitFor(() => expect(sa_listCardTypes.mock.callCount()).toBe(1));
  await waitFor(() =>
    expect(within(section).queryByText("Loading the card types…")).toBeNull(),
  );
  return section;
}

/** The card types the section lists, by title, in its order: each has its own Edit. */
const titles = (section: HTMLElement) =>
  within(within(section).getByRole("list"))
    .getAllByRole("listitem")
    .map((item) =>
      within(item)
        .getByRole("button", { name: /^Edit / })
        .getAttribute("aria-label")
        ?.replace(/^Edit /, ""),
    );

describe("CardTypesSection", () => {
  before(async () => {
    mock.module("./card-type-actions", {
      namedExports: { sa_listCardTypes, sa_saveCardType, sa_deleteCardType },
    });
    ({ CardTypesSection } = await import("./card-types-section"));
  });

  beforeEach(() => {
    sa_listCardTypes.mock.resetCalls();
    sa_saveCardType.mock.resetCalls();
    sa_deleteCardType.mock.resetCalls();
    onChanged.mock.resetCalls();
  });

  it("reads the deck's card types, by owner and deck, and says when it has none", async () => {
    const section = await draw([
      type({ details: "Cast by clerics", tags: ["divine"], cardCount: 56 }),
    ]);
    expect(sa_listCardTypes.mock.calls[0].arguments).toEqual([STORY, 12]);
    expect(titles(section)).toEqual(["Spell"]);
    expect(within(section).getByText("Cast by clerics")).toBeInTheDocument();
    expect(within(section).getByText("divine")).toBeInTheDocument();
    expect(within(section).getByText("56 cards")).toBeInTheDocument();
  });

  it("says when the deck has no card types yet", async () => {
    const section = await draw([]);
    expect(
      within(section).getByText("This deck has no card types yet."),
    ).toBeInTheDocument();
  });

  it("adds a card type to the deck, files it in title order, and says it changed", async () => {
    const user = userEvent.setup();
    sa_saveCardType.mock.mockImplementationOnce(async () => ({
      ok: true,
      cardType: type({
        idCardType: 2,
        typeTitle: "Item",
        tags: ["loot", "gear"],
      }),
    }));
    const section = await draw([
      type({}),
      type({ idCardType: 3, typeTitle: "Weapon" }),
    ]);

    await user.click(
      within(section).getByRole("button", { name: "New card type" }),
    );
    await user.type(
      within(section).getByRole("textbox", { name: "Title" }),
      "Item",
    );
    await user.type(
      within(section).getByRole("textbox", { name: /^Tags/ }),
      "loot, gear, ",
    );
    await user.click(
      within(section).getByRole("button", { name: "Save card type" }),
    );

    await waitFor(() => expect(sa_saveCardType.mock.callCount()).toBe(1));
    expect(sa_saveCardType.mock.calls[0].arguments).toEqual([
      STORY,
      { idDeck: 12, typeTitle: "Item", details: "", tags: ["loot", "gear"] },
    ]);
    await waitFor(() =>
      expect(titles(section)).toEqual(["Item", "Spell", "Weapon"]),
    );
    // The form closes; the list is what shows it worked.
    expect(
      within(section).queryByRole("textbox", { name: "Title" }),
    ).toBeNull();
    expect(onChanged.mock.callCount()).toBe(1);
  });

  it("renames a card type from its own values, keeping its id", async () => {
    const user = userEvent.setup();
    sa_saveCardType.mock.mockImplementationOnce(async () => ({
      ok: true,
      cardType: type({ typeTitle: "Spells", details: "Cast" }),
    }));
    const section = await draw([type({ details: "Old", tags: ["magic"] })]);

    await user.click(
      within(section).getByRole("button", { name: "Edit Spell" }),
    );
    const title = within(section).getByRole("textbox", { name: "Title" });
    expect(title).toHaveValue("Spell");
    expect(within(section).getByRole("textbox", { name: /^Tags/ })).toHaveValue(
      "magic",
    );
    await user.clear(title);
    await user.type(title, "Spells");
    const details = within(section).getByRole("textbox", { name: /^Details/ });
    await user.clear(details);
    await user.type(details, "Cast");
    await user.click(
      within(section).getByRole("button", { name: "Save card type" }),
    );

    await waitFor(() => expect(sa_saveCardType.mock.callCount()).toBe(1));
    expect(sa_saveCardType.mock.calls[0].arguments).toEqual([
      STORY,
      {
        idDeck: 12,
        idCardType: 1,
        typeTitle: "Spells",
        details: "Cast",
        tags: ["magic"],
      },
    ]);
    await waitFor(() => expect(titles(section)).toEqual(["Spells"]));
    expect(onChanged.mock.callCount()).toBe(1);
  });

  it("puts a field refusal on the Title field and keeps the form open", async () => {
    const user = userEvent.setup();
    sa_saveCardType.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: { typeTitle: "There is already a card type called Spell." },
    }));
    const section = await draw([type({})]);

    await user.click(
      within(section).getByRole("button", { name: "New card type" }),
    );
    await user.type(
      within(section).getByRole("textbox", { name: "Title" }),
      "Spell",
    );
    await user.click(
      within(section).getByRole("button", { name: "Save card type" }),
    );

    expect(
      await within(section).findByText(
        "There is already a card type called Spell.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("textbox", { name: "Title" }),
    ).toBeInvalid();
    expect(onChanged.mock.callCount()).toBe(0);
  });

  it("shows an unknown key's refusal and a thrown action as the form's own error", async () => {
    const user = userEvent.setup();
    sa_saveCardType.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: { root: "That deck is not yours to change." },
    }));
    const section = await draw([]);

    await user.click(
      within(section).getByRole("button", { name: "New card type" }),
    );
    await user.type(
      within(section).getByRole("textbox", { name: "Title" }),
      "Item",
    );
    await user.click(
      within(section).getByRole("button", { name: "Save card type" }),
    );
    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "That deck is not yours to change.",
    );

    sa_saveCardType.mock.mockImplementationOnce(async () => {
      throw new Error("boom");
    });
    await user.click(
      within(section).getByRole("button", { name: "Save card type" }),
    );
    await waitFor(() =>
      expect(within(section).getByRole("alert")).toHaveTextContent(
        "The card type could not be saved. Try again.",
      ),
    );
  });

  it("deletes a card type no card carries, with no warning, and drops it", async () => {
    const user = userEvent.setup();
    const section = await draw([
      type({}),
      type({ idCardType: 3, typeTitle: "Weapon" }),
    ]);

    await user.click(
      within(section).getByRole("button", { name: "Delete Spell" }),
    );
    expect(screen.queryByText(/carr(y|ies) this type/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(sa_deleteCardType.mock.calls[0]?.arguments).toEqual([STORY, 1]),
    );
    await waitFor(() => expect(titles(section)).toEqual(["Weapon"]));
    expect(onChanged.mock.callCount()).toBe(1);
  });

  it("asks inside the section, not in a portal, so a modal around it does not make the question inert", async () => {
    const user = userEvent.setup();
    const section = await draw([type({})]);

    await user.click(
      within(section).getByRole("button", { name: "Delete Spell" }),
    );
    const question = await screen.findByRole("dialog", { name: "Delete Spell?" });
    expect(section).toContainElement(question);
  });

  it("warns how many cards carry a type before deleting it, singular and plural", async () => {
    const user = userEvent.setup();
    const section = await draw([
      type({ cardCount: 1 }),
      type({ idCardType: 3, typeTitle: "Weapon", cardCount: 4 }),
    ]);

    await user.click(
      within(section).getByRole("button", { name: "Delete Spell" }),
    );
    expect(
      await screen.findByText("1 card carries this type and will have none."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(
      within(section).getByRole("button", { name: "Delete Weapon" }),
    );
    expect(
      await screen.findByText("4 cards carry this type and will have none."),
    ).toBeInTheDocument();
  });

  it("keeps a refused delete in its popover, and the type in the list", async () => {
    const user = userEvent.setup();
    sa_deleteCardType.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That card type is not yours to change.",
    }));
    const section = await draw([type({})]);

    await user.click(
      within(section).getByRole("button", { name: "Delete Spell" }),
    );
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText("That card type is not yours to change."),
    ).toBeInTheDocument();
    expect(titles(section)).toEqual(["Spell"]);
    expect(onChanged.mock.callCount()).toBe(0);
  });

  it("says when the card types could not be read", async () => {
    sa_listCardTypes.mock.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    renderWithProviders(
      <CardTypesSection owner={STORY} idDeck={12} onChanged={onChanged} />,
    );
    expect(
      await screen.findByText("The card types could not be read. Try again."),
    ).toBeInTheDocument();
  });
});
