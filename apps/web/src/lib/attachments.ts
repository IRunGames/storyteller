import { isAudioType } from "./audio";

/**
 * The tag on a use (attachment_uses.tags) that makes the attachment its
 * holder's cover: the one picture a story card, story page, session popover,
 * scene panel or element pill shows. Nothing else qualifies, not even a
 * holder's only attachment, and the database allows at most one per holder
 * (attachment_uses_one_cover_idx). An element's first picture is given the
 * tag as it is added (coverFirstPicture in db/covers.ts).
 */
export const COVER_TAG = "cover";

/**
 * Which kind of row uses an attachment. Mirrors the attachment_uses_kind
 * enum. STORY is the story showing the file itself (its cover); every
 * attachment belongs to a story whether or not the story uses it.
 * SCENE_ELEMENT is an element's link to one scene (scene_elements): how the
 * element looks in that scene, whose cover its pill shows there instead of
 * the element's own picture. CARD_DESIGN is a deck design's card and
 * DECK_CARD a story deck's card.
 */
export type AttachmentKind =
  | "STORY"
  | "STORY_SESSION"
  | "STORY_SCENE"
  | "ELEMENT"
  | "SCENE_ELEMENT"
  | "CARD_DESIGN"
  | "DECK_CARD";

/**
 * The holders that pictures are attached to out of the story's pool by the
 * story attachment picker and the run page's library: a session (for its
 * cover, from its edit panel), a scene, an element (its own pictures, from
 * its edit page), an element's link to a scene, or a card of one of the
 * story's decks (from the card dialog). A design's card (CARD_DESIGN) is
 * listed too, but every request for one is refused for now: a design is no
 * story's, and its cards take face image addresses until designs can hold
 * pictures.
 */
export type AttachHolderKind = Extract<
  AttachmentKind,
  "STORY_SESSION" | "STORY_SCENE" | "ELEMENT" | "SCENE_ELEMENT" | "CARD_DESIGN" | "DECK_CARD"
>;

/** What a holder is called where an action speaks of it: "no longer be used by the scene". */
export const ATTACH_HOLDER_NOUNS: Record<AttachHolderKind, string> = {
  STORY_SESSION: "session",
  STORY_SCENE: "scene",
  ELEMENT: "element",
  SCENE_ELEMENT: "element",
  CARD_DESIGN: "card",
  DECK_CARD: "card",
};

/**
 * One attachment as a form or a card sees it, listed for one holder: the
 * file, and its use by that holder. A story's list is its whole pool, so a
 * row there may have no use at all (idAttachmentUse null): the story owns
 * the file without showing it.
 */
export type Attachment = {
  idAttachment: number;
  /** The story that owns the file; null until a create form's first use claims it. */
  idStory: number | null;
  /** The holder the row was listed for. */
  kind: AttachmentKind;
  /** Null until a create form's parent row exists and claims it. */
  idExternal: number | null;
  /** The holder's use of the file, or null when it has none. */
  idAttachmentUse: number | null;
  /**
   * The status the row holds, as the database has it. Not narrowed to the
   * statuses the workflow lists today: those live in s_statuses.
   */
  status: string;
  /** Null while UPLOADING; the CHECK makes READY mean this is set. */
  url: string | null;
  /** True for a file we put in Blob, false for a link someone typed. */
  isUploaded: boolean;
  fileName: string | null;
  /** The holder's use is tagged COVER_TAG, so this is the picture it shows. */
  isCover: boolean;
  /** The file's own tags, in the order they were added. COVER_TAG is never here. */
  tags: string[];
  /**
   * When the file was added and last changed, as ISO strings: what the run
   * page's library sorts by. Null for a row the field only knows by id (see
   * the field's UNKNOWN_STATUS), which it never sorts.
   */
  createdAt: string | null;
  updatedAt: string | null;
  /**
   * The drawing (fog and pen marks) over the file, which goes with it when it
   * is deleted, and whether it is on: the players then being given the
   * players' copy wherever an element shows the file. Null for none. Listed
   * by sa_listAttachments; absent, as for a row the field only knows by id,
   * reads as none.
   */
  drawing?: { isActive: boolean } | null;
  /**
   * The picture as the storyteller is shown it: its players' copy while it
   * is annotated and one has been rendered, else `url`. What a card or a
   * list draws; its link is still the file's. Absent reads as `url`.
   */
  shownUrl?: string | null;
  /**
   * Whether shownUrl is a players' copy that shows nothing of the picture
   * (PictureState.fogCovered), so the card says it is covered in fog.
   * Absent reads as not.
   */
  fogCovered?: boolean;
  /**
   * Whether shownUrl is a players' copy with fog on it anywhere
   * (PictureState.fogActive), so its full-size preview marks it. Absent
   * reads as not.
   */
  fogActive?: boolean;
  /**
   * The file's type as the browser reported it at upload, such as
   * "image/png" or PDF_CONTENT_TYPE; null for a typed link. Absent reads as
   * a picture.
   */
  contentType?: string | null;
  /**
   * The file's size in bytes, as the browser reported it at upload; null
   * for a typed link, which has no file of ours. Absent reads as unknown.
   */
  byteSize?: number | null;
  /**
   * A story resource (StoryResource), and whether its players see it too.
   * Absent reads as neither.
   */
  storyResource?: boolean;
  sharedWithPlayers?: boolean;
  /** A picture of a PDF's first page, drawn as it was uploaded; null or absent for none. */
  previewUrl?: string | null;
};

/** The content type of a PDF, the one kind of file besides a picture an attachment may be. */
export const PDF_CONTENT_TYPE = "application/pdf";

/**
 * Whether an attachment is a PDF rather than a picture: one the story keeps
 * as a resource to read, which is never a cover, never drawn on, and never
 * shown on a scene, an element or a card.
 */
export function isPdf(attachment: { contentType?: string | null }): boolean {
  return attachment.contentType === PDF_CONTENT_TYPE;
}

/** Whether an attachment is an audio file, by the content type its upload reported. */
export function isAudio(attachment: { contentType?: string | null }): boolean {
  return isAudioType(attachment.contentType);
}

/**
 * One of a story's resources as its menu lists them (sa_listStoryResources):
 * the file's name and address, a picture to preview it by (a PDF's first
 * page, or a picture itself; none for an audio file), and, for the
 * storyteller, whether the players see it.
 */
export type StoryResource = {
  idAttachment: number;
  name: string;
  url: string;
  /** A picture of it, or null for none (a link, or a PDF whose page could not be drawn). */
  previewUrl: string | null;
  isPdf: boolean;
  /** An audio file: the menu plays it rather than opening it. */
  isAudio: boolean;
  sharedWithPlayers: boolean;
};

/**
 * The one pill over an attachments search box, on the Prep Work board's
 * Attachments column and the story page's section. Not a status, but a pill
 * like the status ones, so the filters read the same as a column of rows
 * with statuses: on to begin with, outlined when switched off, and off leaves
 * the story's cover out of the cards. Shaped as a StatusOption for
 * StatusSearch, so it is one here rather than in a component a test might
 * replace.
 */
export const COVERS_FILTER = {
  key: "COVER",
  label: "Covers",
  description: "Show the story's cover among its attachments",
  from: null,
} as const;
