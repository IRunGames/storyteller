import type { JsonValue } from "@/lib/user-preference-schemas";

/** The Deck designs table's columns that sort, by their TanStack ids. */
const SORTABLE = ["name", "kind", "cardCount", "sets", "version", "editedAt"];

/**
 * How an administrator left the Deck designs table, kept among their
 * preferences under ADMIN_DECKS_VIEW: the search box as typed, and the sort
 * as TanStack Table holds it, a column and its direction (an empty list when
 * they clicked the sort away).
 */
export type DeckDesignsView = {
  search: string;
  sorting: { id: string; desc: boolean }[];
};

/** A table never left any way: no search, by name A to Z. */
export const DEFAULT_DECK_DESIGNS_VIEW: DeckDesignsView = {
  search: "",
  sorting: [{ id: "name", desc: false }],
};

/**
 * A stored view as far as it reads. A search that is not text reads as none,
 * and a sort that is not a list of sortable columns, each with a direction,
 * as the default: a column since renamed or a value edited by hand puts the
 * table back to its name order rather than breaking it.
 */
export function readDeckDesignsView(value: JsonValue | undefined): DeckDesignsView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_DECK_DESIGNS_VIEW;
  const search = typeof value.search === "string" ? value.search : "";
  const sorting = value.sorting;
  const sorts =
    Array.isArray(sorting) &&
    sorting.every(
      (sort) =>
        !!sort &&
        typeof sort === "object" &&
        !Array.isArray(sort) &&
        typeof sort.id === "string" &&
        SORTABLE.includes(sort.id) &&
        typeof sort.desc === "boolean",
    );
  return {
    search,
    sorting: sorts
      ? (sorting as { id: string; desc: boolean }[]).map(({ id, desc }) => ({ id, desc }))
      : DEFAULT_DECK_DESIGNS_VIEW.sorting,
  };
}
