import {
  CARD_KIND_LABELS,
  CARD_KINDS,
  propertyKey,
  SORT_LABELS,
  type CardKind,
  type DeckOrder,
  type GroupField,
  type SortColumn,
  type SortField,
} from "./deck-schemas";

// The one order every list of a deck's cards uses: the deck editor, Pick and
// hands, on the server (a track's next card, a Manual order move) and in the
// browser alike. Keeping it here, free of the database, means they cannot
// disagree.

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
  /** The card's own JSON object, whose top-level keys a deck may group or sort by. */
  properties: Record<string, unknown>;
};

/**
 * A card's value for a grouping or the sort field: a number, a text, or
 * null for none. A property's number is a number, and so is a string that
 * is a plain decimal number ("10"), so a level typed as text still follows
 * 9; other strings are text, a boolean the text "true" or "false"; null, an
 * empty string, a list, an object or a missing key are no value.
 */
export type FieldValue = number | string | null;

// A fixed locale, not the runtime's: a track steps through cards in this order
// on the server and shows them in it in the browser, so both must sort alike.
const collator = new Intl.Collator("en", { sensitivity: "base" });

const DECIMAL = /^\s*-?(?:\d+(?:\.\d+)?|\.\d+)\s*$/;

function propertyValue(value: unknown): FieldValue {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return String(value);
  if (typeof value !== "string" || value.trim() === "") return null;
  return DECIMAL.test(value) ? Number(value) : value;
}

/** A card's value in a grouping or sort field, null where it has none. */
export function cardFieldValue(card: SortableCard, field: GroupField | SortField): FieldValue {
  const key = propertyKey(field);
  if (key !== null) {
    return Object.hasOwn(card.properties, key) ? propertyValue(card.properties[key]) : null;
  }
  switch (field as SortColumn) {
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
  return null;
}

/**
 * Two non-null values of one field, ascending: a kind by its place in
 * CARD_KINDS (Static, Spendable, Tappable), otherwise numbers before text,
 * numbers by size and text by the collator.
 */
function compareValues(field: string, a: string | number, b: string | number): number {
  if (field === "kind") {
    return CARD_KINDS.indexOf(a as CardKind) - CARD_KINDS.indexOf(b as CardKind);
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return collator.compare(a, b);
}

// No value last whichever way the field runs, so the direction is applied
// only to what has one.
function compareField(field: string, a: FieldValue, b: FieldValue, descending: boolean) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const result = compareValues(field, a, b);
  return descending ? -result : result;
}

/**
 * Two values of one grouping, ascending, and never equal unless they are the
 * same value: the collator calls "Fire" and "fire" (or "Évocation" and
 * "Evocation") equal, but each is a heading of its own (groupCards,
 * hideValues and the filter tell values apart exactly), so a tie is broken
 * by code-unit order and each value's cards stay together. The sort field
 * keeps the collator alone.
 */
function compareGroupValues(field: string, a: FieldValue, b: FieldValue): number {
  const result = compareField(field, a, b, false);
  if (result || typeof a !== "string" || typeof b !== "string" || a === b) return result;
  return a < b ? -1 : 1;
}

function compareGroups<T extends SortableCard>(a: T, b: T, order: DeckOrder) {
  for (const field of order.groupBy) {
    const result = compareGroupValues(field, cardFieldValue(a, field), cardFieldValue(b, field));
    if (result) return result;
  }
  return 0;
}

/**
 * A new array of the cards in the deck's order; the argument is left as it
 * was. Grouped (the default), the cards run under each grouping in turn,
 * always ascending, then by the sort field in its direction, then by id;
 * ungrouped, by the sort field alone, then by id.
 */
export function sortCards<T extends SortableCard>(
  cards: T[],
  order: DeckOrder,
  { grouped = true }: { grouped?: boolean } = {},
): T[] {
  return [...cards].sort((a, b) => {
    if (grouped) {
      const byGroups = compareGroups(a, b, order);
      if (byGroups) return byGroups;
    }
    const byField = compareField(
      order.sortColumn,
      cardFieldValue(a, order.sortColumn),
      cardFieldValue(b, order.sortColumn),
      order.sortDescending,
    );
    return byField || a.id - b.id;
  });
}

/** A field as the deck form, the filter and the headings name it: "Card type", "Level". */
export function fieldLabel(field: GroupField | SortField): string {
  const key = propertyKey(field);
  if (key === null) return SORT_LABELS[field as SortColumn] ?? field;
  const words = key.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * One value as a heading part: a property's number after its key ("Level
 * 3"), a property's text as it is ("Legend"), a card type by its title, a
 * kind by its label, and no value as "No level", "No card type".
 */
export function valueLabel(field: GroupField, value: FieldValue): string {
  if (value === null) return `No ${fieldLabel(field).toLowerCase()}`;
  if (field === "kind") return CARD_KIND_LABELS[value as CardKind] ?? String(value);
  if (propertyKey(field) !== null && typeof value === "number") {
    return `${fieldLabel(field)} ${value}`;
  }
  return String(value);
}

/** A value as the filter remembers it: its JSON, so 1, "1" and null stay apart. */
export function valueToken(value: FieldValue): string {
  return JSON.stringify(value);
}

/**
 * The cards of one heading: `values` holds each grouping's value in order,
 * `heading` their labels joined with " › ", and `key` a string unique among
 * a list's groups (for React and for remembering).
 */
export type CardGroup<T> = { key: string; values: FieldValue[]; heading: string; cards: T[] };

/**
 * The runs of cards sortCards put together, one per combination of values,
 * in its order. A deck with no groupings is one group with an empty heading;
 * no cards, no groups.
 */
export function groupCards<T extends SortableCard>(sorted: T[], order: DeckOrder): CardGroup<T>[] {
  const groups: CardGroup<T>[] = [];
  for (const card of sorted) {
    const values = order.groupBy.map((field) => cardFieldValue(card, field));
    const key = JSON.stringify(values);
    const last = groups.at(-1);
    if (last && last.key === key) {
      last.cards.push(card);
      continue;
    }
    groups.push({
      key,
      values,
      heading: order.groupBy.map((field, at) => valueLabel(field, values[at])).join(" › "),
      cards: [card],
    });
  }
  return groups;
}

/**
 * Whether two cards sit under the same heading, the only place Manual order
 * can tell them apart: sortCards settles the groupings before it reads the
 * sort field, so swapping the numbers of cards in different groups moves
 * nothing on screen. With no groupings every card is one group.
 */
export function sameSortGroup(a: SortableCard, b: SortableCard, order: DeckOrder): boolean {
  return order.groupBy.every(
    (field) => compareGroupValues(field, cardFieldValue(a, field), cardFieldValue(b, field)) === 0,
  );
}

/** The values switched off in a list's filter, as valueTokens, by grouping field. */
export type HiddenValues = Record<string, string[]>;

/**
 * The cards whose value in none of the deck's groupings is switched off. A
 * hidden value of a grouping the deck no longer has, or one no card has any
 * more, hides nothing.
 */
export function hideValues<T extends SortableCard>(
  cards: T[],
  order: DeckOrder,
  hidden: HiddenValues,
): T[] {
  const off = order.groupBy
    .map((field) => ({ field, tokens: new Set(hidden[field] ?? []) }))
    .filter(({ tokens }) => tokens.size > 0);
  if (!off.length) return cards;
  return cards.filter((card) =>
    off.every(({ field, tokens }) => !tokens.has(valueToken(cardFieldValue(card, field)))),
  );
}

/** A grouping as the filter offers it: its values in order, each with how many cards have it. */
export type GroupingChoice = {
  field: GroupField;
  label: string;
  values: { token: string; label: string; count: number }[];
};

/** Each of the deck's groupings with the values its cards have, in the order the headings run. */
export function groupingChoices(cards: SortableCard[], order: DeckOrder): GroupingChoice[] {
  return order.groupBy.map((field) => {
    const counts = new Map<string, { value: FieldValue; count: number }>();
    for (const card of cards) {
      const value = cardFieldValue(card, field);
      const token = valueToken(value);
      const seen = counts.get(token);
      if (seen) seen.count += 1;
      else counts.set(token, { value, count: 1 });
    }
    const values = [...counts.entries()]
      .sort(([, a], [, b]) => compareGroupValues(field, a.value, b.value))
      .map(([token, { value, count }]) => ({ token, label: valueLabel(field, value), count }));
    return { field, label: fieldLabel(field), values };
  });
}

/** Every top-level key the cards' properties have, once each, sorted: what the deck form offers to group or sort by. */
export function propertyKeys(cards: { properties: Record<string, unknown> }[]): string[] {
  return [...new Set(cards.flatMap((card) => Object.keys(card.properties)))].sort(collator.compare);
}

/**
 * A deck's card order in a few words, for places that show a deck without
 * its cards (DeckCard): "Grouped by Card type › Level, then Title", "By
 * Card type, descending".
 */
export function deckOrderSummary(order: DeckOrder): string {
  const field = fieldLabel(order.sortColumn);
  const backwards = order.sortDescending ? ", descending" : "";
  if (!order.groupBy.length) return `By ${field}${backwards}`;
  return `Grouped by ${order.groupBy.map(fieldLabel).join(" › ")}, then ${field}${backwards}`;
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
 * Every tag a deck's cards carry, once each, sorted: the tag filter of the
 * deck editor and of Pick.
 */
export function cardTags(cards: { tags: string[] }[]): string[] {
  return [...new Set(cards.flatMap((card) => card.tags))].sort();
}
