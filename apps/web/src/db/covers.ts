import { and, eq, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "./index";
import { attachments, attachmentUses, elements } from "./schema";
import { ALLOWED_AUDIO_TYPES } from "@/lib/audio";
import { COVER_TAG, PDF_CONTENT_TYPE, type AttachmentKind } from "@/lib/attachments";

/**
 * The file is a picture, not a PDF or an audio file: a typed link (no
 * content type) or an image. A PDF is a story resource to read and an audio
 * file is an element's sound, so neither is ever a cover or one of a
 * scene's, an element's or a card's pictures; every way a file is given to a
 * holder holds to this.
 */
export const attachmentIsPicture = or(
  isNull(attachments.contentType),
  and(
    ne(attachments.contentType, PDF_CONTENT_TYPE),
    notInArray(attachments.contentType, [...ALLOWED_AUDIO_TYPES]),
  ),
);

/** Anything that can update, insert and delete: the pool, or a caller's transaction. */
export type Executor = Pick<typeof db, "update" | "insert" | "delete">;

/**
 * tags @> '{cover}', the predicate attachment_uses_one_cover_idx is built
 * on, so the planner can match it to the index; = ANY would not.
 */
export const useIsCover = sql<boolean>`${attachmentUses.tags} @> array[${COVER_TAG}]::text[]`;

/**
 * The holders that show a file only as their cover, so a use of theirs with
 * no tags left means nothing and goes: a story's card shows its cover and
 * nothing else of its pool, which is every file it owns whether used or not.
 * A scene, a session, an element and a link keep their uses, which are their
 * lists of pictures, one of them the cover.
 */
function showsOnlyCover(kind: AttachmentKind): boolean {
  return kind === "STORY";
}

/** One holder's uses: a kind and the id of the row of that kind. */
export type Holder = { kind: AttachmentKind; idExternal: number };

function holderIs(holder: Holder) {
  return and(
    eq(attachmentUses.kind, holder.kind),
    eq(attachmentUses.idExternal, holder.idExternal),
  );
}

/**
 * Makes an attachment a holder's cover: the holder's use of the file tagged
 * COVER_TAG. The tag comes off whichever of the holder's uses held it first,
 * in the same transaction and before it is added, since
 * attachment_uses_one_cover_idx would refuse two at once; the use is made
 * on the spot when the holder had none, which is how a story or an element
 * comes to use a file from the story's pool. For a holder that shows a file
 * only as its cover, the use the tag came off goes too. Whether the file is
 * the story's and READY is the caller's to have checked: this is the write
 * four actions used to carry each in their own words.
 */
export async function setCover(
  holder: Holder,
  idAttachment: number,
  userId: string,
  executor: Executor = db,
): Promise<void> {
  await executor
    .update(attachmentUses)
    .set({ tags: sql`array_remove(${attachmentUses.tags}, ${COVER_TAG})`, idUpdatedByUser: userId })
    .where(
      and(holderIs(holder), useIsCover, sql`${attachmentUses.idAttachment} <> ${idAttachment}`),
    );
  if (showsOnlyCover(holder.kind)) await dropEmptyUses(holder, executor);
  await executor
    .insert(attachmentUses)
    .values({
      idAttachment,
      kind: holder.kind,
      idExternal: holder.idExternal,
      tags: [COVER_TAG],
      idCreatedByUser: userId,
      idUpdatedByUser: userId,
    })
    .onConflictDoUpdate({
      target: [attachmentUses.idAttachment, attachmentUses.kind, attachmentUses.idExternal],
      set: {
        tags: sql`case when ${useIsCover} then ${attachmentUses.tags} else array_append(${attachmentUses.tags}, ${COVER_TAG}) end`,
        idUpdatedByUser: userId,
      },
    });
}

/**
 * Takes a holder's cover away: the tag comes off the use that held it, of
 * one attachment or of whichever did, and the use stays, so the picture is
 * still among the holder's and can be made the cover again; except for a
 * holder that shows a file only as its cover, whose bare use goes. A holder
 * with no cover is left as it is.
 */
export async function clearCover(
  holder: Holder,
  userId: string,
  options: { idAttachment?: number } = {},
  executor: Executor = db,
): Promise<void> {
  await executor
    .update(attachmentUses)
    .set({ tags: sql`array_remove(${attachmentUses.tags}, ${COVER_TAG})`, idUpdatedByUser: userId })
    .where(
      and(
        holderIs(holder),
        useIsCover,
        options.idAttachment === undefined
          ? undefined
          : eq(attachmentUses.idAttachment, options.idAttachment),
      ),
    );
  if (showsOnlyCover(holder.kind)) await dropEmptyUses(holder, executor);
}

/** A transaction of the pool's, which the first picture's lock is held for. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The holders whose first picture is their cover: an element, whose pill,
 * card and panel show the one picture, so the first it is given shows there
 * until the storyteller makes another the cover. A scene's, a session's, a
 * link's and a card's cover is the storyteller's alone to choose.
 */
function firstPictureIsCover(kind: AttachmentKind): boolean {
  return kind === "ELEMENT";
}

/**
 * Makes the first of some pictures just given to a holder its cover, when
 * they are its first: a holder that takes its first picture as its cover (an
 * element), with no cover and no finished picture besides these. One still
 * uploading or one that failed is not a picture yet, so whichever finishes
 * first is the first. An element whose pictures are already there keeps the
 * cover it has, or the none the storyteller left it with.
 *
 * The element's row is locked first, in the caller's transaction, so two
 * pictures finishing at once are decided one after the other and only the
 * first becomes the cover, rather than both finding none.
 * FOR NO KEY UPDATE, which leaves rows that point at the element free to be
 * written meanwhile. The pictures are the holder's and READY: the caller's to
 * have checked, as for setCover. Says whether the cover was set.
 */
export async function coverFirstPicture(
  holder: Holder,
  idAttachments: number[],
  userId: string,
  tx: Tx,
): Promise<boolean> {
  const [first] = idAttachments;
  if (first === undefined || !firstPictureIsCover(holder.kind)) return false;
  await tx
    .select({ idElement: elements.idElement })
    .from(elements)
    .where(eq(elements.idElement, holder.idExternal))
    .for("no key update");
  const [earlier] = await tx
    .select({ idAttachment: attachmentUses.idAttachment })
    .from(attachmentUses)
    .innerJoin(attachments, eq(attachments.idAttachment, attachmentUses.idAttachment))
    .where(
      and(
        holderIs(holder),
        notInArray(attachmentUses.idAttachment, idAttachments),
        or(useIsCover, eq(attachments.status, "READY")),
      ),
    )
    .limit(1);
  if (earlier) return false;
  await setCover(holder, first, userId, tx);
  return true;
}

/** A use of the holder's with no tags left says nothing and goes; the file stays the story's. */
async function dropEmptyUses(holder: Holder, executor: Executor): Promise<void> {
  await executor
    .delete(attachmentUses)
    .where(and(holderIs(holder), sql`${attachmentUses.tags} = '{}'::text[]`));
}

/**
 * The address of one of the story's finished pictures, or null when it is
 * not one: id_story on attachments is the story that owns the file,
 * whichever of its parts use it, so this covers the story's pool whole. What
 * a holder's cover is chosen from, so a PDF is not one (attachmentIsPicture).
 */
export async function storyPictureUrl(
  idStory: number,
  idAttachment: number,
): Promise<string | null> {
  const [row] = await db
    .select({ url: attachments.url })
    .from(attachments)
    .where(
      and(
        eq(attachments.idAttachment, idAttachment),
        eq(attachments.idStory, idStory),
        eq(attachments.status, "READY"),
        attachmentIsPicture,
      ),
    )
    .limit(1);
  return row?.url ?? null;
}
