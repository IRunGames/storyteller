import { and, asc, count, eq, getTableColumns, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  deckCardColumns,
  toDeckCardData,
  toDeckOrder,
  type DeckCardData,
  type DeckCardRow,
  type Tx,
} from "@/db/decks";
import { cards, deckCards, decks, handTemplates, hands, sCardTypes, sHandTypes } from "@/db/schema";
import { HAND_LAYOUTS, layoutOf, type HandLayout, type HandOwner } from "@/lib/hand-schemas";
import { readStatBlockNeeds } from "@/lib/card-rolls";
import type { DrawableCard, HandDeck } from "@/lib/hands";

// A hand as the table reads it, and what is left in a story's deck. A story
// deals only from its own decks (decks, their cards deck_cards), and a dealt
// card (cards) is a copy of one deck card; two copies of one design in a story
// are two decks, each with its own deck cards, dealt cards and piles. Who may
// touch a hand is decided in db/story-access.ts (handOwnerAccess); the reads
// here take `canEdit` from the caller, which has already asked.

/**
 * A card in a hand: its deck card as the deck editor reads it (so `id` is the
 * deck card's id, id_deck_card), and what the dealt copy (`idCard`) has done.
 */
export type HandCard = DeckCardData & {
  idCard: number;
  isTapped: boolean;
  counter: number | null;
  /** Active: the dealt copy is selected and its deck card still allows it (Call 9). */
  isSelected: boolean;
  /** The slot of the hand the card sits in, as stored; null when it is in none. */
  slot: string | null;
};

export type Hand = {
  idHand: number;
  idStory: number;
  owner: HandOwner;
  name: string;
  layout: HandLayout;
  state: "open" | "closed" | null;
  idDeck: number | null;
  slots: string[];
  cards: HandCard[];
  /** The home deck and every deck a card of the hand comes from: all of them the hand's story's. */
  decks: HandDeck[];
  /**
   * The hand template it follows, whose name, deck and slots are the hand's,
   * and whose layout is too unless the hand was given one of its own (the
   * template's `layout` then differs from the hand's); null for an ordinary
   * hand.
   */
  template: { idHandTemplate: number; name: string; layout: HandLayout } | null;
  canEdit: boolean;
};

type HandRow = typeof hands.$inferSelect & {
  layoutTitle: string;
  templateName: string | null;
  templateType: number | null;
};

const LAYOUT_TITLES = new Set<string>(Object.keys(HAND_LAYOUTS));

function toHandDeck(row: typeof decks.$inferSelect): HandDeck {
  return {
    idDeck: row.idDeck,
    name: row.name,
    kind: row.kind,
    spentReturnsDirectly: row.spentReturnsDirectly,
    order: toDeckOrder(row),
    statBlockNeeds: readStatBlockNeeds(row.statBlockNeeds),
  };
}

/** One of the story's own decks as a hand shows it; null for a deck that is not the story's, or none. */
export async function readHandDeck(idStory: number, idDeck: number): Promise<HandDeck | null> {
  const [row] = await db
    .select()
    .from(decks)
    .where(and(eq(decks.idDeck, idDeck), eq(decks.idStory, idStory)))
    .limit(1);
  return row ? toHandDeck(row) : null;
}

/**
 * A dealt card read with its deck card, for a select from cards joined to
 * deck_cards and left-joined to s_card_types: the deck card's columns as the
 * editor reads them (deckCardColumns), and the dealt copy's own beside them.
 * The owner only picks the story decks' tables; nothing is narrowed by it.
 */
function dealtCardColumns(idStory: number) {
  return {
    ...deckCardColumns({ idStory }),
    idCard: cards.idCard,
    isTapped: cards.isTapped,
    counter: cards.counter,
    isSelected: cards.isSelected,
    slot: cards.slot,
  };
}

type DealtCardRow = DeckCardRow & {
  idCard: number;
  isTapped: boolean;
  counter: number | null;
  isSelected: boolean;
  slot: string | null;
};

function toHandCard({
  idCard,
  isTapped,
  counter,
  isSelected,
  slot,
  ...deckCard
}: DealtCardRow): HandCard {
  const data = toDeckCardData(deckCard);
  return {
    ...data,
    idCard,
    isTapped,
    counter,
    // A deck card made not selectable leaves its copies' flag as it was.
    isSelected: isSelected && data.isSelectable,
    slot,
  };
}

/** The hands of the given rows, with their cards and decks, in the rows' order. */
async function assemble(
  rows: HandRow[],
  canEdit: boolean,
  executor: Tx | typeof db,
): Promise<Hand[]> {
  if (!rows.length) return [];
  // The rows are one owner's hands (readHands) or a single hand (readHand),
  // so one story's, and every card in them is of that story's decks.
  const cardRows = await executor
    .select({ ...dealtCardColumns(rows[0].idStory), idHand: cards.idHand })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .leftJoin(sCardTypes, eq(sCardTypes.idCardType, deckCards.idCardType))
    .where(
      inArray(
        cards.idHand,
        rows.map((row) => row.idHand),
      ),
    )
    .orderBy(asc(cards.idCard));

  const deckIds = new Set<number>(cardRows.map((row) => row.idDeck));
  for (const row of rows) if (row.idDeck !== null) deckIds.add(row.idDeck);
  const deckRows = deckIds.size
    ? await executor
        .select()
        .from(decks)
        .where(inArray(decks.idDeck, [...deckIds]))
    : [];
  const handDecks = new Map(deckRows.map((deck) => [deck.idDeck, toHandDeck(deck)]));

  return rows.map((row): Hand => {
    const own = cardRows.filter((card) => card.idHand === row.idHand);
    const ids = new Set<number>(own.map((card) => card.idDeck));
    if (row.idDeck !== null) ids.add(row.idDeck);
    return {
      idHand: row.idHand,
      idStory: row.idStory,
      owner:
        row.idElement !== null
          ? { idElement: row.idElement }
          : { idSceneElement: row.idSceneElement! },
      name: row.name,
      layout: (LAYOUT_TITLES.has(row.layoutTitle) ? row.layoutTitle : "grid") as HandLayout,
      state: row.handState === "open" || row.handState === "closed" ? row.handState : null,
      idDeck: row.idDeck,
      slots: row.slots,
      cards: own.map(({ idHand: _idHand, ...card }) => toHandCard(card)),
      decks: [...ids].flatMap((id) => handDecks.get(id) ?? []),
      template:
        row.idHandTemplate !== null && row.templateName !== null && row.templateType !== null
          ? {
              idHandTemplate: row.idHandTemplate,
              name: row.templateName,
              layout: layoutOf(row.templateType),
            }
          : null,
      canEdit,
    };
  });
}

const handRows = (executor: Tx | typeof db) =>
  executor
    .select({
      ...getTableColumns(hands),
      layoutTitle: sHandTypes.typeTitle,
      templateName: handTemplates.name,
      templateType: handTemplates.idHandType,
    })
    .from(hands)
    .innerJoin(sHandTypes, eq(sHandTypes.idHandType, hands.idHandType))
    .leftJoin(handTemplates, eq(handTemplates.idHandTemplate, hands.idHandTemplate));

/** The hands of an element or a scene copy, by sort order and then oldest first. */
export async function readHands(owner: HandOwner, canEdit: boolean): Promise<Hand[]> {
  const rows = await handRows(db)
    .where(
      "idElement" in owner
        ? eq(hands.idElement, owner.idElement)
        : eq(hands.idSceneElement, owner.idSceneElement),
    )
    .orderBy(asc(hands.sortOrder), asc(hands.idHand));
  return assemble(rows, canEdit, db);
}

/** One hand, or null when there is none of that id. An action passes its transaction to read under its locks. */
export async function readHand(
  idHand: number,
  canEdit: boolean,
  executor: Tx | typeof db = db,
): Promise<Hand | null> {
  const rows = await handRows(executor).where(eq(hands.idHand, idHand)).limit(1);
  return (await assemble(rows, canEdit, executor))[0] ?? null;
}

/**
 * Each card of one of the story's decks with its copies left: its copies (one
 * for a Standard deck's card, null for a Supply card without a limit) less
 * the copies dealt of it, wherever they lie, as tr_cards_within_copies counts
 * them. A deck card is one deck's, and a deck one story's, so every copy dealt
 * of it is that story's, and a second copy of the same design counts apart.
 * Nothing for a deck that is not the story's. The executor is a transaction
 * when a deal counts under the locks it holds.
 */
export async function deckCardsLeft(
  idStory: number,
  idDeck: number,
  executor: Tx | typeof db = db,
): Promise<(DrawableCard & { tags: string[] })[]> {
  const rows = await executor
    .select({
      idDeckCard: deckCards.idDeckCard,
      copies: deckCards.copies,
      tags: deckCards.tags,
      kind: decks.kind,
      out: count(cards.idCard),
    })
    .from(deckCards)
    .innerJoin(decks, eq(decks.idDeck, deckCards.idDeck))
    .leftJoin(cards, eq(cards.idDeckCard, deckCards.idDeckCard))
    .where(and(eq(deckCards.idDeck, idDeck), eq(decks.idStory, idStory)))
    .groupBy(deckCards.idDeckCard, decks.idDeck)
    .orderBy(asc(deckCards.idDeckCard));
  return rows.map((row) => {
    const limit = row.kind === "STANDARD" ? 1 : row.copies;
    return {
      idDeckCard: row.idDeckCard,
      left: limit === null ? null : Math.max(0, limit - Number(row.out)),
      tags: row.tags,
    };
  });
}

/** Where a story deck's cards are: still in the deck, in hands, or in the discard pile. */
export type DeckPiles = {
  inDeck: number | null;
  inHands: number;
  discard: number;
};

/**
 * The piles of one of the story's decks; all three empty for a deck that is
 * not the story's. inDeck is null when any card of the deck has no limit.
 */
export async function deckPiles(idStory: number, idDeck: number): Promise<DeckPiles> {
  const left = await deckCardsLeft(idStory, idDeck);
  // count() of a column counts its non-null values: the cards in a hand.
  const [dealt] = await db
    .select({ all: count(), inHands: count(cards.idHand) })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(and(eq(deckCards.idDeck, idDeck), eq(cards.idStory, idStory)));
  const inHands = Number(dealt?.inHands ?? 0);
  return {
    inDeck: left.some((card) => card.left === null)
      ? null
      : left.reduce((sum, card) => sum + (card.left ?? 0), 0),
    inHands,
    discard: Number(dealt?.all ?? 0) - inHands,
  };
}

/** The discard pile of one of the story's decks: its dealt cards that sit in no hand, oldest first. */
export async function deckDiscard(idStory: number, idDeck: number): Promise<HandCard[]> {
  const rows = await db
    .select(dealtCardColumns(idStory))
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .leftJoin(sCardTypes, eq(sCardTypes.idCardType, deckCards.idCardType))
    .where(and(eq(deckCards.idDeck, idDeck), eq(cards.idStory, idStory), isNull(cards.idHand)))
    .orderBy(asc(cards.idCard));
  return rows.map(toHandCard);
}
