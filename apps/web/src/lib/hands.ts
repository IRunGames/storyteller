import type { DeckKind, DeckOrder } from "./deck-schemas";
import type { StatBlockNeed } from "./card-rolls";
import { sortCards, type SortableCard } from "./decks";

// The parts of a hand that need no database: a blind draw, a hand's cards
// grouped by deck, and a stack's top card. Free of the database so the client
// can use them too.

/**
 * A card of a story's deck that a draw may take a copy of: the deck card, and
 * its copies left, null where the supply is unlimited.
 */
export type DrawableCard = { idDeckCard: number; left: number | null };

/**
 * Picks up to `count` deck cards blind, each pick weighted by the copies left
 * (an unlimited card weighs 1), and answers their ids. A card's copies go down
 * as it is picked and it leaves at 0; the same card may come up again. Fewer
 * than `count` come back when the deck runs out. `random` returns a number in
 * [0, 1).
 */
export function chooseDraw(
  deckCards: DrawableCard[],
  count: number,
  random: () => number,
): number[] {
  const pool = deckCards
    .filter((card) => card.left === null || card.left > 0)
    .map((card) => ({ ...card }));
  const chosen: number[] = [];
  while (chosen.length < count && pool.length > 0) {
    const weights = pool.map((card) => card.left ?? 1);
    const total = weights.reduce((sum, w) => sum + w, 0);
    let target = random() * total;
    let index = 0;
    while (index < pool.length - 1 && target >= weights[index]) {
      target -= weights[index];
      index++;
    }
    const picked = pool[index];
    chosen.push(picked.idDeckCard);
    if (picked.left !== null) {
      picked.left -= 1;
      if (picked.left === 0) pool.splice(index, 1);
    }
  }
  return chosen;
}

/** A deck as a hand shows it: enough to title its group and order its cards. */
export type HandDeck = {
  idDeck: number;
  name: string;
  kind: DeckKind;
  spentReturnsDirectly: boolean;
  order: DeckOrder;
  statBlockNeeds: StatBlockNeed[];
};

/**
 * A hand's cards grouped by deck: the home deck's group first, then the others
 * by deck name, each group in its deck's card order. Decks with no cards in the
 * hand leave no group.
 */
export function groupHandCards<T extends { idDeck: number } & SortableCard>(
  cards: T[],
  decks: HandDeck[],
  homeDeck: number | null,
): { deck: HandDeck; cards: T[] }[] {
  // A fixed locale, not the runtime's: the server works out a track's next
  // card from this order and the browser draws it, so both must agree.
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  return decks
    .map((deck) => ({
      deck,
      cards: sortCards(
        cards.filter((card) => card.idDeck === deck.idDeck),
        deck.order,
      ),
    }))
    .filter((group) => group.cards.length > 0)
    .sort((a, b) => {
      const aHome = a.deck.idDeck === homeDeck;
      const bHome = b.deck.idDeck === homeDeck;
      if (aHome !== bHome) return aHome ? -1 : 1;
      return collator.compare(a.deck.name, b.deck.name);
    });
}

/** The top card of a stack: the one dealt last, so the highest idCard. */
export function stackTop<T extends { idCard: number }>(cards: T[]): T | null {
  let top: T | null = null;
  for (const card of cards) {
    if (top === null || card.idCard > top.idCard) top = card;
  }
  return top;
}

/** The selectable cards of a hand's groups, in the order the groups show them. */
export function trackOrder<T extends { isSelectable: boolean }>(
  groups: { cards: T[] }[],
): T[] {
  return groups.flatMap((group) =>
    group.cards.filter((card) => card.isSelectable),
  );
}

/**
 * The card a track steps to: one step in `delta`'s direction from the first
 * active card in `order`. With none active, the first (forward) or the last
 * (back). Null at either end, and for an empty track.
 */
export function trackStep(
  order: { idCard: number; isSelected: boolean }[],
  delta: -1 | 1,
): number | null {
  if (!order.length) return null;
  const active = order.findIndex((card) => card.isSelected);
  if (active === -1) return (delta === 1 ? order[0] : order.at(-1))!.idCard;
  return order[active + delta]?.idCard ?? null;
}

/** Each group with only its cards that cannot be active; groups left empty are dropped. */
export function otherGroups<T extends { isSelectable: boolean }, D>(
  groups: { deck: D; cards: T[] }[],
): { deck: D; cards: T[] }[] {
  return groups
    .map(({ deck, cards }) => ({
      deck,
      cards: cards.filter((card) => !card.isSelectable),
    }))
    .filter((group) => group.cards.length > 0);
}
