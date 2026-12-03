import { and, asc, count, eq, getTableName, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { attachmentUrl } from "@/db/attachment-url";
import type { CardKind, DeckKind, DeckOrder, DeckOwner } from "@/lib/deck-schemas";
import {
  groupRollStats,
  needLabel,
  readCardRolls,
  readStatBlockNeeds,
  type CardRoll,
  type NeedStats,
  type ShownNeed,
  type StatBlockNeed,
} from "@/lib/card-rolls";
import type { SortableCard } from "@/lib/decks";
import { systemLabel } from "@/lib/stories";
import { statBlockSystems, storyTemplate } from "@/db/stat-block-systems";
import {
  cardDesigns,
  deckCards,
  deckDesigns,
  decks,
  sCardTypes,
  stories,
  systems,
} from "@/db/schema";

// The decks of both owners, read and locked the one way. A deck design
// (deck_designs, its cards card_designs) belongs to the application and its
// administrators; a story's deck (decks, its cards deck_cards) is the
// story's own copy of a design, or one made from nothing. The two are made of
// the same fields, so the editor, its actions and these reads take an owner
// (lib/deck-schemas.ts, DeckOwner) and deckTables picks the tables; ids are
// always ids in the owner's own tables. Who may edit which is decided in
// db/story-access.ts (editableDeck, canEditDecksOf).

/** The executor inside db.transaction, for a read or a lock inside a caller's transaction. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The tables and columns of one owner's decks: the deck table and its id,
 * the card table, its id and its deck's id, the card type column naming the
 * deck, the attachment kind of the owner's cards, and the condition that
 * keeps a deck query to the owner's decks (every design, or one story's).
 * Inserts still say which table they write, since the column naming a
 * card's deck is called differently in each.
 */
export function deckTables(owner: DeckOwner) {
  if ("design" in owner) {
    return {
      deck: deckDesigns,
      deckId: deckDesigns.idDeckDesign,
      card: cardDesigns,
      cardId: cardDesigns.idCardDesign,
      cardDeckId: cardDesigns.idDeckDesign,
      cardTypeDeckId: sCardTypes.idDeckDesign,
      attachmentKind: "CARD_DESIGN" as const,
      ofOwner: undefined,
    };
  }
  return {
    deck: decks,
    deckId: decks.idDeck,
    card: deckCards,
    cardId: deckCards.idDeckCard,
    cardDeckId: deckCards.idDeck,
    cardTypeDeckId: sCardTypes.idDeck,
    attachmentKind: "DECK_CARD" as const,
    ofOwner: eq(decks.idStory, owner.idStory),
  };
}

/**
 * Where a story's copy of a design came from: the design (null once it is
 * deleted), its name and version now (null then too), and the version the
 * copy was made from, or last updated to.
 */
export type DeckSource = {
  idDeckDesign: number | null;
  name: string | null;
  copiedVersion: number;
  currentVersion: number | null;
};

/** A deck as the editors list it, of either owner. */
export type Deck = {
  /** The deck's id in its owner's table: deck_designs for a design, decks for a story's deck. */
  idDeck: number;
  owner: DeckOwner;
  name: string;
  description: string;
  kind: DeckKind;
  spentReturnsDirectly: boolean;
  order: DeckOrder;
  /** The stat blocks its cards' rolls may read, each labelled with its system. */
  statBlockNeeds: ShownNeed[];
  /** Counts its saves from 1; editedAt is when the last was made. */
  version: number;
  editedAt: Date;
  /** Null for a design, and for a story's deck made from nothing. */
  source: DeckSource | null;
  cardCount: number;
  /** How many of its cards carry each card type, by type title; cards with no type are left out. */
  cardTypeCounts: { title: string; count: number }[];
  canEdit: boolean;
};

/** A card of a deck, of either owner, as the editor and the hands show it. */
export type DeckCardData = SortableCard & {
  idDeck: number;
  description: string;
  idCardType: number | null;
  isSelectable: boolean;
  faceImageUrl: string | null;
  coverUrl: string | null;
  /** Whatever else the card carries, as one JSON object; {} when nothing. */
  properties: Record<string, unknown>;
  /** What the card rolls, as far as its stored rolls read. */
  rolls: CardRoll[];
};

/** A deck's card type, with how many of the deck's cards carry it, for the list to say what deleting it touches. */
export type CardType = {
  idCardType: number;
  typeTitle: string;
  details: string;
  tags: string[];
  cardCount: number;
};

/** A card row as readDeckCards selects it, before it is DeckCardData. */
export type DeckCardRow = Omit<DeckCardData, "description" | "createdAt" | "rolls"> & {
  description: string | null;
  createdAt: Date | null;
  rolls: unknown;
};

/**
 * A deck row's card order. The database's CHECKs (deck_group_by_valid and the
 * sort_column CHECK) keep the stored values to what DeckOrder names, so they
 * are only narrowed here.
 */
export function toDeckOrder(row: {
  groupBy: string[];
  sortColumn: string;
  sortDescending: boolean;
}): DeckOrder {
  return {
    groupBy: row.groupBy as DeckOrder["groupBy"],
    sortColumn: row.sortColumn as DeckOrder["sortColumn"],
    sortDescending: row.sortDescending,
  };
}

export function toDeckCardData(row: DeckCardRow): DeckCardData {
  return {
    ...row,
    description: row.description ?? "",
    kind: row.kind as CardKind,
    rolls: readCardRolls(row.rolls),
    createdAt: row.createdAt ?? new Date(0),
  };
}

type DeckCounts = Pick<Deck, "cardCount" | "cardTypeCounts">;

/**
 * How many cards each of the decks has, by deck id: in all, and per card
 * type (by type title, a type no card of the deck carries left out). One
 * query, counted by deck and type together.
 */
async function cardCounts(owner: DeckOwner, idDecks: number[]): Promise<Map<number, DeckCounts>> {
  if (!idDecks.length) return new Map();
  const t = deckTables(owner);
  const rows = await db
    .select({ idDeck: t.cardDeckId, typeTitle: sCardTypes.typeTitle, n: count() })
    .from(t.card)
    .leftJoin(sCardTypes, eq(sCardTypes.idCardType, t.card.idCardType))
    .where(inArray(t.cardDeckId, idDecks))
    .groupBy(t.cardDeckId, sCardTypes.typeTitle)
    .orderBy(asc(sCardTypes.typeTitle));
  const counts = new Map<number, DeckCounts>();
  for (const row of rows) {
    const deck = counts.get(row.idDeck) ?? { cardCount: 0, cardTypeCounts: [] };
    deck.cardCount += Number(row.n);
    if (row.typeTitle !== null) {
      deck.cardTypeCounts.push({ title: row.typeTitle, count: Number(row.n) });
    }
    counts.set(row.idDeck, deck);
  }
  return counts;
}

/**
 * The sources of a story's decks, by deck id, for those copied from a
 * design. The design is left-joined, so a copy whose design was deleted
 * (decks.id_deck_design set null) still says which version it was made from.
 */
async function copySources(idDecks: number[]): Promise<Map<number, DeckSource>> {
  if (!idDecks.length) return new Map();
  const rows = await db
    .select({
      idDeck: decks.idDeck,
      idDeckDesign: decks.idDeckDesign,
      copiedVersion: decks.deckDesignVersion,
      name: deckDesigns.name,
      currentVersion: deckDesigns.version,
    })
    .from(decks)
    .leftJoin(deckDesigns, eq(deckDesigns.idDeckDesign, decks.idDeckDesign))
    .where(inArray(decks.idDeck, idDecks));
  const sources = new Map<number, DeckSource>();
  for (const { idDeck, copiedVersion, ...source } of rows) {
    if (copiedVersion !== null) sources.set(idDeck, { ...source, copiedVersion });
  }
  return sources;
}

/** The labels of the systems the needs name, by system id, in one query; a deleted system has none. */
async function needSystemLabels(needs: { idSystem: number }[]): Promise<Map<number, string>> {
  const ids = [...new Set(needs.map((need) => need.idSystem))];
  if (!ids.length) return new Map();
  const rows = await db
    .select({
      idSystem: systems.idSystem,
      systemName: systems.systemName,
      systemVersion: systems.systemVersion,
      variant: systems.variant,
    })
    .from(systems)
    .where(inArray(systems.idSystem, ids));
  return new Map(rows.map((row) => [row.idSystem, systemLabel(row) ?? String(row.idSystem)]));
}

/** A need with its label, from the labels of its systems (needSystemLabels). */
function shownNeed(need: StatBlockNeed, systemLabels: Map<number, string>): ShownNeed {
  return {
    ...need,
    label: needLabel(systemLabels.get(need.idSystem) ?? null, need.group),
  };
}

/**
 * The owner's decks, by name, each with its card counts and, for a story's
 * copy, where it came from; `ids` narrows them to those decks. Read only by
 * an action that has already found the caller may edit them (a story's
 * decks are its storyteller's to read, the designs the administrators'; a
 * storyteller choosing a design to copy reads DesignChoices instead), so
 * every deck comes back editable.
 */
export async function readDecks(owner: DeckOwner, ids?: number[]): Promise<Deck[]> {
  if (ids && !ids.length) return [];
  const t = deckTables(owner);
  const rows = await db
    .select({
      idDeck: t.deckId,
      name: t.deck.name,
      description: t.deck.description,
      kind: t.deck.kind,
      spentReturnsDirectly: t.deck.spentReturnsDirectly,
      groupBy: t.deck.groupBy,
      sortColumn: t.deck.sortColumn,
      sortDescending: t.deck.sortDescending,
      statBlockNeeds: t.deck.statBlockNeeds,
      version: t.deck.version,
      editedAt: t.deck.editedAt,
    })
    .from(t.deck)
    .where(and(t.ofOwner, ids ? inArray(t.deckId, ids) : undefined))
    .orderBy(asc(t.deck.name), asc(t.deckId));
  const idDecks = rows.map((row) => row.idDeck);
  const needsOf = new Map(rows.map((row) => [row.idDeck, readStatBlockNeeds(row.statBlockNeeds)]));
  const [counts, sources, systemLabels] = await Promise.all([
    cardCounts(owner, idDecks),
    "design" in owner ? new Map<number, DeckSource>() : copySources(idDecks),
    needSystemLabels([...needsOf.values()].flat()),
  ]);
  return rows.map((row) => ({
    idDeck: row.idDeck,
    owner,
    name: row.name,
    description: row.description ?? "",
    kind: row.kind,
    spentReturnsDirectly: row.spentReturnsDirectly,
    order: toDeckOrder(row),
    statBlockNeeds: needsOf.get(row.idDeck)!.map((need) => shownNeed(need, systemLabels)),
    version: row.version,
    editedAt: row.editedAt,
    source: sources.get(row.idDeck) ?? null,
    cardCount: counts.get(row.idDeck)?.cardCount ?? 0,
    cardTypeCounts: counts.get(row.idDeck)?.cardTypeCounts ?? [],
    canEdit: true,
  }));
}

/**
 * The stat blocks a deck needs, labelled, each with the stats a roll may pick
 * from it: a design reads the need's system's own template, a story's deck
 * the story's template by the need's name. `stats` is null where that
 * template lacks the stat block, or there is none. For a caller that has
 * found the deck is one it may read; [] for a deck that does not exist.
 */
export async function readNeedStats(owner: DeckOwner, idDeck: number): Promise<NeedStats[]> {
  const t = deckTables(owner);
  const [row] = await db
    .select({ statBlockNeeds: t.deck.statBlockNeeds })
    .from(t.deck)
    .where(and(t.ofOwner, eq(t.deckId, idDeck)));
  if (!row) return [];
  const needs = readStatBlockNeeds(row.statBlockNeeds);
  const systemLabels = await needSystemLabels(needs);
  const definitionOf = await needDefinitions(owner);
  return needs.map((need) => {
    const definition = definitionOf(need);
    return {
      ...shownNeed(need, systemLabels),
      stats: definition ? groupRollStats(definition, need.group) : null,
    };
  });
}

/**
 * Where a deck's needs find their template definition: a design's, in the
 * need's system's own template; a story's deck's, in the story's template.
 * Undefined where there is none.
 */
async function needDefinitions(owner: DeckOwner) {
  if ("design" in owner) {
    const withStats = await statBlockSystems(null);
    return (need: { idSystem: number }) =>
      withStats.find((system) => system.idSystem === need.idSystem)?.definition;
  }
  const template = await storyTemplate(owner.idStory);
  return () => template?.definition;
}

/**
 * The columns a card of the owner's is read with, as a DeckCardRow: its own,
 * its card type's title, and its cover picture (the CARD_DESIGN or DECK_CARD
 * holder's cover, found as every other holder's is). For a select from the
 * owner's card table left-joined to s_card_types on the card's type; the
 * hands (db/hands.ts) read a dealt card's deck card with them, so a card in a
 * hand is the card the editor shows.
 */
export function deckCardColumns(owner: DeckOwner) {
  const t = deckTables(owner);
  return {
    id: t.cardId,
    idDeck: t.cardDeckId,
    title: t.card.title,
    description: t.card.description,
    kind: t.card.kind,
    tags: t.card.tags,
    sortOrder: t.card.sortOrder,
    idCardType: t.card.idCardType,
    cardTypeTitle: sCardTypes.typeTitle,
    copies: t.card.copies,
    counterMax: t.card.counterMax,
    isSelectable: t.card.isSelectable,
    faceImageUrl: t.card.faceImageUrl,
    coverUrl: attachmentUrl(t.attachmentKind, getTableName(t.card), t.cardId.name),
    properties: t.card.properties,
    rolls: t.card.rolls,
    createdAt: t.card.createdAt,
  };
}

/**
 * The cards of one deck (deckCardColumns), by id. Unsorted otherwise: the
 * deck's own order is applied by sortCards (lib/decks.ts). The executor is a
 * transaction when the caller reads them under its locks.
 */
export async function readDeckCards(
  owner: DeckOwner,
  idDeck: number,
  executor: Tx | typeof db = db,
): Promise<DeckCardData[]> {
  const t = deckTables(owner);
  const rows = await executor
    .select(deckCardColumns(owner))
    .from(t.card)
    .leftJoin(sCardTypes, eq(sCardTypes.idCardType, t.card.idCardType))
    .where(eq(t.cardDeckId, idDeck))
    .orderBy(asc(t.cardId));
  return rows.map(toDeckCardData);
}

/**
 * Each card of a deck's search text (title, text, tags and property values,
 * as the database builds it), by the card's id: what Pick searches in the
 * browser, since a player cannot use the editor's search.
 */
export async function readCardSearchTexts(
  owner: DeckOwner,
  idDeck: number,
): Promise<Map<number, string>> {
  const t = deckTables(owner);
  const rows = await db
    .select({ id: t.cardId, text: t.card.searchText })
    .from(t.card)
    .where(eq(t.cardDeckId, idDeck));
  return new Map(rows.map((row) => [row.id, row.text ?? ""]));
}

/** A deck's card types by title, each with the number of the deck's cards carrying it. */
export async function readCardTypes(owner: DeckOwner, idDeck: number): Promise<CardType[]> {
  const t = deckTables(owner);
  const rows = await db
    .select({
      idCardType: sCardTypes.idCardType,
      typeTitle: sCardTypes.typeTitle,
      details: sCardTypes.details,
      tags: sCardTypes.tags,
      cardCount: count(t.cardId),
    })
    .from(sCardTypes)
    .leftJoin(t.card, eq(t.card.idCardType, sCardTypes.idCardType))
    .where(eq(t.cardTypeDeckId, idDeck))
    .groupBy(sCardTypes.idCardType)
    .orderBy(asc(sCardTypes.typeTitle), asc(sCardTypes.idCardType));
  return rows.map((row) => ({
    ...row,
    details: row.details ?? "",
    cardCount: Number(row.cardCount),
  }));
}

/**
 * Locks a deck for an edit to it, its cards or its card types, and answers
 * its kind and card order as locked, or null when it is gone or not the
 * owner's. A story's deck takes its story FOR SHARE and then the deck FOR
 * UPDATE, the order a deal takes them in (story, deck FOR SHARE, deck card;
 * db/functions/tr_cards_in_play.sql), so an edit and a deal queue up instead
 * of deadlocking: the version triggers update the deck row
 * (db/functions/tr_deck_version.sql), and a deal holding it FOR SHARE would
 * otherwise meet an edit that had already locked a card. A design is locked
 * FOR UPDATE alone; instantiate_deck_design holds it FOR SHARE, so an edit and a
 * copy wait for each other. Under the deck lock no card of it can be dealt,
 * so the cards out counted after it stay counted.
 */
export async function lockDeckForEdit(
  tx: Tx,
  owner: DeckOwner,
  idDeck: number,
): Promise<{ kind: DeckKind; order: DeckOrder } | null> {
  const t = deckTables(owner);
  if ("idStory" in owner) {
    await tx
      .select({ id: stories.idStory })
      .from(stories)
      .where(eq(stories.idStory, owner.idStory))
      .for("share");
  }
  const [row] = await tx
    .select({
      kind: t.deck.kind,
      groupBy: t.deck.groupBy,
      sortColumn: t.deck.sortColumn,
      sortDescending: t.deck.sortDescending,
    })
    .from(t.deck)
    .where(and(eq(t.deckId, idDeck), t.ofOwner))
    .for("update");
  if (!row) return null;
  return { kind: row.kind, order: toDeckOrder(row) };
}

/**
 * Copies a design into a story, as the story's own deck, and answers the new
 * deck's id: instantiate_deck_design (db/functions), the one copy routine, which
 * locks the design FOR SHARE and raises "That deck design no longer exists."
 * for one that is gone. The caller holds the story first (FOR SHARE, or as
 * the row its transaction just made), the lock order of every edit of a
 * story's decks.
 */
export async function copyDesign(
  tx: Tx,
  idDeckDesign: number,
  idStory: number,
  userId: string,
): Promise<number> {
  const { rows } = await tx.execute<{ id_deck: number }>(
    sql`select instantiate_deck_design(${idDeckDesign}::integer, ${idStory}::integer, ${userId}::uuid) as id_deck`,
  );
  return rows[0].id_deck;
}
