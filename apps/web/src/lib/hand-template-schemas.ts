import { z } from "zod";

import { OFFERED_LAYOUTS, slotsSchema, type HandLayout } from "./hand-schemas";

// A hand template as its form and its actions take it in: the hand it makes
// (name, layout, an Equipment hand's slots, as a hand's own settings are
// checked) and the cards a hand made from it is dealt when it is made.

export const handTemplateFieldsSchema = z.object({
  name: z.string().trim().min(1, "Name the hand.").max(100),
  layout: z.enum(OFFERED_LAYOUTS),
  slots: slotsSchema,
  startingDraw: z.int().min(0).max(20),
});
export type HandTemplateFields = z.infer<typeof handTemplateFieldsSchema>;

/** A deck's hand template as its list shows it. */
export type HandTemplate = {
  idHandTemplate: number;
  name: string;
  layout: HandLayout;
  slots: string[];
  startingDraw: number;
  /** The hands following it: always 0 on a design, whose templates no hand follows. */
  handCount: number;
};
