"use server";

import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { lockDeckForEdit } from "@/db/decks";
import { readHandTemplates } from "@/db/hand-templates";
import { DealRefused, defaultSlots, followTemplates } from "@/db/hand-writes";
import { editableDeck } from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import { isUniqueViolation } from "@/lib/db-errors";
import { deckOwnerSchema, type DeckOwner } from "@/lib/deck-schemas";
import { formErrors, type FormErrors } from "@/lib/forms";
import { HAND_LAYOUTS } from "@/lib/hand-schemas";
import {
  handTemplateFieldsSchema,
  type HandTemplate,
  type HandTemplateFields,
} from "@/lib/hand-template-schemas";
import { idSchema } from "@/lib/schemas";

const { handTemplates } = schema;

// A deck's hand templates, the hands it deals into. Each deck has its own, a
// design's (hand_templates.id_deck_design) or a story deck's (id_deck), so
// they are kept by whoever keeps the deck: the administrators for a design,
// the story's storyteller for a story's deck (editableDeck), its copies of
// the design's templates included. A change to a deck's templates is an edit
// of the deck, so it takes the deck's lock first (lockDeckForEdit) and raises
// its version once. A story deck's template save then rewrites the hands
// following it (followTemplates); a design's templates have no hands.

export type { HandTemplate } from "@/lib/hand-template-schemas";

const NOT_YOURS_DECK = "That deck is not yours to change.";
const NOT_YOURS_TEMPLATE = "That hand template is not yours to change.";
const TEMPLATE_GONE = "That hand template no longer exists.";
const NAME_TAKEN = "This deck already has a hand of that name.";

const ownerColumn = (owner: DeckOwner) =>
  "design" in owner ? handTemplates.idDeckDesign : handTemplates.idDeck;

/** The deck's hand templates by name; none for anyone who may not edit the deck. */
export async function sa_listHandTemplates(
  owner: DeckOwner,
  idDeck: number,
): Promise<HandTemplate[]> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const id = idSchema.safeParse(idDeck);
  if (!o.success || !id.success) return [];
  if (!(await editableDeck(user, o.data, id.data))) return [];
  return readHandTemplates(o.data, id.data);
}

/**
 * Adds a hand template to a deck, or, with idHandTemplate, changes one of
 * its own, and rewrites the hands following it. A name is once per deck, so
 * a second "Spells" in the deck is refused on the name field. An Equipment
 * template saved with no slots gets the Equipment hand type's own, as a hand
 * does.
 */
export async function sa_saveHandTemplate(
  owner: DeckOwner,
  input: { idDeck: number; idHandTemplate?: number } & HandTemplateFields,
): Promise<{ ok: true; template: HandTemplate } | { ok: false; errors: FormErrors }> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const idDeck = idSchema.safeParse(input?.idDeck);
  if (!o.success || !idDeck.success) return { ok: false, errors: { root: NOT_YOURS_DECK } };
  const idTemplate =
    input.idHandTemplate === undefined ? undefined : idSchema.safeParse(input.idHandTemplate);
  if (idTemplate && !idTemplate.success) return { ok: false, errors: { root: TEMPLATE_GONE } };
  const fields = handTemplateFieldsSchema.safeParse(input);
  if (!fields.success) return { ok: false, errors: formErrors(fields.error) };
  if (!(await editableDeck(user, o.data, idDeck.data)))
    return { ok: false, errors: { root: NOT_YOURS_DECK } };
  const { name, layout, startingDraw } = fields.data;
  const ofDeck = ownerColumn(o.data);

  try {
    const id = await db.transaction(async (tx) => {
      if (!(await lockDeckForEdit(tx, o.data, idDeck.data))) return null;
      const slots =
        layout === "character" && fields.data.slots.length === 0
          ? await defaultSlots(tx)
          : fields.data.slots;
      const values = { name, idHandType: HAND_LAYOUTS[layout], slots, startingDraw };
      if (idTemplate?.success) {
        const [updated] = await tx
          .update(handTemplates)
          .set({ ...values, idUpdatedByUser: user.id })
          .where(and(eq(handTemplates.idHandTemplate, idTemplate.data), eq(ofDeck, idDeck.data)))
          .returning({ id: handTemplates.idHandTemplate });
        if (!updated) return null;
        if ("idStory" in o.data) await followTemplates(tx, user.id, o.data.idStory, [updated.id]);
        return updated.id;
      }
      const [created] = await tx
        .insert(handTemplates)
        .values({
          ...("design" in o.data ? { idDeckDesign: idDeck.data } : { idDeck: idDeck.data }),
          ...values,
          idCreatedByUser: user.id,
          idUpdatedByUser: user.id,
        })
        .returning({ id: handTemplates.idHandTemplate });
      return created.id;
    });
    const template =
      id === null
        ? undefined
        : (await readHandTemplates(o.data, idDeck.data)).find((one) => one.idHandTemplate === id);
    return template ? { ok: true, template } : { ok: false, errors: { root: TEMPLATE_GONE } };
  } catch (error) {
    if (error instanceof DealRefused) return { ok: false, errors: { root: error.message } };
    if (isUniqueViolation(error)) return { ok: false, errors: { name: NAME_TAKEN } };
    throw error;
  }
}

/**
 * Deletes a hand template of a deck the caller may edit. The hands following
 * it stay, with their cards, as ordinary hands (the foreign key sets their
 * template null), whose settings their storyteller may change again.
 */
export async function sa_deleteHandTemplate(
  owner: DeckOwner,
  idHandTemplate: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireAccount();
  const o = deckOwnerSchema.safeParse(owner);
  const id = idSchema.safeParse(idHandTemplate);
  if (!o.success || !id.success) return { ok: false, error: NOT_YOURS_TEMPLATE };
  const ofDeck = ownerColumn(o.data);
  const [template] = await db
    .select({ idDeck: ofDeck })
    .from(handTemplates)
    .where(eq(handTemplates.idHandTemplate, id.data))
    .limit(1);
  if (template?.idDeck == null || !(await editableDeck(user, o.data, template.idDeck)))
    return { ok: false, error: NOT_YOURS_TEMPLATE };
  const idDeck = template.idDeck;

  await db.transaction(async (tx) => {
    if (!(await lockDeckForEdit(tx, o.data, idDeck))) return;
    await tx
      .delete(handTemplates)
      .where(and(eq(handTemplates.idHandTemplate, id.data), eq(ofDeck, idDeck)));
  });
  return { ok: true };
}
