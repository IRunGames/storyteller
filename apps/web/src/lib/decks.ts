import { SORT_LABELS, type CardKind, type DeckOrder } from "./deck-schemas";

// The one order every list of a deck's cards uses: the deck editor, Pick and
// hands. Keeping it here, free of the database, means they cannot disagree.

/**
 * What the order needs to know of a card. `id` is the card's id in its
 * deck's own table, a design's card_designs or a story deck's deck_cards; it
 * breaks ties, so two cards alike in every sort key keep one order.
 */
export type SortableCard = {
  id: number;
  title: string;
  tags: string[];
  sortOrder: number | null;
  kind: CardKind;
  cardTypeTitle: string | null;
  copies: number | null;
  counterMax: number | null;
  createdAt: Date;
};

// A fixed locale, not the runtime's: a track steps through cards in this order
// on the server and shows them in it in the browser, so both must sort alike.
const collator = new Intl.Collator("en", { sensitivity: "base" });

// Nulls last whichever way the column runs, so the direction is applied by the
// caller only to what this calls non-null.
function compareNullable<V>(
  a: V | null,
  b: V | null,
  compare: (x: V, y: V) => number,
  descending: boolean,
) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return descending ? -compare(a, b) : compare(a, b);
}

const compareNumbers = (a: number, b: number) => a - b;

/** A card's value in a sort column, null where it has none. */
function columnValue(card: SortableCard, column: DeckOrder["sortColumn"]): string | number | null {
  switch (column) {
    case "title":
      return card.title;
    case "sort_order":
      return card.sortOrder;
    case "kind":
      return card.kind;
    case "card_type":
      return card.cardTypeTitle;
    case "copies":
      return card.copies;
    case "counter_max":
      return card.counterMax;
    case "created_at":
      return card.createdAt.getTime();
  }
}

// The place of the first listed tag a card carries, or past the list when it
// carries none.
function tagRank(card: SortableCard, sortTags: string[]) {
  const ranks = card.tags.map((tag) => sortTags.indexOf(tag)).filter((at) => at >= 0);
  return ranks.length ? Math.min(...ranks) : sortTags.length;
}

// Cards compared by their own tags, alphabetically and element by element: a
// card whose tags are a start of another's comes first, and untagged is last.
function compareOwnTags(a: SortableCard, b: SortableCard) {
  if (!a.tags.length || !b.tags.length)
    return a.tags.length === b.tags.length ? 0 : a.tags.length ? -1 : 1;
  const x = [...a.tags].sort(collator.compare);
  const y = [...b.tags].sort(collator.compare);
  for (let at = 0; at < Math.min(x.length, y.length); at++) {
    const result = collator.compare(x[at], y[at]);
    if (result) return result;
  }
  return x.length - y.length;
}

/** A new array of the cards in the deck's order; the argument is left as it was. */
export function sortCards<T extends SortableCard>(cards: T[], order: DeckOrder): T[] {
  return [...cards].sort((a, b) => {
    if (order.sortByTags) {
      const rank = tagRank(a, order.sortTags);
      const byRank = rank - tagRank(b, order.sortTags);
      if (byRank) return byRank;
      // Own tags only order cards carrying none of the listed tags; inside a
      // listed tag's group the sort column decides.
      if (rank === order.sortTags.length) {
        const byTags = compareOwnTags(a, b);
        if (byTags) return byTags;
      }
    }
    const x = columnValue(a, order.sortColumn);
    const y = columnValue(b, order.sortColumn);
    const byColumn = compareNullable<string | number>(
      x,
      y,
      (p, q) =>
        typeof p === "string" ? collator.compare(p, q as string) : compareNumbers(p, q as number),
      order.sortDescending,
    );
    return byColumn || a.id - b.id;
  });
}

/**
 * Whether two cards sit in the same tag group of the deck's order, the only
 * place Manual order can tell them apart: sortCards settles the tags before it
 * reads the sort column, so swapping the numbers of cards in different groups
 * moves nothing on screen. A card with none of the listed tags is grouped by
 * its own tags, as sortCards compares them. With Sort by tags off every card
 * is one group.
 */
export function sameSortGroup(a: SortableCard, b: SortableCard, order: DeckOrder): boolean {
  if (!order.sortByTags) return true;
  const rank = tagRank(a, order.sortTags);
  if (rank !== tagRank(b, order.sortTags)) return false;
  return rank !== order.sortTags.length || compareOwnTags(a, b) === 0;
}

const SUMMARY_TAGS = 3;

/**
 * A deck's card order in a few words, for places that show a deck without
 * its cards (DeckCard): "By tags (level 1, level 2), then Title", "By Card
 * type, descending". Names at most SUMMARY_TAGS sort tags.
 */
export function deckOrderSummary(order: DeckOrder): string {
  const column = SORT_LABELS[order.sortColumn];
  const backwards = order.sortDescending ? ", descending" : "";
  if (!order.sortByTags) return `By ${column}${backwards}`;
  const listed = order.sortTags.slice(0, SUMMARY_TAGS).join(", ");
  const more = order.sortTags.length > SUMMARY_TAGS ? "…" : "";
  const tags = order.sortTags.length ? `tags (${listed}${more})` : "tags";
  return `By ${tags}, then ${column}${backwards}`;
}

/**
 * A design as Add a deck and Add design offer it: "Basic D&D Spells · v3 ·
 * 201 cards", its name, its version and how many cards a copy starts with.
 */
export function designLabel(design: { name: string; version: number; cardCount: number }): string {
  const cards = design.cardCount === 1 ? "card" : "cards";
  return `${design.name} · v${design.version} · ${design.cardCount} ${cards}`;
}

/**
 * Every tag a deck's cards carry, once each, sorted: the deck editor's tag
 * filter, and the sort tags its form suggests.
 */
export function cardTags(cards: { tags: string[] }[]): string[] {
  return [...new Set(cards.flatMap((card) => card.tags))].sort();
}
