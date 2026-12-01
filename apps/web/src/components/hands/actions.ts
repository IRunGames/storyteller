"use server";

import { and, asc, eq, inArray, isNull, max } from "drizzle-orm";
import { db, schema } from "@/db";
import { readDeckCards, type DeckCardData, type Tx } from "@/db/decks";
import {
  deckCardsLeft,
  deckDiscard,
  readHand,
  readHandDeck,
  readHands,
  type Hand,
  type HandCard,
} from "@/db/hands";
import { handOwnerAccess, ownedCard, ownedHand } from "@/db/story-access";
import { requireAccount, type DbUser } from "@/lib/authorize";
import { pgErrorCode } from "@/lib/db-errors";
import { formErrors, type FormErrors } from "@/lib/forms";
import { chooseDraw, type HandDeck } from "@/lib/hands";
import { sortCards } from "@/lib/decks";
import {
  HAND_LAYOUTS,
  drawSchema,
  pickSchema,
  type DrawInput,
  type PickInput,
  handFieldsSchema,
  handOwnerSchema,
  type HandFields,
  type HandOwner,
} from "@/lib/hand-schemas";
import { SCENE_COMPLETE } from "@/lib/messages";
import { idSchema } from "@/lib/schemas";

const { hands, cards, deckCards, decks, stories } = schema;

// A hand is a place on an element, or on an element's copy in a scene, that
// holds dealt cards. Who may touch one is decided in db/story-access.ts
// (handOwnerAccess, ownedHand); a copy in a complete scene is read but never
// changed. Every deck a hand deals from, or calls home, is one of its story's
// own decks (decks, their cards deck_cards), and every card it holds a copy of
// one of their deck cards; the database's triggers are the last word on both.

const NOT_YOURS_HAND = "That hand is not yours to change.";
const NOT_A_STACK = "Only a Stack opens and closes.";
/** A deck of another story, refused by tr_hands_same_story and tr_cards_in_play in these words too. */
const NOT_IN_PLAY = "That deck is not in play in this story.";

export type { Hand, HandCard } from "@/db/hands";

type HandRefusal = { error: string };

const sameOwner = (a: HandOwner, b: HandOwner) =>
  "idElement" in a
    ? "idElement" in b && a.idElement === b.idElement
    : "idSceneElement" in b && a.idSceneElement === b.idSceneElement;

const ownerWhere = (owner: HandOwner) =>
  "idElement" in owner
    ? eq(hands.idElement, owner.idElement)
    : eq(hands.idSceneElement, owner.idSceneElement);

/** Thrown inside a transaction to roll it back with a message for the caller. */
class DealRefused extends Error {}

const HAND_CHANGED = "That hand changed while you were saving; try again.";

// Writes to a hand lock in the order the triggers and the deck edits use
// (tr_hands_same_story takes the story and the deck FOR SHARE; an edit takes
// the story and then the deck FOR UPDATE, and deleting a deck then clears its
// hands' home deck): the hand's story FOR SHARE, then the decks involved FOR
// SHARE in id order (its home deck now, the one it is saved to, and the decks
// of its cards), then the hand row FOR UPDATE, and only then the write. The
// hand row is never touched first, so none of those can wait on it while it
// waits on them.
async function lockHandForWrite(
  tx: Tx,
  idStory: number,
  idHand: number,
  alsoDecks: (number | null)[] = [],
) {
  const [peek] = await tx
    .select({ idDeck: hands.idDeck })
    .from(hands)
    .where(eq(hands.idHand, idHand));
  const ofCards = await tx
    .selectDistinct({ idDeck: deckCards.idDeck })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(cards.idHand, idHand));
  const wanted = [
    ...new Set(
      [peek?.idDeck ?? null, ...alsoDecks, ...ofCards.map((d) => d.idDeck)]
        .filter((id): id is number => id !== null)
        .sort((a, b) => a - b),
    ),
  ];
  await tx
    .select({ id: stories.idStory })
    .from(stories)
    .where(eq(stories.idStory, idStory))
    .for("share");
  if (wanted.length)
    await tx
      .select({ id: decks.idDeck })
      .from(decks)
      .where(inArray(decks.idDeck, wanted))
      .orderBy(asc(decks.idDeck))
      .for("share");
  const [row] = await tx
    .select({
      idHand: hands.idHand,
      idDeck: hands.idDeck,
      handState: hands.handState,
      idHandType: hands.idHandType,
    })
    .from(hands)
    .where(eq(hands.idHand, idHand))
    .for("update");
  // Its home deck was changed by someone else between the look and the lock.
  if (row && row.idDeck !== null && !wanted.includes(row.idDeck))
    throw new DealRefused(HAND_CHANGED);
  return row;
}

/** The message of a trigger's refusal (SQLSTATE P0001), read from the Drizzle-wrapped error's cause. */
function triggerMessage(error: unknown): string | null {
  if (pgErrorCode(error) !== "P0001") return null;
  const cause = (error as { cause?: unknown } | null)?.cause;
  const message =
    (cause as { message?: unknown } | null)?.message ??
    (error as Error)?.message;
  return typeof message === "string" ? message : null;
}

/** The hands of an element or a scene copy of the caller's, even a complete scene's; null when not theirs. */
export async function sa_listHands(owner: HandOwner): Promise<Hand[] | null> {
  const user = await requireAccount();
  const parsed = handOwnerSchema.safeParse(owner);
  if (!parsed.success) return null;
  const access = await handOwnerAccess(user.id, parsed.data);
  return access ? readHands(parsed.data, access.canEdit) : null;
}

/** Makes a hand last among its owner's, or changes one in place; a Stack starts closed. */
export async function sa_saveHand(
  input: { owner: HandOwner; idHand?: number } & HandFields,
): Promise<{ ok: true; hand: Hand } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const owner = handOwnerSchema.safeParse(input.owner);
  if (!owner.success) return { ok: false, errors: { root: NOT_YOURS_HAND } };
  const idHand =
    input.idHand === undefined ? undefined : idSchema.safeParse(input.idHand);
  if (idHand && !idHand.success)
    return { ok: false, errors: { root: NOT_YOURS_HAND } };
  const fields = handFieldsSchema.safeParse(input);
  if (!fields.success) return { ok: false, errors: formErrors(fields.error) };

  const access = await handOwnerAccess(user.id, owner.data);
  if (!access) return { ok: false, errors: { root: NOT_YOURS_HAND } };
  if (idHand?.success) {
    const owned = await ownedHand(user.id, idHand.data);
    if (!owned || !sameOwner(owned.owner, owner.data))
      return { ok: false, errors: { root: NOT_YOURS_HAND } };
  }
  if (!access.canEdit) return { ok: false, errors: { root: SCENE_COMPLETE } };

  const { name, layout, idDeck } = fields.data;
  try {
    const id = await db.transaction(async (tx) => {
      if (idHand?.success) {
        const before = await lockHandForWrite(tx, access.idStory, idHand.data, [
          idDeck,
        ]);
        if (!before) return null;
        const wasStack = before.idHandType === HAND_LAYOUTS.stack;
        const handState =
          layout !== "stack"
            ? null
            : wasStack && before.handState
              ? before.handState
              : "closed";
        const [updated] = await tx
          .update(hands)
          .set({
            name,
            idHandType: HAND_LAYOUTS[layout],
            handState,
            idDeck,
            idUpdatedByUser: user.id,
          })
          .where(and(eq(hands.idHand, idHand.data), ownerWhere(owner.data)))
          .returning({ idHand: hands.idHand });
        return updated?.idHand ?? null;
      }
      // A new hand: the story and its deck first, as the triggers take them.
      await tx
        .select({ id: stories.idStory })
        .from(stories)
        .where(eq(stories.idStory, access.idStory))
        .for("share");
      if (idDeck !== null)
        await tx
          .select({ id: decks.idDeck })
          .from(decks)
          .where(eq(decks.idDeck, idDeck))
          .for("share");
      const [last] = await tx
        .select({ last: max(hands.sortOrder) })
        .from(hands)
        .where(ownerWhere(owner.data));
      const [created] = await tx
        .insert(hands)
        .values({
          idStory: access.idStory,
          name,
          idHandType: HAND_LAYOUTS[layout],
          handState: layout === "stack" ? "closed" : null,
          sortOrder:
            last?.last === null || last === undefined ? 0 : last.last + 1,
          idDeck,
          ...owner.data,
          idCreatedByUser: user.id,
          idUpdatedByUser: user.id,
        })
        .returning({ idHand: hands.idHand });
      return created.idHand;
    });
    if (id === null) return { ok: false, errors: { root: NOT_YOURS_HAND } };
    const hand = await readHand(id, true);
    return hand
      ? { ok: true, hand }
      : { ok: false, errors: { root: NOT_YOURS_HAND } };
  } catch (error) {
    if (error instanceof DealRefused)
      return { ok: false, errors: { root: error.message } };
    // tr_hands_same_story refuses a home deck that is not the story's own.
    const message = triggerMessage(error);
    if (message === NOT_IN_PLAY)
      return { ok: false, errors: { idDeck: message } };
    if (pgErrorCode(error) === "23503")
      return { ok: false, errors: { idDeck: "That deck does not exist." } };
    throw error;
  }
}

/** The caller's hand, or why not: not theirs, or in a complete scene. */
async function changeableHand(
  userId: string,
  idHand: number,
): Promise<
  { ok: true; idHand: number; idStory: number } | ({ ok: false } & HandRefusal)
> {
  const id = idSchema.safeParse(idHand);
  if (!id.success) return { ok: false, error: NOT_YOURS_HAND };
  const owned = await ownedHand(userId, id.data);
  if (!owned) return { ok: false, error: NOT_YOURS_HAND };
  if (!owned.canEdit) return { ok: false, error: SCENE_COMPLETE };
  return { ok: true, idHand: id.data, idStory: owned.idStory };
}

/** Deletes a hand; its cards go back to their decks. */
export async function sa_deleteHand(
  idHand: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  try {
    await db.transaction(async (tx) => {
      await lockHandForWrite(tx, found.idStory, found.idHand);
      await tx.delete(hands).where(eq(hands.idHand, found.idHand));
    });
  } catch (error) {
    if (error instanceof DealRefused)
      return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true };
}

/** Opens or closes a Stack. */
export async function sa_setHandState(
  idHand: number,
  state: "open" | "closed",
): Promise<{ ok: true; hand: Hand } | { ok: false; error: string }> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  if (state !== "open" && state !== "closed")
    return { ok: false, error: NOT_A_STACK };
  let updated: { idHand: number } | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      await lockHandForWrite(tx, found.idStory, found.idHand);
      const [row] = await tx
        .update(hands)
        .set({ handState: state, idUpdatedByUser: user.id })
        .where(
          and(
            eq(hands.idHand, found.idHand),
            eq(hands.idHandType, HAND_LAYOUTS.stack),
          ),
        )
        .returning({ idHand: hands.idHand });
      return row;
    });
  } catch (error) {
    if (error instanceof DealRefused)
      return { ok: false, error: error.message };
    throw error;
  }
  if (!updated) return { ok: false, error: NOT_A_STACK };
  const hand = await readHand(updated.idHand, true);
  return hand ? { ok: true, hand } : { ok: false, error: NOT_YOURS_HAND };
}

// Dealing. Each deal is one transaction that takes its locks in the order the
// triggers take them (tr_cards_in_play: the story, then the deck, FOR SHARE;
// tr_cards_within_copies: the deck card FOR UPDATE), which is also the order
// an edit of the deck takes the story and the deck in (lockDeckForEdit,
// db/decks.ts), so concurrent deals and edits queue instead of deadlocking.
// It counts what is left only once it holds the locks.

const NOT_IN_DISCARD = "That card is not in this deck's discard pile.";

/**
 * A deal's locks: the story FOR SHARE, then the deck FOR SHARE, then every
 * card of the deck FOR UPDATE in id order. A deck that is not one of the
 * story's own is refused here, under the story's lock, with the words
 * tr_cards_in_play would use. Answers the deck's cards with their Counter
 * max, which a dealt copy starts at.
 */
async function lockForDeal(tx: Tx, idStory: number, idDeck: number) {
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
  if (!deck) throw new DealRefused(NOT_IN_PLAY);
  return tx
    .select({ id: deckCards.idDeckCard, counterMax: deckCards.counterMax })
    .from(deckCards)
    .where(eq(deckCards.idDeck, idDeck))
    .orderBy(asc(deckCards.idDeckCard))
    .for("update");
}

/** Runs a deal; a refusal by us or by a trigger comes back as the error. */
async function deal<T>(
  work: () => Promise<T>,
): Promise<T | { ok: false; error: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DealRefused)
      return { ok: false, error: error.message };
    const message = triggerMessage(error);
    if (message) return { ok: false, error: message };
    throw error;
  }
}

/** Draws `count` cards blind from the hand's home deck, optionally only those with a tag. */
export async function sa_drawCards(
  idHand: number,
  input: DrawInput,
): Promise<
  | { ok: true; hand: Hand; drawn: number; short: number }
  | { ok: false; error: string }
> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  const parsed = drawSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: "Draw between 1 and 20 cards." };
  const owned = await ownedHand(user.id, found.idHand);
  const [row] = await db
    .select({ idDeck: hands.idDeck, idStory: hands.idStory })
    .from(hands)
    .where(eq(hands.idHand, found.idHand))
    .limit(1);
  if (!owned || !row) return { ok: false, error: NOT_YOURS_HAND };
  const idDeck = row.idDeck;
  if (idDeck === null)
    return { ok: false, error: "This hand has no deck to draw from." };
  const { count, tag } = parsed.data;

  const result = await deal(() =>
    db.transaction(async (tx) => {
      const locked = await lockForDeal(tx, row.idStory, idDeck);
      const counterMax = new Map(locked.map((s) => [s.id, s.counterMax]));
      const left = await deckCardsLeft(row.idStory, idDeck, tx);
      const pool =
        tag === null ? left : left.filter((s) => s.tags.includes(tag));
      const chosen = chooseDraw(pool, count, Math.random);
      if (chosen.length)
        await tx.insert(cards).values(
          chosen.map((idDeckCard) => ({
            idDeckCard,
            idStory: row.idStory,
            idHand: found.idHand,
            isTapped: false,
            counter: counterMax.get(idDeckCard) ?? null,
            idCreatedByUser: user.id,
            idUpdatedByUser: user.id,
          })),
        );
      return chosen.length;
    }),
  );
  if (typeof result !== "number") return result;
  const hand = await readHand(found.idHand, true);
  return hand
    ? { ok: true, hand, drawn: result, short: count - result }
    : { ok: false, error: NOT_YOURS_HAND };
}

/**
 * One of the hand's story's decks for Pick: its deck cards in the deck's order
 * with the copies left of each, and its discard pile; null when the hand is
 * not the caller's or the deck is not one of the story's own.
 */
export async function sa_getPickList(
  idHand: number,
  idDeck: number,
): Promise<{
  deck: HandDeck;
  deckCards: { deckCard: DeckCardData; left: number | null }[];
  discard: HandCard[];
} | null> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idHand);
  const deckId = idSchema.safeParse(idDeck);
  if (!id.success || !deckId.success) return null;
  const owned = await ownedHand(user.id, id.data);
  if (!owned) return null;
  const deck = await readHandDeck(owned.idStory, deckId.data);
  if (!deck) return null;
  const [rows, left, discard] = await Promise.all([
    readDeckCards({ idStory: owned.idStory }, deck.idDeck),
    deckCardsLeft(owned.idStory, deck.idDeck),
    deckDiscard(owned.idStory, deck.idDeck),
  ]);
  const leftBy = new Map(left.map((card) => [card.idDeckCard, card.left]));
  const listed = sortCards(rows, deck.order).map((deckCard) => ({
    deckCard,
    left: leftBy.get(deckCard.id) ?? 0,
  }));
  return { deck, deckCards: listed, discard };
}

/** Takes chosen copies of a deck's cards into a hand, and brings discarded cards back, untapped with the counter reset. */
export async function sa_pickCards(
  idHand: number,
  input: PickInput,
): Promise<{ ok: true; hand: Hand } | { ok: false; error: string }> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  const parsed = pickSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Choose at least one card.",
    };
  const owned = await ownedHand(user.id, found.idHand);
  if (!owned) return { ok: false, error: NOT_YOURS_HAND };
  // deckCards names the table in this module, so the pick's list is "taken".
  const { idDeck, deckCards: taken, fromDiscard } = parsed.data;
  const idStory = owned.idStory;
  const back = [...new Set(fromDiscard)];

  const result = await deal(() =>
    db.transaction(async (tx) => {
      // Refuses a deck that is not the story's own (NOT_IN_PLAY).
      const locked = await lockForDeal(tx, idStory, idDeck);
      const counterMax = new Map(locked.map((s) => [s.id, s.counterMax]));
      if (taken.some((card) => !counterMax.has(card.idDeckCard)))
        throw new DealRefused("That card is not in this deck.");
      if (back.length) {
        // The discarded cards are locked in id order, after the deck's cards.
        const pile = await tx
          .select({ idCard: cards.idCard, idDeckCard: cards.idDeckCard })
          .from(cards)
          .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
          .where(
            and(
              inArray(cards.idCard, back),
              eq(cards.idStory, idStory),
              isNull(cards.idHand),
              eq(deckCards.idDeck, idDeck),
            ),
          )
          .orderBy(asc(cards.idCard))
          .for("update", { of: cards });
        if (pile.length !== back.length) throw new DealRefused(NOT_IN_DISCARD);
        for (const card of pile)
          await tx
            .update(cards)
            .set({
              idHand: found.idHand,
              isTapped: false,
              isSelected: false,
              counter: counterMax.get(card.idDeckCard) ?? null,
              idUpdatedByUser: user.id,
            })
            .where(eq(cards.idCard, card.idCard));
      }
      const fresh = taken.flatMap((card) =>
        Array.from({ length: card.quantity }, () => ({
          idDeckCard: card.idDeckCard,
          idStory,
          idHand: found.idHand,
          isTapped: false,
          counter: counterMax.get(card.idDeckCard) ?? null,
          idCreatedByUser: user.id,
          idUpdatedByUser: user.id,
        })),
      );
      if (fresh.length) await tx.insert(cards).values(fresh);
      return true as const;
    }),
  );
  if (result !== true) return result;
  const hand = await readHand(found.idHand, true);
  return hand ? { ok: true, hand } : { ok: false, error: NOT_YOURS_HAND };
}

// Card actions. Each runs in one transaction that locks the card's story (FOR
// SHARE), then its deck (FOR SHARE), then the card (FOR UPDATE), and only then
// reads the card's facts; an edit of the deck locks the story and then the
// deck FOR UPDATE before it reaches the cards (deleting a deck card takes its
// dealt cards with it), so touching the card first could deadlock.

const NOT_YOURS_CARD = "That card is not yours to change.";
const NOT_IN_A_HAND = "That card is not in a hand.";

type CardResult = { ok: true; hand: Hand } | { ok: false; error: string };

type CardFacts = {
  idCard: number;
  idHand: number;
  isTapped: boolean;
  kind: string;
  counterMax: number | null;
  counter: number | null;
  deckKind: string;
  spentReturnsDirectly: boolean;
};

/** Runs `work` on a card of the caller's that sits in a hand they may change, under the locks; answers the hand as it now is. */
async function cardAction(
  user: DbUser,
  idCard: number,
  work: (tx: Tx, card: CardFacts, userId: string) => Promise<void>,
): Promise<CardResult> {
  const id = idSchema.safeParse(idCard);
  if (!id.success) return { ok: false, error: NOT_YOURS_CARD };
  const owned = await ownedCard(user.id, id.data);
  if (!owned) return { ok: false, error: NOT_YOURS_CARD };
  if (!owned.canEdit) return { ok: false, error: SCENE_COMPLETE };
  if (owned.idHand === null) return { ok: false, error: NOT_IN_A_HAND };
  const idHand = owned.idHand;

  const [home] = await db
    .select({ idDeck: deckCards.idDeck })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(cards.idCard, id.data))
    .limit(1);
  if (!home) return { ok: false, error: NOT_YOURS_CARD };

  const result = await deal(() =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: stories.idStory })
        .from(stories)
        .where(eq(stories.idStory, owned.idStory))
        .for("share");
      await tx
        .select({ id: decks.idDeck })
        .from(decks)
        .where(eq(decks.idDeck, home.idDeck))
        .for("share");
      const [locked] = await tx
        .select({
          idHand: cards.idHand,
          isTapped: cards.isTapped,
          counter: cards.counter,
        })
        .from(cards)
        .where(eq(cards.idCard, id.data))
        .for("update");
      if (!locked || locked.idHand !== idHand)
        throw new DealRefused(NOT_YOURS_CARD);
      // Read under the deck's lock, and only of the deck locked, the
      // story's own: no edit can change the deck card while it is held.
      const [facts] = await tx
        .select({
          kind: deckCards.kind,
          counterMax: deckCards.counterMax,
          deckKind: decks.kind,
          spentReturnsDirectly: decks.spentReturnsDirectly,
        })
        .from(cards)
        .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
        .innerJoin(decks, eq(decks.idDeck, deckCards.idDeck))
        .where(
          and(
            eq(cards.idCard, id.data),
            eq(decks.idDeck, home.idDeck),
            eq(decks.idStory, owned.idStory),
          ),
        );
      if (!facts) throw new DealRefused(NOT_YOURS_CARD);
      await work(
        tx,
        {
          idCard: id.data,
          idHand,
          isTapped: locked.isTapped,
          counter: locked.counter,
          ...facts,
        },
        user.id,
      );
      return true as const;
    }),
  );
  if (result !== true) return result;
  const hand = await readHand(idHand, true);
  return hand ? { ok: true, hand } : { ok: false, error: NOT_YOURS_HAND };
}

/** Where a spent or discarded card goes: back to the deck, or the story's discard pile. */
async function setAside(tx: Tx, card: CardFacts, userId: string) {
  if (card.deckKind === "SUPPLY" && card.spentReturnsDirectly)
    await tx.delete(cards).where(eq(cards.idCard, card.idCard));
  else
    await tx
      .update(cards)
      .set({
        idHand: null,
        isTapped: false,
        isSelected: false,
        idUpdatedByUser: userId,
      })
      .where(eq(cards.idCard, card.idCard));
}

/** Spends a Spendable card. */
export async function sa_spendCard(idCard: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card, userId) => {
    if (card.kind !== "SPENDABLE")
      throw new DealRefused("Only a Spendable card can be spent.");
    await setAside(tx, card, userId);
  });
}

/** Discards any card of a hand. */
export async function sa_discardCard(idCard: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, (tx, card, userId) =>
    setAside(tx, card, userId),
  );
}

/** Returns a card to its deck. */
export async function sa_returnCard(idCard: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card) => {
    await tx.delete(cards).where(eq(cards.idCard, card.idCard));
  });
}

/** Taps or untaps a Tappable card. */
export async function sa_setCardTapped(
  idCard: number,
  tapped: boolean,
): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card, userId) => {
    if (card.kind !== "TAPPABLE")
      throw new DealRefused("Only a Tappable card can be tapped.");
    await tx
      .update(cards)
      .set({ isTapped: tapped === true, idUpdatedByUser: userId })
      .where(eq(cards.idCard, card.idCard));
  });
}

/** Sets a card's counter, a whole number from 0 up to its Counter max. */
export async function sa_setCardCounter(
  idCard: number,
  value: number,
): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card, userId) => {
    if (card.counterMax === null)
      throw new DealRefused("This card has no counter.");
    // Any step down is allowed, even above a Counter max that was lowered
    // after the card was dealt; only a rise stops at the max.
    const lowers = card.counter !== null && value < card.counter;
    if (
      !Number.isInteger(value) ||
      value < 0 ||
      (value > card.counterMax && !lowers)
    )
      throw new DealRefused(`The counter goes from 0 to ${card.counterMax}.`);
    await tx
      .update(cards)
      .set({ counter: value, idUpdatedByUser: userId })
      .where(eq(cards.idCard, card.idCard));
  });
}

/** Untaps every card of a hand. */
export async function sa_untapHand(idHand: number): Promise<CardResult> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  const owned = await ownedHand(user.id, found.idHand);
  if (!owned) return { ok: false, error: NOT_YOURS_HAND };
  const result = await deal(() =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: stories.idStory })
        .from(stories)
        .where(eq(stories.idStory, owned.idStory))
        .for("share");
      const decksOf = await tx
        .selectDistinct({ idDeck: deckCards.idDeck })
        .from(cards)
        .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
        .where(eq(cards.idHand, found.idHand))
        .orderBy(asc(deckCards.idDeck));
      if (decksOf.length)
        await tx
          .select({ id: decks.idDeck })
          .from(decks)
          .where(
            inArray(
              decks.idDeck,
              decksOf.map((d) => d.idDeck),
            ),
          )
          .orderBy(asc(decks.idDeck))
          .for("share");
      await tx
        .select({ id: cards.idCard })
        .from(cards)
        .where(eq(cards.idHand, found.idHand))
        .orderBy(asc(cards.idCard))
        .for("update");
      await tx
        .update(cards)
        .set({ isTapped: false, idUpdatedByUser: user.id })
        .where(and(eq(cards.idHand, found.idHand), eq(cards.isTapped, true)));
      return true as const;
    }),
  );
  if (result !== true) return result;
  const hand = await readHand(found.idHand, true);
  return hand ? { ok: true, hand } : { ok: false, error: NOT_YOURS_HAND };
}
