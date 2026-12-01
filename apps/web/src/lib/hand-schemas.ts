import { z } from "zod";

import { tagSchema } from "./deck-schemas";
import { idSchema } from "./schemas";

// What a hand is made of and what may be done to one, checked wherever a form
// or an action takes it in. HAND_LAYOUTS mirrors the ids seeded in
// s_hand_types, so a layout here is always a hand type the table knows.

/** Each hand layout and the id of its row in s_hand_types. */
export const HAND_LAYOUTS = {
  grid: -1,
  block: -2,
  "block-vertical": -3,
  character: -4,
  select: -5,
  track: -6,
  current: -7,
  stack: -8,
} as const;
export type HandLayout = keyof typeof HAND_LAYOUTS;

/** The layouts a hand may be given in this slice. */
export const OFFERED_LAYOUTS = [
  "grid",
  "block",
  "block-vertical",
  "stack",
] as const;

/** Each offered layout as the hand form names it. */
export const LAYOUT_LABELS: Record<(typeof OFFERED_LAYOUTS)[number], string> = {
  grid: "Grid",
  block: "Row",
  "block-vertical": "Column",
  stack: "Stack",
};

/** Who a hand belongs to: an element, or an element in a scene. */
export type HandOwner = { idElement: number } | { idSceneElement: number };

export const handOwnerSchema = z.union([
  z.object({ idElement: idSchema }),
  z.object({ idSceneElement: idSchema }),
]);

export const handFieldsSchema = z.object({
  name: z.string().trim().min(1, "Name the hand.").max(100),
  layout: z.enum(OFFERED_LAYOUTS),
  idDeck: idSchema.nullable(),
});
export type HandFields = z.infer<typeof handFieldsSchema>;

/** A blind draw: how many cards, optionally only those with a tag. */
export const drawSchema = z.object({
  count: z.int().min(1).max(20),
  tag: tagSchema.nullable(),
});
export type DrawInput = z.infer<typeof drawSchema>;

/**
 * A pick from one of the story's decks: its deck cards to take copies of, and
 * its discarded cards to take back.
 */
export const pickSchema = z
  .object({
    idDeck: idSchema,
    deckCards: z
      .array(
        z.object({
          idDeckCard: idSchema,
          quantity: z.int().min(1).max(20),
        }),
      )
      .max(100),
    fromDiscard: z.array(idSchema).max(100),
  })
  .refine((pick) => pick.deckCards.length + pick.fromDiscard.length > 0, {
    message: "Choose at least one card.",
  });
export type PickInput = z.infer<typeof pickSchema>;
