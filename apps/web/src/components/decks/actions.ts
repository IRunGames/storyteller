"use server";

import {
  and,
  asc,
  count,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { db, schema } from "@/db";
import {
  copyDesign,
  deckTables,
  lockDeckForEdit,
  readCardTypes,
  readDeckCards,
  readDecks,
  readNeedStats,
  type CardType,
  type Deck,
  type DeckCardData,
  type Tx,
} from "@/db/decks";
import { deckPiles, type DeckPiles } from "@/db/hands";
import { canEditDecksOf, editableDeck, ownedStory } from "@/db/story-access";
import { statBlockSystems, storyTemplate } from "@/db/stat-block-systems";
import { requireAccount, type DbUser } from "@/lib/authorize";
import { pgErrorCode } from "@/lib/db-errors";
import { likeContains } from "@/lib/filter-text";
import {
  cardFieldsSchema,
  type CardFields,
  type DeckFields,
  deckFieldsSchema,
  deckOwnerSchema,
  type DeckOwner,
} from "@/lib/deck-schemas";
import { sortCards } from "@/lib/decks";
import { rollProblems, type NeedStats } from "@/lib/card-rolls";
import type { StatBlockSystem } from "@/lib/stat-blocks";
import { STORY_NOT_YOURS } from "@/lib/messages";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { formErrors, type FormErrors } from "@/lib/forms";
import { idSchema, searchSchema } from "@/lib/schemas";

const {
  cardStocks,
  cards,
  deckCards,
  deckStocks,
  decks,
  hands,
  sceneElements,
  stories,
  storyScenes,
  systemDeckStocks,
} = schema;

// The decks of both owners: the deck designs, which the administrators keep,
// and each story's own decks, which its storyteller keeps. Every action takes
// the owner (lib/deck-schemas.ts, DeckOwner), and the ids it is given are ids
// in that owner's tables (db/decks.ts, deckTables). Who may change a deck is
// decided in db/story-access.ts (editableDeck, canEditDecksOf); an edit locks
// the deck first (lockDeckForEdit), and the database's triggers are the last
// word on what a card may hold, their refusals put on the field they are
// about. Card types have their own module (card-type-actions.ts), and so do
// the systems' sets of designs (system-set-actions.ts).

export type { CardType, Deck, DeckCardData, DeckSource } from "@/db/decks";
export type { DeckPiles } from "@/db/hands";

/**
 * A design as Add a deck offers it to a storyteller: what it is called, its
 * version and how many cards it has, and the systems whose sets list it, so
 * the dialog can put the story's system's set first.
 */
export type DesignChoice = {
  idDeckStock: number;
  name: string;
  version: number;
  cardCount: number;
  systemIds: number[];
};

/** A system whose stat blocks a deck may need, with those stat blocks' names. */
export type StatBlockChoice = {
  idSystem: number;
  systemLabel: string;
  groups: { name: string; label: string }[];
};

const NOT_YOURS_DECK = "That deck is not yours to change.";
const NOT_YOURS_CARD = "That card is not yours to change.";
const DESIGN_GONE = "That deck design no longer exists.";
/** What Add a deck names a deck made from nothing; the storyteller renames it in the editor. */
const BLANK_DECK_NAME = "New deck";

/**
 * A trigger's refusal as its text: Drizzle wraps the pg error, and the text of
 * the wrapper names the query's columns, so only the cause's message is read.
 */
function triggerMessage(error: unknown): string | null {
  if (pgErrorCode(error) !== "P0001") return null;
  const cause = (error as { cause?: unknown } | null)?.cause;
  const message =
    (cause as { message?: unknown } | null)?.message ??
    (error as Error)?.message;
  return typeof message === "string" ? message : null;
}

/** An owner and an id in its tables (a deck's or a card's), checked; null when either is malformed. */
function parseOwned(
  owner: unknown,
  id: unknown,
): { owner: DeckOwner; id: number } | null {
  const o = deckOwnerSchema.safeParse(owner);
  const i = idSchema.safeParse(id);
  return o.success && i.success ? { owner: o.data, id: i.data } : null;
}

/**
 * How many cards of a deck are dealt: always none for a design, which is
 * never dealt from, and for a story's deck every card of its deck cards, all
 * of them in its story.
 */
async function cardsOutOfDeck(
  executor: Tx | typeof db,
  owner: DeckOwner,
  idDeck: number,
): Promise<number> {
  if ("design" in owner) return 0;
  const [row] = await executor
    .select({ n: count() })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(deckCards.idDeck, idDeck));
  return Number(row?.n ?? 0);
}

/** The deck a card of the owner's is in, when the caller may edit it; else null. */
async function editableDeckOfCard(user: DbUser, owner: DeckOwner, id: number) {
  const t = deckTables(owner);
  const [card] = await db
    .select({ idDeck: t.cardDeckId })
    .from(t.card)
    .where(eq(t.cardId, id))
    .limit(1);
  return card ? editableDeck(user, owner, card.idDeck) : null;
}

/** The decks of one owner, for the administrator or storyteller who may edit them; else none. */
export async function sa_listDecks(owner: DeckOwner): Promise<Deck[]> {
  const user = await requireAccount();
  const parsed = deckOwnerSchema.safeParse(owner);
  if (!parsed.success || !(await canEditDecksOf(user, parsed.data))) return [];
  return readDecks(parsed.data);
}

/**
 * The stat blocks a deck of the owner may need: for the designs (their
 * administrators), every system with stats; for a story (its storyteller),
 * the story's template alone, as an entry for its system, none when it has
 * no template. Null for anyone else.
 */
export async function sa_listStatBlockChoices(
  owner: DeckOwner,
): Promise<StatBlockChoice[] | null> {
  const user = await requireAccount();
  const parsed = deckOwnerSchema.safeParse(owner);
  if (!parsed.success || !(await canEditDecksOf(user, parsed.data))) return null;
  const toChoice = (system: StatBlockSystem): StatBlockChoice => ({
    idSystem: system.idSystem,
    systemLabel: system.label,
    groups: system.definition.groups.map((group) => ({
      name: group.name,
      label: group.label || group.name,
    })),
  });
  if ("design" in parsed.data) {
    return (await statBlockSystems(null)).map(toChoice);
  }
  const template = await storyTemplate(parsed.data.idStory);
  if (!template) return [];
  const system = (await statBlockSystems(parsed.data.idStory)).find(
    (candidate) => candidate.idSystem === template.idSystem,
  );
  return system ? [toChoice(system)] : [];
}

/**
 * The stat blocks a deck needs, each with the stats a card's roll may pick
 * from it (null where its template lacks the stat block), for the card
 * dialog; null for anyone who may not edit the deck.
 */
export async function sa_listRollStats(
  owner: DeckOwner,
  idDeck: number,
): Promise<NeedStats[] | null> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, idDeck);
  if (!deckOf || !(await editableDeck(user, deckOf.owner, deckOf.id))) return null;
  return readNeedStats(deckOf.owner, deckOf.id);
}

/**
 * A deck with its cards in the deck's order and its own card types, for
 * whoever may edit it; null for anyone else.
 */
export async function sa_getDeck(
  owner: DeckOwner,
  idDeck: number,
): Promise<{ deck: Deck; cards: DeckCardData[]; cardTypes: CardType[] } | null> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, idDeck);
  if (!deckOf || !(await editableDeck(user, deckOf.owner, deckOf.id))) return null;
  const [deck] = await readDecks(deckOf.owner, [deckOf.id]);
  if (!deck) return null;
  const [deckCardRows, cardTypes] = await Promise.all([
    readDeckCards(deckOf.owner, deckOf.id),
    readCardTypes(deckOf.owner, deckOf.id),
  ]);
  return { deck, cards: sortCards(deckCardRows, deck.order), cardTypes };
}

/**
 * The ids of the deck's cards whose title, text or tags hold `needle`, case
 * ignored: search_text, the column every card filter goes by. The deck
 * editor keeps the whole deck and only hides what this leaves out, so its
 * moves and tag list still see every card. Null for anyone who may not edit
 * the deck, or for a needle past searchSchema's length.
 */
export async function sa_searchCards(
  owner: DeckOwner,
  idDeck: number,
  needle: string,
): Promise<number[] | null> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, idDeck);
  const query = searchSchema.safeParse(needle);
  if (!deckOf || !query.success) return null;
  if (!(await editableDeck(user, deckOf.owner, deckOf.id))) return null;
  const t = deckTables(deckOf.owner);
  const rows = await db
    .select({ id: t.cardId })
    .from(t.card)
    .where(
      and(
        eq(t.cardDeckId, deckOf.id),
        query.data === ""
          ? undefined
          : ilike(t.card.searchText, likeContains(query.data)),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Makes a deck of an owner, or, with idDeck, changes one the caller may
 * edit. A story's deck keeps its kind while any of its cards is dealt, since
 * a Standard deck's cards and a Supply's are dealt by different rules; a
 * design is never dealt from. A deck turned Standard clears its cards' own
 * copies in the same save, so the save counts once for its version.
 */
export async function sa_saveDeck(
  input: { owner: DeckOwner; idDeck?: number } & DeckFields,
): Promise<{ ok: true; deck: Deck } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const owner = deckOwnerSchema.safeParse(input.owner);
  if (!owner.success)
    return { ok: false, errors: { root: "That deck has no owner." } };
  const idDeck =
    input.idDeck === undefined ? undefined : idSchema.safeParse(input.idDeck);
  if (idDeck && !idDeck.success)
    return { ok: false, errors: { root: "That deck does not exist." } };
  const fields = deckFieldsSchema.safeParse(input);
  if (!fields.success) return { ok: false, errors: formErrors(fields.error) };
  const values = fields.data;
  const t = deckTables(owner.data);

  if (idDeck?.success) {
    if (!(await editableDeck(user, owner.data, idDeck.data))) {
      return { ok: false, errors: { root: NOT_YOURS_DECK } };
    }
    const refused = await db.transaction(async (tx) => {
      const current = await lockDeckForEdit(tx, owner.data, idDeck.data);
      if (!current) return "gone";
      if (
        current.kind !== values.kind &&
        (await cardsOutOfDeck(tx, owner.data, idDeck.data)) > 0
      )
        return "kind";
      await tx
        .update(t.deck)
        .set({ ...values, idUpdatedByUser: user.id })
        .where(eq(t.deckId, idDeck.data));
      // A Standard deck's cards keep no copies of their own, so a deck
      // turned into one clears what its Supply cards had counted.
      if (values.kind === "STANDARD") {
        await tx
          .update(t.card)
          .set({ copies: null })
          .where(and(eq(t.cardDeckId, idDeck.data), isNotNull(t.card.copies)));
      }
      return null;
    });
    if (refused === "kind") {
      return {
        ok: false,
        errors: {
          kind: "Return every card of this deck before changing its kind.",
        },
      };
    }
    const [deck] =
      refused === "gone" ? [] : await readDecks(owner.data, [idDeck.data]);
    return deck
      ? { ok: true, deck }
      : { ok: false, errors: { root: "That deck no longer exists." } };
  }

  if (!(await canEditDecksOf(user, owner.data)))
    return { ok: false, errors: { root: NOT_YOURS_DECK } };
  const stamp = { idCreatedByUser: user.id, idUpdatedByUser: user.id };
  try {
    const [created] =
      "design" in owner.data
        ? await db
            .insert(deckStocks)
            .values({ ...values, ...stamp })
            .returning({ idDeck: deckStocks.idDeckStock })
        : await db
            .insert(decks)
            .values({ ...values, idStory: owner.data.idStory, ...stamp })
            .returning({ idDeck: decks.idDeck });
    const [deck] = await readDecks(owner.data, [created.idDeck]);
    return deck
      ? { ok: true, deck }
      : { ok: false, errors: { root: "That deck no longer exists." } };
  } catch (error) {
    // The story was deleted between the check and the insert.
    if (pgErrorCode(error) === "23503")
      return { ok: false, errors: { root: "That story no longer exists." } };
    throw error;
  }
}

/**
 * Deletes a deck the caller may edit. A story's deck takes its cards with
 * it, dealt or not; a design's copies stay, each then saying it was copied
 * from a deleted design, and the deletion is no edit of theirs (their
 * version stays; db/functions/tr_deck_version.sql).
 */
export async function sa_deleteDeck(
  owner: DeckOwner,
  idDeck: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, idDeck);
  if (!deckOf || !(await editableDeck(user, deckOf.owner, deckOf.id)))
    return { ok: false, error: NOT_YOURS_DECK };
  const t = deckTables(deckOf.owner);
  await db.transaction(async (tx) => {
    if (!(await lockDeckForEdit(tx, deckOf.owner, deckOf.id))) return;
    await tx.delete(t.deck).where(eq(t.deckId, deckOf.id));
  });
  return { ok: true };
}

/** How many of a deck's cards are dealt, for the delete warning; 0 for a design, and where not editable. */
export async function sa_cardsOut(owner: DeckOwner, idDeck: number): Promise<number> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, idDeck);
  if (!deckOf || !(await editableDeck(user, deckOf.owner, deckOf.id))) return 0;
  return cardsOutOfDeck(db, deckOf.owner, deckOf.id);
}

/** How many copies of one card are dealt, for the delete warning; 0 for a design's card, and where not editable. */
export async function sa_cardsOutOfCard(owner: DeckOwner, id: number): Promise<number> {
  const user = await requireAccount();
  const cardOf = parseOwned(owner, id);
  if (!cardOf || "design" in cardOf.owner) return 0;
  if (!(await editableDeckOfCard(user, cardOf.owner, cardOf.id))) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(cards)
    .where(eq(cards.idDeckCard, cardOf.id));
  return Number(row?.n ?? 0);
}

/**
 * Adds a card to a deck, or, with id, changes one of its own. A refusal of
 * the database's rules for a card goes on the field it is about: copies
 * below what is dealt, or a card type of another deck.
 */
export async function sa_saveCard(
  owner: DeckOwner,
  input: { idDeck: number; id?: number } & CardFields,
): Promise<{ ok: true; card: DeckCardData } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const deckOf = parseOwned(owner, input?.idDeck);
  if (!deckOf) return { ok: false, errors: { root: "That deck does not exist." } };
  const id = input.id === undefined ? undefined : idSchema.safeParse(input.id);
  if (id && !id.success) {
    return { ok: false, errors: { root: "That card does not exist." } };
  }
  const fields = cardFieldsSchema.safeParse(input);
  if (!fields.success) return { ok: false, errors: formErrors(fields.error) };
  if (!(await editableDeck(user, deckOf.owner, deckOf.id)))
    return { ok: false, errors: { root: NOT_YOURS_DECK } };
  const problems = fields.data.rolls.length
    ? rollProblems(fields.data.rolls, await readNeedStats(deckOf.owner, deckOf.id))
    : {};
  if (Object.keys(problems).length) return { ok: false, errors: problems };
  const t = deckTables(deckOf.owner);

  try {
    const saved = await db.transaction(async (tx) => {
      const deck = await lockDeckForEdit(tx, deckOf.owner, deckOf.id);
      if (!deck) return null;
      // The trigger forces NULL on a Standard deck anyway; saying so here
      // keeps the row we return what the table holds.
      const values = {
        ...fields.data,
        copies: deck.kind === "STANDARD" ? null : fields.data.copies,
      };
      if (id?.success) {
        const [updated] = await tx
          .update(t.card)
          .set({ ...values, idUpdatedByUser: user.id })
          .where(and(eq(t.cardId, id.data), eq(t.cardDeckId, deckOf.id)))
          .returning({ id: t.cardId });
        return updated?.id ?? null;
      }
      const stamp = { idCreatedByUser: user.id, idUpdatedByUser: user.id };
      const [created] =
        "design" in deckOf.owner
          ? await tx
              .insert(cardStocks)
              .values({ ...values, idDeckStock: deckOf.id, ...stamp })
              .returning({ id: cardStocks.idCardStock })
          : await tx
              .insert(deckCards)
              .values({ ...values, idDeck: deckOf.id, ...stamp })
              .returning({ id: deckCards.idDeckCard });
      return created.id;
    });
    const card =
      saved === null
        ? undefined
        : (await readDeckCards(deckOf.owner, deckOf.id)).find(
            (one) => one.id === saved,
          );
    return card
      ? { ok: true, card }
      : { ok: false, errors: { root: "That card no longer exists." } };
  } catch (error) {
    const message = triggerMessage(error);
    if (message?.includes("cannot go below"))
      return { ok: false, errors: { copies: message } };
    if (message?.includes("card type"))
      return { ok: false, errors: { idCardType: message } };
    if (pgErrorCode(error) === "23503") {
      return {
        ok: false,
        errors: { idCardType: "That card type does not exist." },
      };
    }
    throw error;
  }
}

/** Deletes a card of a deck the caller may edit; its copies dealt in the story go with it. */
export async function sa_deleteCard(
  owner: DeckOwner,
  id: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAccount();
  const cardOf = parseOwned(owner, id);
  if (!cardOf) return { ok: false, error: NOT_YOURS_CARD };
  const deck = await editableDeckOfCard(user, cardOf.owner, cardOf.id);
  if (!deck) return { ok: false, error: NOT_YOURS_CARD };
  const t = deckTables(cardOf.owner);
  await db.transaction(async (tx) => {
    if (!(await lockDeckForEdit(tx, cardOf.owner, deck.idDeck))) return;
    await tx
      .delete(t.card)
      .where(and(eq(t.cardId, cardOf.id), eq(t.cardDeckId, deck.idDeck)));
  });
  return { ok: true };
}

/**
 * Moves a card one place up (-1) or down (1) as the editor shows the deck, by
 * swapping its sort_order with its neighbour's on screen: the neighbour is
 * found in sortCards' order under the deck's own settings (tags, direction),
 * so "up" is the row above whatever the direction. A deck with any card not
 * numbered, or numbered alike, is numbered along that displayed order first
 * (1..n ascending, n..1 descending) so renumbering changes nothing on screen.
 * A swap across a tag group's edge changes nothing visible, and at either
 * end there is nothing to swap; neither is an error. The renumbering and the
 * swap are one save, so the deck's version moves once.
 */
export async function sa_moveCard(
  owner: DeckOwner,
  id: number,
  delta: -1 | 1,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAccount();
  const cardOf = parseOwned(owner, id);
  if (!cardOf || (delta !== -1 && delta !== 1))
    return { ok: false, error: NOT_YOURS_CARD };
  const deck = await editableDeckOfCard(user, cardOf.owner, cardOf.id);
  if (!deck) return { ok: false, error: NOT_YOURS_CARD };
  const t = deckTables(cardOf.owner);

  await db.transaction(async (tx) => {
    const locked = await lockDeckForEdit(tx, cardOf.owner, deck.idDeck);
    if (!locked) return;
    const ordered = sortCards(
      await readDeckCards(cardOf.owner, deck.idDeck, tx),
      locked.order,
    );
    const numbers = new Map(ordered.map((card) => [card.id, card.sortOrder ?? 0]));
    // Numbers that are missing or repeated leave a swap nothing to trade.
    const unnumbered =
      new Set(ordered.map((card) => card.sortOrder)).size !== ordered.length ||
      ordered.some((card) => card.sortOrder === null);
    if (unnumbered) {
      for (const [at, card] of ordered.entries()) {
        const number = locked.order.sortDescending ? ordered.length - at : at + 1;
        numbers.set(card.id, number);
        await tx
          .update(t.card)
          .set({ sortOrder: number, idUpdatedByUser: user.id })
          .where(eq(t.cardId, card.id));
      }
    }
    const at = ordered.findIndex((card) => card.id === cardOf.id);
    const neighbour = ordered[at + delta];
    if (at < 0 || !neighbour) return;
    const mine = numbers.get(cardOf.id) as number;
    const theirs = numbers.get(neighbour.id) as number;
    await tx
      .update(t.card)
      .set({ sortOrder: theirs })
      .where(eq(t.cardId, cardOf.id));
    await tx
      .update(t.card)
      .set({ sortOrder: mine })
      .where(eq(t.cardId, neighbour.id));
  });
  return { ok: true };
}

/**
 * Every design, by name, for Add a deck: anyone signed in may copy one into
 * a story of theirs, so anyone signed in may list them.
 */
export async function sa_listDesigns(): Promise<DesignChoice[]> {
  await requireAccount();
  const [designs, counted, sets] = await Promise.all([
    db
      .select({
        idDeckStock: deckStocks.idDeckStock,
        name: deckStocks.name,
        version: deckStocks.version,
      })
      .from(deckStocks)
      .orderBy(asc(deckStocks.name), asc(deckStocks.idDeckStock)),
    db
      .select({ idDeckStock: cardStocks.idDeckStock, n: count() })
      .from(cardStocks)
      .groupBy(cardStocks.idDeckStock),
    db
      .select({
        idDeckStock: systemDeckStocks.idDeckStock,
        idSystem: systemDeckStocks.idSystem,
      })
      .from(systemDeckStocks)
      .orderBy(asc(systemDeckStocks.idSystem)),
  ]);
  const cardCounts = new Map(counted.map((row) => [row.idDeckStock, Number(row.n)]));
  return designs.map((design) => ({
    ...design,
    cardCount: cardCounts.get(design.idDeckStock) ?? 0,
    systemIds: sets
      .filter((row) => row.idDeckStock === design.idDeckStock)
      .map((row) => row.idSystem),
  }));
}

/**
 * Add a deck: a new deck of the caller's story, either a copy of a design
 * (made by instantiate_deck_stock, which remembers the design and its version)
 * or, with no design, a blank deck named BLANK_DECK_NAME, Standard, in the
 * default card order. A story may hold several copies of one design.
 */
export async function sa_addDeck(
  idStory: number,
  idDeckStock: number | null,
): Promise<{ ok: true; idDeck: number } | { ok: false; error: string }> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  if (!story.success) return { ok: false, error: STORY_NOT_YOURS };
  const design = idDeckStock === null ? null : idSchema.safeParse(idDeckStock);
  if (design && !design.success) return { ok: false, error: DESIGN_GONE };
  if (!(await ownedStory(user.id, story.data)))
    return { ok: false, error: STORY_NOT_YOURS };

  try {
    const idDeck = await db.transaction(async (tx) => {
      // The story first, FOR SHARE, as every edit of its decks takes it; the
      // copy then locks only the design.
      const [held] = await tx
        .select({ id: stories.idStory })
        .from(stories)
        .where(eq(stories.idStory, story.data))
        .for("share");
      if (!held) return null;
      if (design) return copyDesign(tx, design.data, story.data, user.id);
      const [made] = await tx
        .insert(decks)
        .values({
          idStory: story.data,
          name: BLANK_DECK_NAME,
          idCreatedByUser: user.id,
          idUpdatedByUser: user.id,
        })
        .returning({ idDeck: decks.idDeck });
      return made.idDeck;
    });
    return idDeck === null
      ? { ok: false, error: STORY_NOT_YOURS }
      : { ok: true, idDeck };
  } catch (error) {
    // instantiate_deck_stock refuses a design deleted since it was offered.
    if (triggerMessage(error) === DESIGN_GONE)
      return { ok: false, error: DESIGN_GONE };
    throw error;
  }
}

const NOT_YOUR_STORY = "That story is not yours.";
const NOT_IN_PLAY = "That deck is not in play in this story.";

/**
 * Whether the caller tells story `idStory`, and deck `idDeck` is one of its
 * own: a story's piles are of its decks only, and a deck asked for as another
 * story's is not in play there.
 */
async function pilesAccess(
  user: DbUser,
  idStory: number,
  idDeck: number,
): Promise<"ok" | "story" | "deck"> {
  const story = idSchema.safeParse(idStory);
  const deck = idSchema.safeParse(idDeck);
  if (!story.success || !(await ownedStory(user.id, story.data)))
    return "story";
  if (
    !deck.success ||
    !(await editableDeck(user, { idStory: story.data }, deck.data))
  )
    return "deck";
  return "ok";
}

/** What of one of the story's decks is in the deck, in hands and in its discard pile; null unless it is the caller's story and the deck is one of its own. */
export async function sa_getDeckPiles(
  idStory: number,
  idDeck: number,
): Promise<DeckPiles | null> {
  const user = await requireAccount();
  if ((await pilesAccess(user, idStory, idDeck)) !== "ok") return null;
  return deckPiles(idStory, idDeck);
}

type PilesResult =
  { ok: true; piles: DeckPiles } | { ok: false; error: string };

/**
 * Deletes the dealt copies of one of the story's decks, the discard pile's
 * only or all of them, which returns them to the deck. Every dealt card of a
 * deck is its story's, and a second copy of the same design is a deck of its
 * own, so its piles are left alone. The story row and then the deck row are
 * locked FOR SHARE first, which orders this with deals and card actions, and
 * the deck is found the story's again under the lock.
 */
async function returnCards(
  user: DbUser,
  idStory: number,
  idDeck: number,
  discardOnly: boolean,
): Promise<PilesResult> {
  const access = await pilesAccess(user, idStory, idDeck);
  if (access === "story") return { ok: false, error: NOT_YOUR_STORY };
  if (access === "deck") return { ok: false, error: NOT_IN_PLAY };
  const held = await db.transaction(async (tx) => {
    await tx
      .select({ id: stories.idStory })
      .from(stories)
      .where(eq(stories.idStory, idStory))
      .for("share");
    const [deck] = await tx
      .select({ id: decks.idDeck })
      .from(decks)
      .where(and(eq(decks.idDeck, idDeck), eq(decks.idStory, idStory)))
      .for("share");
    // Deleted since pilesAccess found it.
    if (!deck) return false;
    await tx.delete(cards).where(
      and(
        eq(cards.idStory, idStory),
        discardOnly
          ? isNull(cards.idHand)
          : // A reset leaves the hands of scene copies in completed scenes,
            // which show how the scene ended.
            notInArray(
              sql`coalesce(${cards.idHand}, 0)`,
              tx
                .select({ id: hands.idHand })
                .from(hands)
                .innerJoin(
                  sceneElements,
                  eq(sceneElements.idSceneElement, hands.idSceneElement),
                )
                .innerJoin(
                  storyScenes,
                  eq(storyScenes.idStoryScene, sceneElements.idStoryScene),
                )
                .where(
                  and(
                    eq(hands.idStory, idStory),
                    eq(storyScenes.status, SCENE_LOCKED_STATUS),
                  ),
                ),
            ),
        inArray(
          cards.idDeckCard,
          tx
            .select({ id: deckCards.idDeckCard })
            .from(deckCards)
            .where(eq(deckCards.idDeck, idDeck)),
        ),
      ),
    );
    return true;
  });
  if (!held) return { ok: false, error: NOT_IN_PLAY };
  return { ok: true, piles: await deckPiles(idStory, idDeck) };
}

/** Puts the discard pile of one of the story's decks back into the deck. */
export async function sa_shuffleDiscardIn(
  idStory: number,
  idDeck: number,
): Promise<PilesResult> {
  const user = await requireAccount();
  return returnCards(user, idStory, idDeck, true);
}

/** Puts every dealt card of one of the story's decks back, from every hand and the discard pile, except hands of scene copies in completed scenes. */
export async function sa_resetDeck(
  idStory: number,
  idDeck: number,
): Promise<PilesResult> {
  const user = await requireAccount();
  return returnCards(user, idStory, idDeck, false);
}
