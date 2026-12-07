import { useState, type ReactNode } from "react";
import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, settle } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { Deck } from "@/components/decks/actions";
import type { DeckOwner } from "@/lib/deck-schemas";
import { ADMIN_DECKS_VIEW } from "@/lib/preference-keys";
import type { UserPreferenceMap } from "@/lib/user-preference-schemas";
import type { DesignRow } from "./deck-designs-table";

const row = (over: Partial<DesignRow>): DesignRow => ({
  idDeck: 1,
  owner: { design: true },
  name: "Basic D&D Spells",
  description: "Every spell a cleric or magic user can learn.",
  kind: "STANDARD",
  spentReturnsDirectly: false,
  order: { groupBy: [], sortColumn: "title", sortDescending: false },
  statBlockNeeds: [],
  version: 3,
  editedAt: new Date("2026-11-30T12:00:00Z"),
  source: null,
  cardCount: 201,
  cardTypeCounts: [],
  canEdit: true,
  sets: ["Basic D&D", "Rules Cyclopedia"],
  ...over,
});

const rows = [
  row({}),
  row({
    idDeck: 2,
    name: "Loot",
    description: "Coins and gems.",
    kind: "SUPPLY",
    version: 1,
    cardCount: 4,
    sets: [],
  }),
  row({
    idDeck: 3,
    name: "Conditions",
    description: "",
    version: 7,
    cardCount: 12,
    sets: ["Palladium"],
  }),
];

const sa_deleteDeck = mock.fn(async (_owner: DeckOwner, _idDeck: number) => ({
  ok: true as const,
}));

// The deck's sheet has its own test file; here, which design it was opened
// on and how, a save it hands back (renaming the design Treasure, or making
// it as design 9), and the Delete it is given to draw.
type SheetProps = {
  owner: DeckOwner;
  deck: Deck | null;
  detailsOpen: boolean;
  inSets?: string[];
  actions?: (deck: Deck) => ReactNode;
  onChanged: (deck: Deck) => void;
  onClose: () => void;
};
const sheets: SheetProps[] = [];
let mounts = 0;
function DeckSheet(props: SheetProps) {
  sheets.push(props);
  useMountCount();
  const { deck, actions, onChanged, onClose } = props;
  return (
    <div role="dialog" aria-label={deck?.name ?? "New deck"}>
      {deck && actions?.(deck)}
      <button
        type="button"
        onClick={() =>
          onChanged({ ...(deck ?? rows[1]), idDeck: deck?.idDeck ?? 9, name: "Treasure" })
        }
      >
        Save
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
function useMountCount() {
  // Counted once per mount, so a sheet drawn afresh shows.
  const [counted] = useState(() => (mounts += 1));
  return counted;
}

// The table keeps its search and sort among the user's preferences.
const sa_setUserPreference = mock.fn(async (_input: unknown) => ({ ok: true as const }));

let DeckDesignsAdmin: typeof import("./deck-designs-admin").DeckDesignsAdmin;
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;

async function renderAdmin(preferences: UserPreferenceMap = {}, openDeck: number | null = null) {
  renderWithProviders(
    <UserPreferencesProvider preferences={preferences}>
      <DeckDesignsAdmin initial={rows} openDeck={openDeck} />
      <Toaster />
    </UserPreferencesProvider>,
  );
  await settle();
}

/** The names down the table, in the order shown. */
function names() {
  const table = screen.getByRole("table", { name: "Deck designs" });
  const [, body] = within(table).getAllByRole("rowgroup");
  return within(body)
    .getAllByRole("row")
    .map((tr) => within(tr).getAllByRole("button")[0].textContent);
}

const rowOf = (name: string) =>
  within(screen.getByRole("table", { name: "Deck designs" }))
    .getByRole("button", { name })
    .closest("tr") as HTMLElement;

describe("DeckDesignsAdmin", () => {
  before(async () => {
    mock.module("@/components/decks/actions", { namedExports: { sa_deleteDeck } });
    mock.module("@/components/decks/deck-sheet", { namedExports: { DeckSheet } });
    mock.module("@/components/preferences/actions", { namedExports: { sa_setUserPreference } });
    ({ DeckDesignsAdmin } = await import("./deck-designs-admin"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(async () => {
    sheets.length = 0;
    mounts = 0;
    window.history.replaceState(null, "", "/admin/decks");
    sa_deleteDeck.mock.resetCalls();
    sa_setUserPreference.mock.resetCalls();
    await renderAdmin();
  });

  afterEach(clearToasts);

  it("lists every design by name, each opening it in the sheet from its name or Edit, details open", async () => {
    expect(names()).toEqual(["Basic D&D Spells", "Conditions", "Loot"]);
    const u = userEvent.setup();

    await u.click(within(rowOf("Loot")).getByRole("button", { name: "Loot" }));
    await screen.findByRole("dialog", { name: "Loot" });
    expect(sheets.at(-1)).toMatchObject({
      owner: { design: true },
      deck: { idDeck: 2 },
      detailsOpen: true,
      inSets: [],
    });
    await u.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await u.click(screen.getByRole("button", { name: "Edit Basic D&D Spells" }));
    await screen.findByRole("dialog", { name: "Basic D&D Spells" });
    expect(sheets.at(-1)).toMatchObject({
      deck: { idDeck: 1 },
      inSets: ["Basic D&D", "Rules Cyclopedia"],
    });
  });

  it("New deck opens an empty design, which stays open as its first save adds its row", async () => {
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "New deck" }));
    const sheet = await screen.findByRole("dialog", { name: "New deck" });
    expect(sheets.at(-1)).toMatchObject({ deck: null, detailsOpen: true });
    // Nothing to name in the address until it is saved.
    expect(window.location.search).toBe("");

    await u.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(names()).toContain("Treasure");
    expect(await screen.findByRole("dialog", { name: "Treasure" })).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe("?deck=9"));
    expect(sheets.at(-1)?.deck).toMatchObject({ idDeck: 9 });
    // The same sheet, not one drawn afresh.
    expect(mounts).toBe(1);
  });

  it("a design changed in the sheet shows on its row, keeping the sets it is in", async () => {
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Edit Basic D&D Spells" }));
    const sheet = await screen.findByRole("dialog", { name: "Basic D&D Spells" });

    await u.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(names()).toEqual(["Conditions", "Loot", "Treasure"]);
    expect(within(rowOf("Treasure")).getByText("Basic D&D, Rules Cyclopedia")).toBeInTheDocument();
  });

  it("Delete in the sheet asks first, then closes it and takes the design's row away", async () => {
    const u = userEvent.setup();
    await u.click(within(rowOf("Loot")).getByRole("button", { name: "Loot" }));
    const sheet = await screen.findByRole("dialog", { name: "Loot" });

    await u.click(within(sheet).getByRole("button", { name: "Delete deck" }));
    const popover = await screen.findByRole("dialog", { name: "Delete Loot?" });
    await u.click(within(popover).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(sa_deleteDeck.mock.callCount()).toBe(1));
    expect(sa_deleteDeck.mock.calls[0].arguments).toEqual([{ design: true }, 2]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Loot" })).toBeNull());
    expect(names()).toEqual(["Basic D&D Spells", "Conditions"]);
  });

  it("opens the design a ?deck= link names, and closing it takes the ?deck= off the address", async () => {
    cleanup();
    window.history.replaceState(null, "", "/admin/decks?deck=3");
    await renderAdmin({}, 3);

    expect(await screen.findByRole("dialog", { name: "Conditions" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("opens nothing for a ?deck= that names no design, and takes it off the address", async () => {
    cleanup();
    window.history.replaceState(null, "", "/admin/decks?deck=99");
    await renderAdmin({}, 99);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("keeps the open design in the address, leaving the rest of it alone", async () => {
    window.history.replaceState(null, "", "/admin/decks?tab=all#top");
    const u = userEvent.setup();
    await u.click(within(rowOf("Loot")).getByRole("button", { name: "Loot" }));
    const sheet = await screen.findByRole("dialog", { name: "Loot" });
    expect(`${window.location.search}${window.location.hash}`).toBe("?tab=all&deck=2#top");

    await u.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(`${window.location.search}${window.location.hash}`).toBe("?tab=all#top"),
    );
  });

  it("shows each design's kind, cards, sets and version", () => {
    const spells = rowOf("Basic D&D Spells");
    expect(within(spells).getByText("Standard")).toBeInTheDocument();
    expect(within(spells).getByText("201")).toBeInTheDocument();
    expect(within(spells).getByText("Basic D&D, Rules Cyclopedia")).toBeInTheDocument();
    expect(within(spells).getByText("v3")).toBeInTheDocument();
    expect(within(rowOf("Loot")).getByText("Supply")).toBeInTheDocument();
  });

  it("narrows the list by name, description or system", async () => {
    const u = userEvent.setup();
    const search = screen.getByRole("searchbox", { name: "Search deck designs" });
    await u.type(search, "loot");
    expect(names()).toEqual(["Loot"]);

    await u.clear(search);
    await u.type(search, "magic user");
    expect(names()).toEqual(["Basic D&D Spells"]);

    await u.clear(search);
    await u.type(search, "palladium");
    expect(names()).toEqual(["Conditions"]);

    await u.clear(search);
    await u.type(search, "nothing like it");
    expect(screen.getByText("No deck design matches.")).toBeInTheDocument();
  });

  it("sorts by a header, and the other way on a second press", async () => {
    const u = userEvent.setup();
    const cards = screen.getByRole("button", { name: "Cards" });
    await u.click(cards);
    const header = screen.getByRole("columnheader", { name: "Cards" });
    const first = header.getAttribute("aria-sort");
    const once = names();
    await u.click(cards);
    const twice = names();
    expect(twice).toEqual([...once].reverse());
    expect(header).not.toHaveAttribute("aria-sort", first ?? "");
    // Either way round, the cards' counts order the rows.
    expect([once, twice]).toContainEqual(["Loot", "Conditions", "Basic D&D Spells"]);
  });

  it("keeps the search and the sort among the user's preferences, once they pause", async () => {
    const u = userEvent.setup();
    // Opening the page saves nothing.
    expect(sa_setUserPreference.mock.callCount()).toBe(0);

    await u.type(screen.getByRole("searchbox", { name: "Search deck designs" }), "o");
    await u.click(screen.getByRole("button", { name: "Version" }));

    await waitFor(() => expect(sa_setUserPreference.mock.callCount()).toBe(1));
    const [{ key, value }] = sa_setUserPreference.mock.calls[0].arguments as [
      { key: string; value: { search: string; sorting: { id: string }[] } },
    ];
    expect(key).toBe(ADMIN_DECKS_VIEW);
    expect(value.search).toBe("o");
    expect(value.sorting.map(({ id }) => id)).toEqual(["version"]);
  });

  it("comes back with the search and the sort it was left with", async () => {
    cleanup();
    // "e" leaves out Conditions; by version, Loot (v1) comes before the spells (v3).
    await renderAdmin({
      [ADMIN_DECKS_VIEW]: { search: "e", sorting: [{ id: "version", desc: false }] },
    });

    expect(screen.getByRole("searchbox", { name: "Search deck designs" })).toHaveValue("e");
    expect(names()).toEqual(["Loot", "Basic D&D Spells"]);
    expect(screen.getByRole("columnheader", { name: "Version" })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });

  it("goes back to its name order when the stored sort no longer reads", async () => {
    cleanup();
    await renderAdmin({ [ADMIN_DECKS_VIEW]: { search: 5, sorting: [{ id: "gone", desc: true }] } });

    expect(screen.getByRole("searchbox", { name: "Search deck designs" })).toHaveValue("");
    expect(names()).toEqual(["Basic D&D Spells", "Conditions", "Loot"]);
  });

  it("deletes a design after asking, and takes its row away", async () => {
    const u = userEvent.setup();
    await u.click(within(rowOf("Loot")).getByRole("button", { name: "Delete Loot" }));
    const popover = await screen.findByRole("dialog", { name: "Delete Loot?" });
    await u.click(within(popover).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(sa_deleteDeck.mock.callCount()).toBe(1));
    expect(sa_deleteDeck.mock.calls[0].arguments).toEqual([{ design: true }, 2]);
    await waitFor(() => expect(names()).toEqual(["Basic D&D Spells", "Conditions"]));
  });
});
