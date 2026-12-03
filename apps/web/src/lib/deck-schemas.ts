import { z } from "zod";

import { attachmentUrlSchema } from "./attachment-schemas";
import { cardRollsSchema, statBlockNeedsSchema } from "./card-rolls";
import { idSchema } from "./schemas";

// What a deck, a card and a card type are made of, checked wherever a form or
// an action takes them in. A deck design (deck_designs, its cards card_designs)
// and a story's deck (decks, its cards deck_cards) are made of the same
// fields, so one set of schemas serves both. The constants mirror the
// database: DECK_KINDS and CARD_KINDS the kind enums of both owners' tables,
// and SORT_COLUMNS the CHECK on their sort_column (which also takes a
// property, as group_by does), so a value passing here is one either table
// keeps.

/** What a deck is: a Standard deck is drawn from, a Supply is spent from. */
export const DECK_KINDS = ["STANDARD", "SUPPLY"] as const;
export type DeckKind = (typeof DECK_KINDS)[number];

/** How a card behaves in a hand: nothing to track, a count to spend, or a tap. */
export const CARD_KINDS = ["STATIC", "SPENDABLE", "TAPPABLE"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** The columns a deck may order its cards by: exactly the CHECK on deck_designs.sort_column and decks.sort_column. */
export const SORT_COLUMNS = [
  "title",
  "sort_order",
  "kind",
  "card_type",
  "copies",
  "counter_max",
  "created_at",
] as const;
export type SortColumn = (typeof SORT_COLUMNS)[number];

/** Each sort column as the deck form and deck cards name it. */
export const SORT_LABELS: Record<SortColumn, string> = {
  title: "Title",
  sort_order: "Manual order",
  kind: "Kind",
  card_type: "Card type",
  copies: "Copies",
  counter_max: "Counter max",
  created_at: "Created",
};

/** Each card kind as the forms and headings name it. */
export const CARD_KIND_LABELS: Record<CardKind, string> = {
  STATIC: "Static",
  SPENDABLE: "Spendable",
  TAPPABLE: "Tappable",
};

/** The built-in fields a deck may group its cards by, besides a property. */
export const GROUP_FIELDS = ["card_type", "kind"] as const;

/** How many groupings a deck may have: deck_group_by_valid's limit. */
export const MAX_GROUPINGS = 3;

/** A card's property as a grouping or sort field: `property:` and a top-level key. */
export type PropertyField = `property:${string}`;
export type GroupField = (typeof GROUP_FIELDS)[number] | PropertyField;
export type SortField = SortColumn | PropertyField;

export const PROPERTY_PREFIX = "property:";

/** The key a property field names, or null for a built-in field. */
export function propertyKey(field: string): string | null {
  return field.startsWith(PROPERTY_PREFIX) ? field.slice(PROPERTY_PREFIX.length) : null;
}

// A key of 1 to 60 characters that neither starts nor ends with a space, as
// deck_group_by_valid and the sort_column CHECKs hold it.
const PROPERTY_FIELD = /^property:\S(?:.{0,58}\S)?$/;

export const propertyFieldSchema = z.custom<PropertyField>(
  (field) => typeof field === "string" && PROPERTY_FIELD.test(field),
  { message: "A property is named by its key, 1 to 60 characters." },
);

export const groupFieldSchema = z.union([z.enum(GROUP_FIELDS), propertyFieldSchema]);
export const sortFieldSchema = z.union([z.enum(SORT_COLUMNS), propertyFieldSchema]);

/**
 * Whose decks an editor shows: the deck designs, which belong to the
 * application and are kept by its administrators, or one story's decks,
 * kept by its storyteller. A deck's id, and its cards' ids, are ids in that
 * owner's tables: deck_designs and card_designs for a design, decks and
 * deck_cards for a story's deck (db/decks.ts, deckTables).
 */
export type DeckOwner = { design: true } | { idStory: number };

export const deckOwnerSchema = z.union([
  z.object({ design: z.literal(true) }),
  z.object({ idStory: idSchema }),
]);

/** Whether two owners are both the designs, or the same story. */
export function sameDeckOwner(a: DeckOwner, b: DeckOwner): boolean {
  if ("design" in a) return "design" in b;
  return "idStory" in b && a.idStory === b.idStory;
}

/** A tag on a card or a card type, which the lists filter by: trimmed, never empty. */
export const tagSchema = z.string().trim().min(1).max(40);

/** A card's tags: each a tagSchema tag, a repeated one kept once where it first appears (case-sensitive). */
const cardTagsSchema = z
  .array(tagSchema)
  .max(30)
  .transform((tags) => [...new Set(tags)]);

/**
 * How a deck orders its cards: under its groupings in turn, then by the sort
 * field in its direction; see sortCards in lib/decks.ts.
 */
export const deckOrderSchema = z.object({
  groupBy: z
    .array(groupFieldSchema)
    .max(MAX_GROUPINGS, `Group by at most ${MAX_GROUPINGS} fields.`)
    .refine((fields) => new Set(fields).size === fields.length, "Group by each field once."),
  sortColumn: sortFieldSchema,
  sortDescending: z.boolean(),
});
export type DeckOrder = {
  groupBy: GroupField[];
  sortColumn: SortField;
  sortDescending: boolean;
};

export const deckFieldsSchema = deckOrderSchema.extend({
  name: z.string().trim().min(1, "Give the deck a name.").max(200),
  description: z.string().max(5000),
  kind: z.enum(DECK_KINDS),
  spentReturnsDirectly: z.boolean(),
  statBlockNeeds: statBlockNeedsSchema,
});

export type DeckFields = z.infer<typeof deckFieldsSchema>;

const PROPERTIES_MAX = 10_000;

/**
 * A card's properties: one JSON object of whatever it carries beyond its own
 * fields, at most PROPERTIES_MAX characters written out. Never an array, null
 * or a bare value, as card_designs_properties_is_object and
 * deck_cards_properties_is_object hold in the database.
 */
export const cardPropertiesSchema = z
  .record(z.string(), z.json())
  .refine((value) => JSON.stringify(value).length <= PROPERTIES_MAX, {
    message: `Keep the properties under ${PROPERTIES_MAX.toLocaleString("en-US")} characters.`,
  });

/** A card's fields, a design's or a story deck's alike, less its sort order. */
export const cardFieldsSchema = z.object({
  title: z.string().trim().min(1, "Give the card a title.").max(200),
  description: z.string().max(5000),
  kind: z.enum(CARD_KINDS),
  idCardType: idSchema.nullable(),
  isSelectable: z.boolean(),
  tags: cardTagsSchema,
  copies: z.int().min(1).max(9999).nullable(),
  counterMax: z.int().min(1).max(9999).nullable(),
  faceImageUrl: attachmentUrlSchema.nullable(),
  properties: cardPropertiesSchema,
  rolls: cardRollsSchema,
});

export type CardFields = z.infer<typeof cardFieldsSchema>;

export const cardTypeFieldsSchema = z.object({
  typeTitle: z.string().trim().min(1, "Name the card type.").max(100),
  details: z.string().max(1000),
  tags: z.array(tagSchema).max(30),
});
export type CardTypeFields = z.infer<typeof cardTypeFieldsSchema>;

// What the card form holds before it is a card: every input gives text, and a
// blank number or address means "none". Each text is turned into the value
// cardFieldsSchema takes and then checked against that field's own rule,
// with the message put on the form's field (a bare pipe would report an item
// of tags as `tags.3`, which no field carries).
const WHOLE_NUMBER = "Enter a whole number, or leave it blank.";
const PROPERTIES_SHAPE = 'Enter a JSON object, like {"range": "120\'"}, or leave it blank.';

/** Checks `text` against `rule` as one value, reporting only the first message. */
function checked<T>(rule: z.ZodType<T>, value: unknown, ctx: z.RefinementCtx): T {
  const result = rule.safeParse(value);
  if (result.success) return result.data;
  ctx.addIssue({ code: "custom", message: result.error.issues[0].message });
  return z.NEVER;
}

const optionalCount = (rule: z.ZodType<number | null>) =>
  z.string().transform((text, ctx) => {
    const trimmed = text.trim();
    if (trimmed === "") return null;
    if (!/^-?\d+$/.test(trimmed)) {
      ctx.addIssue({ code: "custom", message: WHOLE_NUMBER });
      return z.NEVER;
    }
    return checked(rule, Number(trimmed), ctx);
  });

const fields = cardFieldsSchema.shape;

/** The card dialog's fields as typed; its output is a card's fields less the sort order. */
export const cardFormSchema = z.object({
  title: fields.title,
  description: fields.description,
  kind: fields.kind,
  idCardType: optionalCount(fields.idCardType),
  isSelectable: fields.isSelectable,
  tags: z.string().transform((text, ctx) =>
    checked(
      fields.tags,
      text
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      ctx,
    ),
  ),
  copies: optionalCount(fields.copies),
  counterMax: optionalCount(fields.counterMax),
  faceImageUrl: z.string().transform((text, ctx) => {
    const trimmed = text.trim();
    return trimmed === "" ? null : checked(fields.faceImageUrl, trimmed, ctx);
  }),
  // Typed as JSON; blank is no properties.
  properties: z.string().transform((text, ctx) => {
    const trimmed = text.trim();
    if (trimmed === "") return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = undefined;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      ctx.addIssue({ code: "custom", message: PROPERTIES_SHAPE });
      return z.NEVER;
    }
    return checked(fields.properties, parsed, ctx);
  }),
  // Filled from the roll editor's rows, not typed as one text.
  rolls: fields.rolls,
});
export type CardFormInput = z.input<typeof cardFormSchema>;
export type CardFormValues = z.output<typeof cardFormSchema>;
