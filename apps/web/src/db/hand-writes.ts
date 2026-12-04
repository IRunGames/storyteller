import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db";
import type { Tx } from "@/db/decks";
import { HAND_LAYOUTS, layoutOf, type HandLayout } from "@/lib/hand-schemas";

const { hands, cards, deckCards, decks, stories, sHandTypes, handTemplates } = schema;

// Writes to a hand that more than one action makes: the locks a write to a
// hand takes, the slots an Equipment hand starts with, and a change of a
// hand's settings with what it does to the hand's cards. A hand's own
// settings save (sa_saveHand), a hand template's save and Update (which
// rewrite the hands following the template, followTemplates) all write
// settings through applyHandSettings, so a template's hands change exactly as
// their own save would change them.

/** Thrown inside a transaction to roll it back with a message for the caller. */
export class DealRefused extends Error {}

export const HAND_CHANGED = "That hand changed while you were saving; try again.";

// Writes to a hand lock in the order the triggers and the deck edits use
// (tr_hands_same_story takes the story and the deck FOR SHARE; an edit takes
// the story and then the deck FOR UPDATE, and deleting a deck then clears its
// hands' home deck): the hand's story FOR SHARE, then the decks involved FOR
// SHARE in id order (its home deck now, the one it is saved to, and the decks
// of its cards), then the hand row FOR UPDATE, and only then the write. The
// hand row is never touched first, so none of those can wait on it while it
// waits on them. It answers the hand row with the decks it locked, which
// lockHandCards holds the hand's cards to.
export async function lockHandForWrite(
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
      slots: hands.slots,
      idHandTemplate: hands.idHandTemplate,
      name: hands.name,
      ownLayout: hands.ownLayout,
    })
    .from(hands)
    .where(eq(hands.idHand, idHand))
    .for("update");
  if (!row) return undefined;
  // Its home deck was changed by someone else between the look and the lock.
  if (row.idDeck !== null && !wanted.includes(row.idDeck)) throw new DealRefused(HAND_CHANGED);
  return { ...row, decks: wanted };
}

/**
 * The locks of a write to several cards of one hand, or to the hand and its
 * cards: lockHandForWrite's (the story, the hand's decks, the hand row), then
 * the hand's cards FOR UPDATE in id order. Once the hand row is held FOR
 * UPDATE no card can join the hand (inserting a card into it, or moving one
 * there, waits on the row's key-share lock), so the cards locked are the whole
 * hand. A card whose deck was not locked was dealt into the hand between the
 * look and the lock, and the write is refused for the caller to try again.
 * Undefined when the hand is gone. A card's isSelected is its own flag, as
 * stored.
 */
export async function lockHandCards(
  tx: Tx,
  idStory: number,
  idHand: number,
  alsoDecks: (number | null)[] = [],
) {
  const locked = await lockHandForWrite(tx, idStory, idHand, alsoDecks);
  if (!locked) return undefined;
  const { decks: lockedDecks, ...hand } = locked;
  const held = await tx
    .select({
      idCard: cards.idCard,
      idDeck: deckCards.idDeck,
      isSelected: cards.isSelected,
      slot: cards.slot,
      isSelectable: deckCards.isSelectable,
    })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(cards.idHand, idHand))
    .orderBy(asc(cards.idCard))
    .for("update", { of: cards });
  if (held.some((card) => !lockedDecks.includes(card.idDeck))) throw new DealRefused(HAND_CHANGED);
  return { hand, cards: held };
}

/** A hand held by lockHandCards: its row and its cards. */
export type LockedHand = NonNullable<Awaited<ReturnType<typeof lockHandCards>>>;

/** The slots an Equipment hand starts with: its hand type's own, none when the row says otherwise. */
export async function defaultSlots(tx: Tx): Promise<string[]> {
  const [type] = await tx
    .select({ props: sHandTypes.customProperties })
    .from(sHandTypes)
    .where(eq(sHandTypes.idHandType, HAND_LAYOUTS.character));
  const parsed = z.object({ slots: z.array(z.string()) }).safeParse(type?.props);
  return parsed.success ? parsed.data.slots : [];
}

/**
 * Writes a hand's settings under the locks lockHandCards took, with what the
 * change does to its cards: a card whose slot the hand no longer has, or any
 * card once the hand is not Equipment, is Not equipped; a new layout starts
 * with no card active; a Stack keeps its open state, and any other layout
 * has none (a hand that becomes a Stack starts closed). The home deck is
 * written only when `idDeck` is given, and whether a template's hand keeps
 * its own layout (hands.own_layout) only when `ownLayout` is.
 */
export async function applyHandSettings(
  tx: Tx,
  idUser: string,
  locked: LockedHand,
  settings: {
    name: string;
    layout: HandLayout;
    slots: string[];
    idDeck?: number | null;
    ownLayout?: boolean;
  },
): Promise<void> {
  const { name, layout, slots } = settings;
  const before = locked.hand;
  const layoutChanged = before.idHandType !== HAND_LAYOUTS[layout];
  for (const card of locked.cards) {
    const loseSlot = card.slot !== null && (layout !== "character" || !slots.includes(card.slot));
    const loseSelection = layoutChanged && card.isSelected;
    if (!loseSlot && !loseSelection) continue;
    await tx
      .update(cards)
      .set({
        ...(loseSlot ? { slot: null } : {}),
        ...(loseSelection ? { isSelected: false } : {}),
        idUpdatedByUser: idUser,
      })
      .where(eq(cards.idCard, card.idCard));
  }
  const wasStack = before.idHandType === HAND_LAYOUTS.stack;
  const handState =
    layout !== "stack" ? null : wasStack && before.handState ? before.handState : "closed";
  await tx
    .update(hands)
    .set({
      name,
      idHandType: HAND_LAYOUTS[layout],
      handState,
      ...(settings.idDeck !== undefined ? { idDeck: settings.idDeck } : {}),
      ...(settings.ownLayout !== undefined ? { ownLayout: settings.ownLayout } : {}),
      slots,
      idUpdatedByUser: idUser,
    })
    .where(eq(hands.idHand, before.idHand));
}

/**
 * Rewrites every hand of the story that follows one of the given hand
 * templates to the template as it now stands (its name, layout and slots;
 * the default slots for an Equipment hand with none), but for the layout of
 * a hand given one of its own (hands.own_layout), which it keeps, through
 * applyHandSettings. The caller holds the templates' deck for an edit
 * (lockDeckForEdit) and has written the templates; each hand is then locked
 * by lockHandCards in id_hand order, one order for every such write. A hand
 * that stopped following between the look and its lock is left alone.
 */
export async function followTemplates(
  tx: Tx,
  idUser: string,
  idStory: number,
  idHandTemplates: number[],
): Promise<void> {
  if (!idHandTemplates.length) return;
  const templates = await tx
    .select({
      idHandTemplate: handTemplates.idHandTemplate,
      name: handTemplates.name,
      idHandType: handTemplates.idHandType,
      slots: handTemplates.slots,
    })
    .from(handTemplates)
    .where(inArray(handTemplates.idHandTemplate, idHandTemplates));
  const byId = new Map(templates.map((template) => [template.idHandTemplate, template]));
  const following = await tx
    .select({ idHand: hands.idHand })
    .from(hands)
    .where(and(eq(hands.idStory, idStory), inArray(hands.idHandTemplate, idHandTemplates)))
    .orderBy(asc(hands.idHand));
  let equipment: string[] | null = null;
  for (const { idHand } of following) {
    const locked = await lockHandCards(tx, idStory, idHand);
    const template =
      locked?.hand.idHandTemplate == null ? undefined : byId.get(locked.hand.idHandTemplate);
    if (!locked || !template) continue;
    const layout = layoutOf(locked.hand.ownLayout ? locked.hand.idHandType : template.idHandType);
    let slots = template.slots;
    if (layout === "character" && slots.length === 0) slots = equipment ??= await defaultSlots(tx);
    await applyHandSettings(tx, idUser, locked, { name: template.name, layout, slots });
  }
}
