"use server";

import { and, asc, eq, inArray, isNull, max, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { readCardSearchTexts, readDeckCards, type DeckCardData, type Tx } from "@/db/decks";
import {
  deckCardsLeft,
  deckDiscard,
  readHand,
  readHandDeck,
  readHands,
  type Hand,
  type HandCard,
} from "@/db/hands";
import {
  applyHandSettings,
  DealRefused,
  defaultSlots,
  lockHandCards,
  lockHandForWrite,
  type LockedHand,
} from "@/db/hand-writes";
import { storyTemplates, type StoryDeckTemplates } from "@/db/hand-templates";
import { handOwnerAccess, ownedCard, ownedHand } from "@/db/story-access";
import { requireAccount, type DbUser } from "@/lib/authorize";
import { isUniqueViolation, pgErrorCode } from "@/lib/db-errors";
import { formErrors, type FormErrors } from "@/lib/forms";
import { chooseDraw, groupHandCards, trackOrder, trackStep, type HandDeck } from "@/lib/hands";
import { sortCards } from "@/lib/decks";
import {
  ACTIVE_LAYOUTS,
  HAND_LAYOUTS,
  SINGLE_ACTIVE_LAYOUTS,
  drawSchema,
  pickSchema,
  type DrawInput,
  type PickInput,
  handFieldsSchema,
  handOwnerSchema,
  type HandFields,
  type HandOwner,
  slotNameSchema,
} from "@/lib/hand-schemas";
import { CARD_NOT_IN_A_HAND, SCENE_COMPLETE } from "@/lib/messages";
import { idSchema } from "@/lib/schemas";

const { hands, cards, deckCards, decks, stories, handTemplates } = schema;

// A hand is a place on an element, or on an element's copy in a scene, that
// holds dealt cards. Who may touch one is decided in db/story-access.ts
// (handOwnerAccess, ownedHand); a copy in a complete scene is read but never
// changed. Every deck a hand deals from, or calls home, is one of its story's
// own decks (decks, their cards deck_cards), and every card it holds a copy of
// one of their deck cards; the database's triggers are the last word on both.

const NOT_YOURS_HAND = "That hand is not yours to change.";
const NOT_YOURS_CARD = "That card is not yours to change.";
const NOT_A_STACK = "Only a Stack opens and closes.";
const NO_ACTIVE = "This hand has no active cards.";
const NOT_A_TRACK = "Only a Track steps.";
const BAD_STEP = "A track steps one card at a time.";
const NO_SLOTS = "This hand has no slots.";
/** A slot that is not the hand's, refused by tr_cards_in_play in these words too. */
const NOT_A_SLOT = "That slot is not one of the hand's slots.";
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

/** The message of a trigger's refusal (SQLSTATE P0001), read from the Drizzle-wrapped error's cause. */
function triggerMessage(error: unknown): string | null {
  if (pgErrorCode(error) !== "P0001") return null;
  const cause = (error as { cause?: unknown } | null)?.cause;
  const message = (cause as { message?: unknown } | null)?.message ?? (error as Error)?.message;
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

/**
 * Makes a hand last among its owner's, or changes one in place; a Stack
 * starts closed. A hand made from a hand template takes only a layout here,
 * which it then keeps of its own when the template changes; its name, home
 * deck and slots stay the template's, whatever else is sent.
 */
export async function sa_saveHand(
  input: { owner: HandOwner; idHand?: number } & HandFields,
): Promise<{ ok: true; hand: Hand } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const owner = handOwnerSchema.safeParse(input.owner);
  if (!owner.success) return { ok: false, errors: { root: NOT_YOURS_HAND } };
  const idHand = input.idHand === undefined ? undefined : idSchema.safeParse(input.idHand);
  if (idHand && !idHand.success) return { ok: false, errors: { root: NOT_YOURS_HAND } };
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
      // An Equipment hand with no slots starts with its type's.
      const slots =
        layout === "character" && fields.data.slots.length === 0
          ? await defaultSlots(tx)
          : fields.data.slots;
      if (idHand?.success) {
        const locked = await lockHandCards(tx, access.idStory, idHand.data, [idDeck]);
        if (!locked) return null;
        // Still this owner's, in this story, now that the row is held.
        const [mine] = await tx
          .select({ idHand: hands.idHand })
          .from(hands)
          .where(
            and(
              eq(hands.idHand, idHand.data),
              ownerWhere(owner.data),
              eq(hands.idStory, access.idStory),
            ),
          );
        if (!mine) return null;
        if (locked.hand.idHandTemplate !== null) {
          // A template's hand: its name, deck and slots stay the template's,
          // and only its layout is its own to choose. Given the template's
          // layout, it follows the template's again.
          const [template] = await tx
            .select({ idHandType: handTemplates.idHandType })
            .from(handTemplates)
            .where(eq(handTemplates.idHandTemplate, locked.hand.idHandTemplate));
          const kept =
            layout === "character" && locked.hand.slots.length === 0
              ? await defaultSlots(tx)
              : locked.hand.slots;
          await applyHandSettings(tx, user.id, locked, {
            name: locked.hand.name,
            layout,
            slots: kept,
            ownLayout: template?.idHandType !== HAND_LAYOUTS[layout],
          });
          return locked.hand.idHand;
        }
        await applyHandSettings(tx, user.id, locked, {
          name,
          layout,
          slots,
          idDeck,
          ownLayout: false,
        });
        return locked.hand.idHand;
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
          slots,
          sortOrder: last?.last === null || last === undefined ? 0 : last.last + 1,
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
    return hand ? { ok: true, hand } : { ok: false, errors: { root: NOT_YOURS_HAND } };
  } catch (error) {
    if (error instanceof DealRefused) return { ok: false, errors: { root: error.message } };
    // tr_hands_same_story refuses a home deck that is not the story's own.
    const message = triggerMessage(error);
    if (message === NOT_IN_PLAY) return { ok: false, errors: { idDeck: message } };
    if (pgErrorCode(error) === "23503")
      return { ok: false, errors: { idDeck: "That deck does not exist." } };
    throw error;
  }
}

/** The caller's hand, or why not: not theirs, or in a complete scene. */
async function changeableHand(
  userId: string,
  idHand: number,
): Promise<{ ok: true; idHand: number; idStory: number } | ({ ok: false } & HandRefusal)> {
  const id = idSchema.safeParse(idHand);
  if (!id.success) return { ok: false, error: NOT_YOURS_HAND };
  const owned = await ownedHand(userId, id.data);
  if (!owned) return { ok: false, error: NOT_YOURS_HAND };
  if (!owned.canEdit) return { ok: false, error: SCENE_COMPLETE };
  return { ok: true, idHand: id.data, idStory: owned.idStory };
}

/**
 * The caller's card in a hand they may change, or why not: not theirs, in a
 * complete scene, or in no hand (the discard pile).
 */
async function changeableCard(
  userId: string,
  idCard: number,
): Promise<
  { ok: true; idCard: number; idHand: number; idStory: number } | ({ ok: false } & HandRefusal)
> {
  const id = idSchema.safeParse(idCard);
  if (!id.success) return { ok: false, error: NOT_YOURS_CARD };
  const owned = await ownedCard(userId, id.data);
  if (!owned) return { ok: false, error: NOT_YOURS_CARD };
  if (!owned.canEdit) return { ok: false, error: SCENE_COMPLETE };
  if (owned.idHand === null) return { ok: false, error: CARD_NOT_IN_A_HAND };
  return {
    ok: true,
    idCard: id.data,
    idHand: owned.idHand,
    idStory: owned.idStory,
  };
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
    if (error instanceof DealRefused) return { ok: false, error: error.message };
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
  if (state !== "open" && state !== "closed") return { ok: false, error: NOT_A_STACK };
  let updated: { idHand: number } | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      await lockHandForWrite(tx, found.idStory, found.idHand);
      const [row] = await tx
        .update(hands)
        .set({ handState: state, idUpdatedByUser: user.id })
        .where(and(eq(hands.idHand, found.idHand), eq(hands.idHandType, HAND_LAYOUTS.stack)))
        .returning({ idHand: hands.idHand });
      return row;
    });
  } catch (error) {
    if (error instanceof DealRefused) return { ok: false, error: error.message };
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
async function deal<T>(work: () => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DealRefused) return { ok: false, error: error.message };
    const message = triggerMessage(error);
    if (message) return { ok: false, error: message };
    throw error;
  }
}

/**
 * Draws `count` cards blind, optionally only those with a tag, from the deck
 * named, which must be one of the hand's story's, or from its home deck.
 */
export async function sa_drawCards(
  idHand: number,
  input: DrawInput,
): Promise<{ ok: true; hand: Hand; drawn: number; short: number } | { ok: false; error: string }> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  const parsed = drawSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Draw between 1 and 20 cards." };
  const owned = await ownedHand(user.id, found.idHand);
  const [row] = await db
    .select({ idDeck: hands.idDeck, idStory: hands.idStory })
    .from(hands)
    .where(eq(hands.idHand, found.idHand))
    .limit(1);
  if (!owned || !row) return { ok: false, error: NOT_YOURS_HAND };
  // A deck of another story is refused by lockForDeal, under the story's lock.
  const idDeck = parsed.data.idDeck ?? row.idDeck;
  if (idDeck === null) return { ok: false, error: "This hand has no deck to draw from." };
  const { count, tag } = parsed.data;

  const result = await deal(() =>
    db.transaction(async (tx) => {
      const locked = await lockForDeal(tx, row.idStory, idDeck);
      const counterMax = new Map(locked.map((s) => [s.id, s.counterMax]));
      const left = await deckCardsLeft(row.idStory, idDeck, tx);
      const pool = tag === null ? left : left.filter((s) => s.tags.includes(tag));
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

/** A deck of the element's story with the hand templates it offers the element. */
export type TemplateChoice = StoryDeckTemplates;

const NOT_OFFERED = "That hand template is not one of this story's decks'.";
const ALREADY_HAS = "This element already has a hand from that template.";

/**
 * The hand templates an element may be given a hand from: each deck of its
 * story with the templates it holds that the element has no hand of yet, the
 * decks left with none left out. Null for a scene element (template hands are
 * an element's) and for anyone who does not tell the story.
 */
export async function sa_listHandTemplateChoices(
  owner: HandOwner,
): Promise<TemplateChoice[] | null> {
  const user = await requireAccount();
  const parsed = handOwnerSchema.safeParse(owner);
  if (!parsed.success || !("idElement" in parsed.data)) return null;
  const { idElement } = parsed.data;
  const access = await handOwnerAccess(user.id, { idElement });
  if (!access?.canEdit) return null;
  const held = await db
    .select({ idHandTemplate: hands.idHandTemplate })
    .from(hands)
    .where(eq(hands.idElement, idElement));
  const has = new Set(held.map((hand) => hand.idHandTemplate));
  return (await storyTemplates(db, access.idStory)).flatMap((deck) => {
    const templates = deck.templates.filter((template) => !has.has(template.idHandTemplate));
    return templates.length ? [{ ...deck, templates }] : [];
  });
}

/**
 * Gives an element a hand made from one of its story's hand templates: the
 * hand takes the template's name, layout and slots (an Equipment template
 * with none, the hand type's own), its deck as its home deck, and follows it;
 * then its starting cards are drawn from that deck at random, as Draw does.
 * A Standard deck that runs short deals what it has (`short` says how many it
 * could not). The deal's locks are taken before the hand is made (the story,
 * the deck, its cards), the order every deal takes them in. An element holds
 * one hand per template, so a second is refused.
 */
export async function sa_addHandFromTemplate(
  owner: { idElement: number },
  idHandTemplate: number,
): Promise<{ ok: true; hand: Hand; drawn: number; short: number } | { ok: false; error: string }> {
  const user = await requireAccount();
  const parsed = z.object({ idElement: idSchema }).strict().safeParse(owner);
  const id = idSchema.safeParse(idHandTemplate);
  if (!parsed.success) return { ok: false, error: NOT_YOURS_HAND };
  if (!id.success) return { ok: false, error: NOT_OFFERED };
  const { idElement } = parsed.data;
  const access = await handOwnerAccess(user.id, { idElement });
  if (!access?.canEdit) return { ok: false, error: NOT_YOURS_HAND };
  // Which deck to lock: the template's, one of the element's story's.
  const [offered] = await db
    .select({ idDeck: handTemplates.idDeck })
    .from(handTemplates)
    .innerJoin(decks, eq(decks.idDeck, handTemplates.idDeck))
    .where(and(eq(handTemplates.idHandTemplate, id.data), eq(decks.idStory, access.idStory)))
    .limit(1);
  if (!offered || offered.idDeck === null) return { ok: false, error: NOT_OFFERED };
  const idDeck = offered.idDeck;
  const idStory = access.idStory;

  let result:
    { idHand: number; drawn: number; startingDraw: number } | { ok: false; error: string };
  try {
    result = await deal(() =>
      db.transaction(async (tx) => {
        const locked = await lockForDeal(tx, idStory, idDeck);
        // The template as it now stands, read under the deck's lock: a save
        // or an Update of it holds the deck FOR UPDATE until it commits, so
        // the hand is made from what that save left (and is then followed by
        // the next one), and a template deleted meanwhile is refused.
        const [template] = await tx
          .select({
            name: handTemplates.name,
            idHandType: handTemplates.idHandType,
            slots: handTemplates.slots,
            startingDraw: handTemplates.startingDraw,
          })
          .from(handTemplates)
          .where(and(eq(handTemplates.idHandTemplate, id.data), eq(handTemplates.idDeck, idDeck)));
        if (!template) throw new DealRefused(NOT_OFFERED);
        const slots =
          template.idHandType === HAND_LAYOUTS.character && template.slots.length === 0
            ? await defaultSlots(tx)
            : template.slots;
        const [last] = await tx
          .select({ last: max(hands.sortOrder) })
          .from(hands)
          .where(eq(hands.idElement, idElement));
        const [made] = await tx
          .insert(hands)
          .values({
            idStory,
            name: template.name,
            idHandType: template.idHandType,
            handState: template.idHandType === HAND_LAYOUTS.stack ? "closed" : null,
            slots,
            sortOrder: last?.last === null || last === undefined ? 0 : last.last + 1,
            idDeck,
            idHandTemplate: id.data,
            idElement,
            idCreatedByUser: user.id,
            idUpdatedByUser: user.id,
          })
          .returning({ idHand: hands.idHand });
        const counterMax = new Map(locked.map((s) => [s.id, s.counterMax]));
        const chosen =
          template.startingDraw > 0
            ? chooseDraw(
                await deckCardsLeft(idStory, idDeck, tx),
                template.startingDraw,
                Math.random,
              )
            : [];
        if (chosen.length)
          await tx.insert(cards).values(
            chosen.map((idDeckCard) => ({
              idDeckCard,
              idStory,
              idHand: made.idHand,
              isTapped: false,
              counter: counterMax.get(idDeckCard) ?? null,
              idCreatedByUser: user.id,
              idUpdatedByUser: user.id,
            })),
          );
        return { idHand: made.idHand, drawn: chosen.length, startingDraw: template.startingDraw };
      }),
    );
  } catch (error) {
    // hands_one_per_template: the element was given one already (a double press, two tabs).
    if (isUniqueViolation(error)) return { ok: false, error: ALREADY_HAS };
    throw error;
  }
  if ("ok" in result) return result;
  const hand = await readHand(result.idHand, true);
  return hand
    ? { ok: true, hand, drawn: result.drawn, short: result.startingDraw - result.drawn }
    : { ok: false, error: NOT_YOURS_HAND };
}

/**
 * One of the hand's story's decks for Pick: its deck cards in the deck's order
 * with the copies left of each and the text Pick searches (readCardSearchTexts),
 * and its discard pile; null when the hand is not the caller's or the deck is
 * not one of the story's own.
 */
export async function sa_getPickList(
  idHand: number,
  idDeck: number,
): Promise<{
  deck: HandDeck;
  deckCards: { deckCard: DeckCardData; left: number | null; searchText: string }[];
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
  const [rows, left, discard, texts] = await Promise.all([
    readDeckCards({ idStory: owned.idStory }, deck.idDeck),
    deckCardsLeft(owned.idStory, deck.idDeck),
    deckDiscard(owned.idStory, deck.idDeck),
    readCardSearchTexts({ idStory: owned.idStory }, deck.idDeck),
  ]);
  const leftBy = new Map(left.map((card) => [card.idDeckCard, card.left]));
  // A card without a limit is left as null, so `??` would read it as none.
  const listed = sortCards(rows, deck.order).map((deckCard) => ({
    deckCard,
    left: leftBy.has(deckCard.id) ? (leftBy.get(deckCard.id) ?? null) : 0,
    searchText: texts.get(deckCard.id) ?? deckCard.title,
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
// dealt cards with it), so touching the card first could deadlock. One that
// changes other cards of the hand too (making a card active turns the others
// off; a card put in a slot moves out the one there) locks the whole hand
// instead, through lockHandCards, as Untap all does.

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
  const found = await changeableCard(user.id, idCard);
  if (!found.ok) return found;
  const { idHand, idStory } = found;

  const [home] = await db
    .select({ idDeck: deckCards.idDeck })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(cards.idCard, found.idCard))
    .limit(1);
  if (!home) return { ok: false, error: NOT_YOURS_CARD };

  const result = await deal(() =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: stories.idStory })
        .from(stories)
        .where(eq(stories.idStory, idStory))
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
        .where(eq(cards.idCard, found.idCard))
        .for("update");
      if (!locked || locked.idHand !== idHand) throw new DealRefused(NOT_YOURS_CARD);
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
            eq(cards.idCard, found.idCard),
            eq(decks.idDeck, home.idDeck),
            eq(decks.idStory, idStory),
          ),
        );
      if (!facts) throw new DealRefused(NOT_YOURS_CARD);
      await work(
        tx,
        {
          idCard: found.idCard,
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

/**
 * As cardAction, for a write that touches other cards of the card's hand:
 * runs `work` with the whole hand locked (lockHandCards) and the card among
 * its cards; answers the hand as it now is.
 */
async function handCardAction(
  user: DbUser,
  idCard: number,
  work: (
    tx: Tx,
    locked: LockedHand & { card: LockedHand["cards"][number] },
    userId: string,
  ) => Promise<void>,
): Promise<CardResult> {
  const found = await changeableCard(user.id, idCard);
  if (!found.ok) return found;
  const { idHand, idStory } = found;

  const result = await deal(() =>
    db.transaction(async (tx) => {
      const locked = await lockHandCards(tx, idStory, idHand);
      const card = locked?.cards.find((inHand) => inHand.idCard === found.idCard);
      // The card left the hand, or the hand went, between the look and the lock.
      if (!locked || !card) throw new DealRefused(NOT_YOURS_CARD);
      await work(tx, { ...locked, card }, user.id);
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
    if (card.kind !== "SPENDABLE") throw new DealRefused("Only a Spendable card can be spent.");
    await setAside(tx, card, userId);
  });
}

/** Discards any card of a hand. */
export async function sa_discardCard(idCard: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, (tx, card, userId) => setAside(tx, card, userId));
}

/** Returns a card to its deck. */
export async function sa_returnCard(idCard: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card) => {
    await tx.delete(cards).where(eq(cards.idCard, card.idCard));
  });
}

/** Taps or untaps a Tappable card. */
export async function sa_setCardTapped(idCard: number, tapped: boolean): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card, userId) => {
    if (card.kind !== "TAPPABLE") throw new DealRefused("Only a Tappable card can be tapped.");
    await tx
      .update(cards)
      .set({ isTapped: tapped === true, idUpdatedByUser: userId })
      .where(eq(cards.idCard, card.idCard));
  });
}

/** Sets a card's counter, a whole number from 0 up to its Counter max. */
export async function sa_setCardCounter(idCard: number, value: number): Promise<CardResult> {
  const user = await requireAccount();
  return cardAction(user, idCard, async (tx, card, userId) => {
    if (card.counterMax === null) throw new DealRefused("This card has no counter.");
    // Any step down is allowed, even above a Counter max that was lowered
    // after the card was dealt; only a rise stops at the max.
    const lowers = card.counter !== null && value < card.counter;
    if (!Number.isInteger(value) || value < 0 || (value > card.counterMax && !lowers))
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
      await lockHandCards(tx, owned.idStory, found.idHand);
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

// Active cards and slots. A Select, a Track or a Current effects hand makes
// cards active (cards.is_selected); an Equipment hand puts cards in its slots
// (cards.slot). tr_cards_in_play has the last word on both: only a card whose
// deck card is selectable can be turned on, and only a slot of the hand's can
// be taken.

/** The hand types whose cards can be active, and those of them that keep one at most. */
const ACTIVE_TYPES: number[] = ACTIVE_LAYOUTS.map((layout) => HAND_LAYOUTS[layout]);
const SINGLE_ACTIVE_TYPES: number[] = SINGLE_ACTIVE_LAYOUTS.map((layout) => HAND_LAYOUTS[layout]);

/**
 * Makes a card the hand's one active card. The others are turned off by their
 * own flag, so a card whose deck card stopped being selectable after it was
 * made active (it no longer reads as active) is cleared too.
 */
async function activateAlone(tx: Tx, idHand: number, idCard: number, userId: string) {
  await tx
    .update(cards)
    .set({ isSelected: false, idUpdatedByUser: userId })
    .where(and(eq(cards.idHand, idHand), ne(cards.idCard, idCard), eq(cards.isSelected, true)));
  await tx
    .update(cards)
    .set({ isSelected: true, idUpdatedByUser: userId })
    .where(eq(cards.idCard, idCard));
}

/**
 * Makes a card active, or not. A Select or a Track keeps one active card, so
 * turning one on there turns the others off in the same write; Current
 * effects turns each on and off on its own. A card that cannot be selected
 * is refused by tr_cards_in_play, and the others are left as they were.
 */
export async function sa_setCardSelected(idCard: number, selected: boolean): Promise<CardResult> {
  const user = await requireAccount();
  return handCardAction(user, idCard, async (tx, { hand, card }, userId) => {
    if (!ACTIVE_TYPES.includes(hand.idHandType)) throw new DealRefused(NO_ACTIVE);
    // The trigger refuses only a card going from off to on; one still flagged
    // on is refused here, before it turns the others off.
    if (selected === true && !card.isSelectable)
      throw new DealRefused("This card cannot be selected.");
    if (selected === true && SINGLE_ACTIVE_TYPES.includes(hand.idHandType))
      await activateAlone(tx, hand.idHand, card.idCard, userId);
    else
      await tx
        .update(cards)
        .set({ isSelected: selected === true, idUpdatedByUser: userId })
        .where(eq(cards.idCard, card.idCard));
  });
}

/**
 * Makes the next (1) or the previous (-1) selectable card of a Track active;
 * with none active, the first or the last. At either end nothing changes.
 */
export async function sa_stepTrack(idHand: number, delta: -1 | 1): Promise<CardResult> {
  const user = await requireAccount();
  const found = await changeableHand(user.id, idHand);
  if (!found.ok) return found;
  if (delta !== -1 && delta !== 1) return { ok: false, error: BAD_STEP };
  const result = await deal(() =>
    db.transaction(async (tx) => {
      const locked = await lockHandCards(tx, found.idStory, found.idHand);
      if (!locked) throw new DealRefused(NOT_YOURS_HAND);
      if (locked.hand.idHandType !== HAND_LAYOUTS.track) throw new DealRefused(NOT_A_TRACK);
      // The step is worked out from the hand as the browser draws the track
      // (its groups, their order, the cards that read as active), read under
      // the locks, so Next lands where the reader sees it going.
      const hand = await readHand(found.idHand, true, tx);
      if (!hand) throw new DealRefused(NOT_YOURS_HAND);
      const next = trackStep(
        trackOrder(groupHandCards(hand.cards, hand.decks, hand.idDeck)),
        delta,
      );
      if (next !== null) await activateAlone(tx, found.idHand, next, user.id);
      return true as const;
    }),
  );
  if (result !== true) return result;
  const hand = await readHand(found.idHand, true);
  return hand ? { ok: true, hand } : { ok: false, error: NOT_YOURS_HAND };
}

/**
 * Puts a card of an Equipment hand in one of its slots, the card already
 * there moving to Not equipped, or (null) takes it out of its slot. A card in
 * another slot moves straight across.
 */
export async function sa_setCardSlot(idCard: number, slot: string | null): Promise<CardResult> {
  const user = await requireAccount();
  const parsed = slotNameSchema.nullable().safeParse(slot);
  if (!parsed.success) return { ok: false, error: NOT_A_SLOT };
  const to = parsed.data;
  // "cards" names the table in this module, so the hand's locked cards are "held".
  return handCardAction(user, idCard, async (tx, { hand, cards: held, card }, userId) => {
    if (hand.idHandType !== HAND_LAYOUTS.character) throw new DealRefused(NO_SLOTS);
    if (card.slot === to) return;
    // The one there leaves first, so the unique index on a hand's slots
    // never sees two cards in one.
    const holder = to === null ? undefined : held.find((other) => other.slot === to);
    if (holder)
      await tx
        .update(cards)
        .set({ slot: null, idUpdatedByUser: userId })
        .where(eq(cards.idCard, holder.idCard));
    // tr_cards_in_play refuses a slot that is not one of the hand's.
    await tx
      .update(cards)
      .set({ slot: to, idUpdatedByUser: userId })
      .where(eq(cards.idCard, card.idCard));
  });
}
