import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { DeckOrder, DeckOwner } from "@/lib/deck-schemas";
import { hideValues, sortCards, type SortableCard } from "@/lib/decks";
import type { JsonValue } from "@/lib/user-preference-schemas";

const OWNER: DeckOwner = { idStory: 3 };
const KEY = "deck.view.story.5";

let nextId = 1;
const card = (title: string, over: Partial<SortableCard> = {}): SortableCard => ({
  id: nextId++,
  title,
  tags: [],
  sortOrder: null,
  kind: "STATIC",
  cardTypeTitle: null,
  copies: null,
  counterMax: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  properties: {},
  ...over,
});

const CARDS = [
  card("Bless", { cardTypeTitle: "Cleric", properties: { level: 1 } }),
  card("Sleep", { cardTypeTitle: "Magic-User", properties: { level: 1 } }),
  card("Aid", { cardTypeTitle: "Cleric", properties: { level: 2 } }),
];
const GROUPED: DeckOrder = {
  groupBy: ["card_type", "property:level"],
  sortColumn: "title",
  sortDescending: false,
};

const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));

type PreferencesModule = typeof import("@/components/preferences/user-preferences-provider");
let UserPreferencesProvider: PreferencesModule["UserPreferencesProvider"];
let CardListControls: typeof import("./card-list-controls").CardListControls;
let useDeckView: typeof import("./use-deck-view").useDeckView;

/** The controls over a list of the deck's titles, as the deck editor and Pick use them. */
function Harness({ idDeck, order }: { idDeck: number; order: DeckOrder }) {
  const view = useDeckView(OWNER, idDeck);
  const shown = sortCards(hideValues(CARDS, order, view.hidden), order, {
    grouped: !view.ungrouped,
  });
  return (
    <>
      <CardListControls order={order} cards={CARDS} view={view} />
      <ul aria-label="Shown">
        {shown.map((one) => (
          <li key={one.id}>{one.title}</li>
        ))}
      </ul>
    </>
  );
}

function draw(
  preferences: Record<string, JsonValue> = {},
  { idDeck = 5, order = GROUPED }: { idDeck?: number; order?: DeckOrder } = {},
) {
  renderWithProviders(
    <UserPreferencesProvider preferences={preferences}>
      <Harness idDeck={idDeck} order={order} />
    </UserPreferencesProvider>,
  );
}

const shown = () =>
  within(screen.getByRole("list", { name: "Shown" }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);

const lastSaved = () => sa_setUserPreference.mock.calls.at(-1)?.arguments[0];

describe("CardListControls", () => {
  before(async () => {
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference },
    });
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
    ({ CardListControls } = await import("./card-list-controls"));
    ({ useDeckView } = await import("./use-deck-view"));
  });

  beforeEach(() => sa_setUserPreference.mock.resetCalls());

  it("offers neither Filter nor Ungroup for a deck with no groupings", () => {
    draw({}, { order: { ...GROUPED, groupBy: [] } });
    expect(screen.queryByRole("button", { name: /^Filter/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ungroup" })).toBeNull();
    expect(shown()).toEqual(["Aid", "Bless", "Sleep"]);
  });

  it("switching a value off hides its cards, and is kept for this deck", async () => {
    draw();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    const types = await screen.findByRole("group", { name: "Card type" });
    await user.click(within(types).getByRole("checkbox", { name: /^Cleric/ }));

    await waitFor(() => expect(shown()).toEqual(["Sleep"]));
    expect(lastSaved()).toEqual({
      key: KEY,
      value: { ungrouped: false, hidden: { card_type: [JSON.stringify("Cleric")] } },
    });
    expect(screen.getByRole("button", { name: /^Filter/ })).toHaveAccessibleName(/1 hidden/);
  });

  it("Ungroup lists the cards by the sort field alone, and is kept for this deck", async () => {
    draw();
    expect(shown()).toEqual(["Bless", "Aid", "Sleep"]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Ungroup" }));
    await waitFor(() => expect(shown()).toEqual(["Aid", "Bless", "Sleep"]));
    expect(lastSaved()).toEqual({ key: KEY, value: { ungrouped: true, hidden: {} } });
    expect(screen.getByRole("button", { name: "Group" })).toBeInTheDocument();
  });

  it("one deck's view does not reach another deck", () => {
    draw(
      { [KEY]: { ungrouped: true, hidden: { card_type: [JSON.stringify("Cleric")] } } },
      { idDeck: 6 },
    );
    expect(shown()).toEqual(["Bless", "Aid", "Sleep"]);
    expect(screen.getByRole("button", { name: "Ungroup" })).toBeInTheDocument();
  });

  it("a stored value no card has hides nothing, and Show all brings the rest back", async () => {
    draw({
      [KEY]: {
        ungrouped: false,
        hidden: { card_type: [JSON.stringify("Druid"), JSON.stringify("Magic-User")] },
      },
    });
    expect(shown()).toEqual(["Bless", "Aid"]);
    expect(screen.getByRole("button", { name: /^Filter/ })).toHaveAccessibleName(/1 hidden/);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    await user.click(await screen.findByRole("button", { name: "Show all" }));
    await waitFor(() => expect(shown()).toEqual(["Bless", "Aid", "Sleep"]));
    expect(lastSaved()).toEqual({ key: KEY, value: { ungrouped: false, hidden: {} } });
  });

  it("reads a stored view it cannot make sense of as the default", () => {
    draw({ [KEY]: "grouped, please" });
    expect(shown()).toEqual(["Bless", "Aid", "Sleep"]);
    expect(screen.getByRole("button", { name: "Ungroup" })).toBeInTheDocument();
  });
});
