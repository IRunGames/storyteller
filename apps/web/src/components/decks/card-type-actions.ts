"use server";

import { and, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import {
  deckTables,
  lockDeckForEdit,
  readCardTypes,
  type CardType,
} from "@/db/decks";
import { editableDeck } from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import { isUniqueViolation } from "@/lib/db-errors";
import {
  cardTypeFieldsSchema,
  deckOwnerSchema,
  type CardTypeFields,
  type DeckOwner,
} from "@/lib/deck-schemas";
import { formErrors, type FormErrors } from "@/lib/forms";
import { idSchema } from "@/lib/schemas";

const { sCardTypes } = schema;

// A deck's card types, the categories its cards are filed under. Each deck
// has its own, a design's (s_card_types.id_deck_stock) or a story deck's
// (id_deck), so they are kept by whoever keeps the deck: the administrators
// for a design, the story's storyteller for a story's deck (editableDeck).
// A change to a deck's card types is an edit of the deck, so it takes the
// deck's lock first (lockDeckForEdit) and raises its version once.

export type { CardType } from "@/db/decks";

const NOT_YOURS_DECK = "That deck is not yours to change.";
const NOT_YOURS_TYPE = "That card type is not yours to change.";
const TYPE_GONE = "That card type no longer exists.";

/** The deck's card types by title, each with the number of its cards carrying it; none for anyone who may not edit the deck. */
export async function sa_listCardTypes(
  owner: DeckOwner,
  idDeck: number,
): Promise<CardType[]> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const id = idSchema.safeParse(idDeck);
  if (!o.success || !id.success) return [];
  if (!(await editableDeck(user, o.data, id.data))) return [];
  return readCardTypes(o.data, id.data);
}

/**
 * Adds a card type to a deck, or, with idCardType, changes one of its own.
 * A title is once per deck (the table's unique keys), so a second "Spell" in
 * the deck is refused on the title field; another deck may have one.
 */
export async function sa_saveCardType(
  owner: DeckOwner,
  input: { idDeck: number; idCardType?: number } & CardTypeFields,
): Promise<{ ok: true; cardType: CardType } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const idDeck = idSchema.safeParse(input?.idDeck);
  if (!o.success || !idDeck.success)
    return { ok: false, errors: { root: "That deck does not exist." } };
  const idCardType =
    input.idCardType === undefined ? undefined : idSchema.safeParse(input.idCardType);
  if (idCardType && !idCardType.success) {
    return { ok: false, errors: { root: "That card type does not exist." } };
  }
  const fields = cardTypeFieldsSchema.safeParse(input);
  if (!fields.success) return { ok: false, errors: formErrors(fields.error) };
  if (!(await editableDeck(user, o.data, idDeck.data)))
    return { ok: false, errors: { root: NOT_YOURS_DECK } };
  const { typeTitle, details, tags } = fields.data;
  const t = deckTables(o.data);

  try {
    const id = await db.transaction(async (tx) => {
      if (!(await lockDeckForEdit(tx, o.data, idDeck.data))) return null;
      if (idCardType?.success) {
        const [updated] = await tx
          .update(sCardTypes)
          .set({ typeTitle, details, tags, idUpdatedByUser: user.id })
          .where(
            and(
              eq(sCardTypes.idCardType, idCardType.data),
              eq(t.cardTypeDeckId, idDeck.data),
            ),
          )
          .returning({ id: sCardTypes.idCardType });
        return updated?.id ?? null;
      }
      const [created] = await tx
        .insert(sCardTypes)
        .values({
          ...("design" in o.data
            ? { idDeckStock: idDeck.data }
            : { idDeck: idDeck.data }),
          typeTitle,
          details,
          tags,
          idCreatedByUser: user.id,
          idUpdatedByUser: user.id,
        })
        .returning({ id: sCardTypes.idCardType });
      return created.id;
    });
    const cardType =
      id === null
        ? undefined
        : (await readCardTypes(o.data, idDeck.data)).find(
            (type) => type.idCardType === id,
          );
    return cardType
      ? { ok: true, cardType }
      : { ok: false, errors: { root: TYPE_GONE } };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        ok: false,
        errors: { typeTitle: `There is already a card type called ${typeTitle}.` },
      };
    }
    throw error;
  }
}

/**
 * Deletes a card type of a deck the caller may edit. The deck's cards
 * carrying it keep their place and lose only the type (the foreign key sets
 * it null); how many did is counted first so the toast can say.
 */
export async function sa_deleteCardType(
  owner: DeckOwner,
  idCardType: number,
): Promise<{ ok: true; cardsCleared: number } | { ok: false; error: string }> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const id = idSchema.safeParse(idCardType);
  if (!o.success || !id.success) return { ok: false, error: NOT_YOURS_TYPE };
  const t = deckTables(o.data);
  const [type] = await db
    .select({ idDeck: t.cardTypeDeckId })
    .from(sCardTypes)
    .where(eq(sCardTypes.idCardType, id.data))
    .limit(1);
  if (type?.idDeck == null || !(await editableDeck(user, o.data, type.idDeck)))
    return { ok: false, error: NOT_YOURS_TYPE };
  const idDeck = type.idDeck;

  const cardsCleared = await db.transaction(async (tx) => {
    if (!(await lockDeckForEdit(tx, o.data, idDeck))) return 0;
    const [carried] = await tx
      .select({ n: count() })
      .from(t.card)
      .where(eq(t.card.idCardType, id.data));
    await tx
      .delete(sCardTypes)
      .where(and(eq(sCardTypes.idCardType, id.data), eq(t.cardTypeDeckId, idDeck)));
    return Number(carried?.n ?? 0);
  });
  return { ok: true, cardsCleared };
}
