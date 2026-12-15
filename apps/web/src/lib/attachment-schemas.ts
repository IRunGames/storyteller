import { z } from "zod";
import { idSchema } from "@/lib/schemas";
import { isAudioType, MAX_AUDIO_BYTES } from "./audio";
import { PDF_CONTENT_TYPE } from "./attachments";
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from "./image-uploads";

// id_attachment and the external id (a story, session or scene id) share the
// same int4 column type, but are kept as separate exports so a call site reads
// which one a given parameter means.
export const idAttachmentSchema = idSchema;
export const idExternalSchema = idSchema;

export const attachmentKindSchema = z.enum([
  "STORY",
  "STORY_SESSION",
  "STORY_SCENE",
  "ELEMENT",
  "SCENE_ELEMENT",
  "CARD_DESIGN",
  "DECK_CARD",
]);

/** The holders the story's pictures are attached to; see AttachHolderKind. */
export const attachHolderKindSchema = z.enum([
  "STORY_SESSION",
  "STORY_SCENE",
  "ELEMENT",
  "SCENE_ELEMENT",
  "CARD_DESIGN",
  "DECK_CARD",
]);

// A create form only ever collects a handful of ids; a bound keeps a crafted
// array from turning a claim into a full-table scan, the same reasoning
// statusesSchema uses in components/prep/actions.ts. The message is worded for a
// reader because the story form does show it: an over-long list is refused by
// the client resolver and lands on the form's own alert.
export const attachmentIdsSchema = z
  .array(idAttachmentSchema)
  .max(50, "That is too many attachments. Remove a few and try again.");

/**
 * A url an attachment may carry, whether someone typed it or Blob returned
 * it. The protocol is pinned to http(s) on purpose: a story's picture still
 * lands inside a CSS `url("…")` on the story card, so `javascript:` and
 * `data:` must never get that far. The card escapes the value as well, and
 * both halves are needed — escaping a `javascript:` url leaves it a
 * `javascript:` url, and pinning the protocol does nothing about a quote in
 * the path.
 *
 * This rule used to live on `storyFields.imageUrl` in story-schemas.ts, back
 * when a story carried one url in a column of its own. The column is gone;
 * the reason for the rule is not, so it moved here with the urls.
 *
 * Unlike the old field it has no empty case: a story with no picture now has
 * no attachment row rather than an empty string, so anything reaching here is
 * meant to be a url.
 */
export const attachmentUrlSchema = z
  .string()
  .trim()
  .pipe(z.url({ protocol: /^https?$/, error: "Please enter a valid URL." }));

/**
 * What the browser reports about a file as its upload starts, each part
 * optional since a typed link has none of them. The columns are free text and
 * a plain integer, so the bounds here are the upload route's rather than the
 * database's: a name or type longer than any file system gives, or a size
 * negative or past what the route issues a token for (MAX_PDF_BYTES for a
 * PDF, MAX_AUDIO_BYTES for audio, MAX_IMAGE_BYTES for anything else), is not something the uploader
 * sent.
 */
export const attachmentFileSchema = z
  .object({
    fileName: z.string().max(255).optional(),
    contentType: z.string().max(127).optional(),
    byteSize: z
      .int()
      .nonnegative()
      .max(Math.max(MAX_PDF_BYTES, MAX_AUDIO_BYTES), "That file is larger than the 50 MB limit.")
      .optional(),
  })
  .refine(
    (file) =>
      file.contentType === PDF_CONTENT_TYPE ||
      isAudioType(file.contentType) ||
      file.byteSize === undefined ||
      file.byteSize <= MAX_IMAGE_BYTES,
    { path: ["byteSize"], message: "That image is larger than the 10 MB limit." },
  );

/**
 * An uploaded file's name as the storyteller renames it on its card: what
 * the card's band shows and the attachments search reads, never part of
 * the file's address, so any text will do. Trimmed, and as long as the
 * name an upload starts with may be (attachmentFileSchema).
 */
export const attachmentFileNameSchema = z
  .string()
  .trim()
  .min(1, "Please enter a name.")
  .max(255, "Keep a name under 255 characters.");

/**
 * Whether a file is one of its story's resources, and whether the players
 * see it. Only a resource is shared; a request to share one that is not is
 * read as not shared (sa_setAttachmentResource), as the database holds it
 * (attachments_shared_is_resource).
 */
export const attachmentResourceSchema = z.object({
  storyResource: z.boolean(),
  sharedWithPlayers: z.boolean(),
});

/**
 * One tag as a storyteller types it: trimmed, lower-cased so "Map" and "map"
 * are one tag, and short enough to sit in a chip. "cover" is refused here,
 * because it is not a tag like the others: it moves between an object's
 * attachments through sa_setAttachmentCover, which also takes it off the
 * one that held it. The tags popover turns a typed "cover" into that call
 * before it ever reaches this schema.
 */
export const attachmentTagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Please enter a tag.")
  .max(40, "Keep a tag under 40 characters.")
  .refine((tag) => tag !== "cover", "Cover is set with the Cover button, not as a tag.");

/**
 * An attachment's tags apart from cover, deduplicated once lower-cased. The
 * bound keeps a crafted array small, as attachmentIdsSchema's does.
 */
export const attachmentTagsSchema = z
  .array(attachmentTagSchema)
  .max(20, "That is too many tags. Remove a few first.")
  .transform((tags) => [...new Set(tags)]);
