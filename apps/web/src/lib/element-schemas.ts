import { z } from "zod";
import { idSchema, longTextSchema } from "@/lib/schemas";
import { AUDIO_MODES } from "./audio";
import { ELEMENT_KINDS, isWebUrl } from "./elements";
import { statBlocksSchema } from "./stat-block-schemas";
import type { StatBlockFormValues, StatBlockSystem } from "./stat-blocks";

// An external link on an element, or on its link to a scene: a full web
// address or nothing, and the words to show for it. The address is checked
// the way the pill checks it (isWebUrl), so what the form accepts is what
// the players can follow.
export const linkUrlSchema = z
  .string()
  .trim()
  .max(2000, "Keep the link under 2000 characters.")
  .refine(
    (url) => url === "" || isWebUrl(url),
    "Please enter a full web address, starting with http:// or https://.",
  );
export const linkTextSchema = z
  .string()
  .trim()
  .max(200, "Keep the link text under 200 characters.");

// One schema for creating and editing an element: both forms post the same
// fields. The status is not among them; a new element takes the workflow's
// default, and it moves by its pill from then on.
//
// An Audio element plays as an effect or as background, so it must say
// which; any other kind has no mode, whatever a form left in the field from
// a moment when its kind select read Audio, so the mode is put back to null
// for it rather than refused. Both are checks on the object (refine and
// overwrite), not a transform, so the schema stays an object the run forms
// extend and whose shape the board's form reads its field names from; an
// extension keeps the checks.
export const elementSchema = z
  .object({
    kind: z.enum(ELEMENT_KINDS, { error: "Choose what kind of element this is." }),
    name: z
      .string()
      .trim()
      .min(1, "Please give the element a name.")
      .max(200, "Keep the name under 200 characters."),
    initialName: z.string().trim().max(200, "Keep the initial name under 200 characters."),
    title: z.string().trim().max(200, "Keep the title under 200 characters."),
    description: longTextSchema("description"),
    notes: longTextSchema("notes"),
    // The storyteller's own notes, never the players' to read.
    privateNotes: longTextSchema("private notes"),
    url: linkUrlSchema,
    urlText: linkTextSchema,
    // The element's stat blocks, keyed by system id, as the board's form posts
    // them with the rest; each is checked against its system's definition by
    // the action, which has the definitions (statBlocksSchema). Optional, so
    // the run page's forms, which extend this schema and never show the
    // blocks, leave the column alone. removedSystems names the blocks the
    // form took off, since a key that is simply absent is one the form never
    // showed.
    statBlocks: z.record(z.string(), z.unknown()).optional(),
    removedSystems: z.array(z.int32()).max(50).optional(),
    // How an Audio element plays. Absent reads as none, so a caller that
    // never offers the choice (a form for another kind) need not post it.
    audioMode: z.enum(AUDIO_MODES).nullable().default(null),
  })
  .refine((values) => values.kind !== "AUDIO" || values.audioMode !== null, {
    path: ["audioMode"],
    message: "Choose whether it plays as an effect or as background.",
  })
  .overwrite((values) => (values.kind === "AUDIO" ? values : { ...values, audioMode: null }));

export type ElementValues = z.infer<typeof elementSchema>;

/**
 * The board's element form as its inputs hold it: every stat block part as
 * text (lib/stat-blocks.ts, StatBlockFormValues), which the block schema
 * turns into numbers on the way to the action. The run forms, which show
 * no blocks, use ElementValues as before.
 */
export type ElementFormInput = Omit<ElementValues, "statBlocks" | "removedSystems"> & {
  statBlocks: StatBlockFormValues;
  removedSystems: number[];
};

/**
 * The board's element form schema with the blocks checked against their
 * systems' definitions, as the action checks them, so the browser refuses
 * what the server would. Given no systems, the blocks pass through to the
 * action untouched.
 */
export function elementFormSchema(systems: StatBlockSystem[]) {
  // safeExtend, since the blocks replace a field of the base and zod will
  // not let extend() do that over the audio checks.
  return elementSchema.safeExtend({ statBlocks: statBlocksSchema(systems).optional() });
}

// The run page's element form, for a new element from a stack's + and for
// editing one from its info popover: every field the board's form has, and
// both statuses besides, the element's own in the story and its link's in
// the scene, since at the table both are set in the one place. The action
// checks each against its workflow.
const statusKeySchema = z.string().trim().min(1, "Choose a status.").max(64);
export const runElementSchema = elementSchema.extend({
  status: statusKeySchema,
  sceneStatus: statusKeySchema,
  // The link's own link, for this scene, in front of the element's.
  sceneUrl: linkUrlSchema,
  sceneUrlText: linkTextSchema,
  // The link's own words for its pill in this scene; "" to show the element's field.
  sceneLabel: z.string().trim().max(200, "Keep the label under 200 characters."),
  // The storyteller's own notes on the element in this scene.
  scenePrivateNotes: longTextSchema("private notes"),
});

export type RunElementValues = z.infer<typeof runElementSchema>;

// The library's info popover edits an element of the story whether or not
// it is in the scene, so only the element's own status comes with its fields.
export const runStoryElementSchema = elementSchema.extend({ status: statusKeySchema });

/**
 * What a create form sends beside its fields for the new element's audio:
 * the file its audio field uploaded into the story's pool, or chose from it,
 * while there was no element to give it to; null or absent for none. Apart
 * from the fields' schema, as the new-element form's pictures are, since an
 * edit form sends none: an element that exists is given its file at once.
 */
export const newElementAudioSchema = z.object({
  idAudioAttachment: idSchema.nullable().default(null),
});

/**
 * One of an element's own tags as a storyteller types it in the element
 * panel's Tags editor: trimmed, lower-cased so "Map" and "map" are one tag,
 * and short enough to sit in a chip, as an attachment's tags are
 * (attachmentTagSchema). No tag is set apart here: an element has no cover
 * among its tags, that being its picture's use.
 */
export const elementTagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Please enter a tag.")
  .max(40, "Keep a tag under 40 characters.");

/** An element's tags, deduplicated once lower-cased; the bound keeps a crafted array small. */
export const elementTagsSchema = z
  .array(elementTagSchema)
  .max(20, "That is too many tags. Remove a few first.")
  .transform((tags) => [...new Set(tags)]);
