import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { del, list } from "@vercel/blob";
import { db, schema } from "@/db";
import { staleBlobs, unclaimedAttachmentIds } from "@/lib/blob-sweep";
import { isCronRequest } from "@/lib/cron";
import { isUploadedBlobUrl } from "@/lib/image-uploads";
import { PROFILE_PREFERENCE_KEYS } from "@/lib/preference-keys";

const { attachments, attachmentAnnotations, userPreferences } = schema;

/**
 * Deletes what the app left behind: blobs no attachment row points at any
 * more, and attachment rows still `UPLOADING` because the form they belong
 * to was never submitted.
 *
 * Two passes, both gated by the same grace period so neither takes a picture
 * out from under a user still mid-edit:
 *
 * 1. Blobs — the referenced set is every URL an uploaded attachment
 *    currently points at, whatever it is attached to (or not), every
 *    profile picture a user's preferences point at, every players' copy
 *    an annotated picture's drawing points at, and every picture of a PDF's
 *    first page an attachment points at, the blobs that are not attachments
 *    themselves.
 *    `list()` then walks the whole store and anything not in that set, past
 *    the grace period, is deleted.
 * 2. Attachments — rows with a null `id_story` past the grace period were
 *    never claimed by anything. Their blob (if any) is deleted with them.
 *
 * Daily rather than hourly because `list()` is an advanced operation and
 * `del()` is free, so the cost of this job is almost entirely in the listing.
 */
export async function GET(request: Request): Promise<Response> {
  if (!isCronRequest(request)) return new Response("Unauthorized", { status: 401 });

  const now = new Date();
  let deletedBlobs = 0;

  const referencedRows = await db
    .select({ url: attachments.url })
    .from(attachments)
    .where(and(eq(attachments.isUploaded, true), isNotNull(attachments.url)));
  const avatarKey = PROFILE_PREFERENCE_KEYS.avatarUrl;
  const avatarRows = await db
    .select({ url: sql<string>`${userPreferences.preferences} ->> ${avatarKey}` })
    .from(userPreferences)
    .where(sql`${userPreferences.preferences} ->> ${avatarKey} is not null`);
  const playersCopyRows = await db
    .select({ url: attachmentAnnotations.playerUrl })
    .from(attachmentAnnotations)
    .where(isNotNull(attachmentAnnotations.playerUrl));
  // A PDF's first-page picture. An unclaimed PDF's goes with its row below by
  // this same first pass, the next night, once nothing points at it.
  const previewRows = await db
    .select({ url: attachments.previewUrl })
    .from(attachments)
    .where(isNotNull(attachments.previewUrl));
  const referenced = new Set([
    ...referencedRows.map((row) => row.url as string),
    ...avatarRows.map((row) => row.url),
    ...playersCopyRows.map((row) => row.url as string),
    ...previewRows.map((row) => row.url as string),
  ]);

  let cursor: string | undefined;
  do {
    const page = await list({ cursor, limit: 250 });
    const stale = staleBlobs(page.blobs, referenced, now);
    if (stale.length > 0) {
      await del(stale);
      deletedBlobs += stale.length;
    }
    cursor = page.cursor;
  } while (cursor);

  const unclaimedRows = await db
    .select({
      idAttachment: attachments.idAttachment,
      idStory: attachments.idStory,
      createdAt: attachments.createdAt,
      url: attachments.url,
      isUploaded: attachments.isUploaded,
    })
    .from(attachments)
    .where(isNull(attachments.idStory));
  // createdAt is nullable in the schema to allow a manual override; every row
  // this query can see was actually inserted through the default, so this
  // only ever drops rows that could not be swept either way.
  const rowsWithCreatedAt = unclaimedRows.filter(
    (row): row is (typeof unclaimedRows)[number] & { createdAt: Date } => row.createdAt !== null,
  );

  const staleIds = unclaimedAttachmentIds(rowsWithCreatedAt, now);
  let deletedAttachments = 0;

  if (staleIds.length > 0) {
    const staleIdSet = new Set(staleIds);
    // isUploaded is recorded at write time rather than re-derived from url,
    // the same reason sa_deleteAttachment does not trust it alone
    // (components/uploads/actions.ts): the two conditions do not imply each
    // other, so del() is only asked to remove a url that is actually shaped
    // like one of Blob's. Unlike that action, this is a batch sweep with no
    // caller to scope the key to, so the check stops at the host
    // (isUploadedBlobUrl) rather than one user's own prefix.
    const blobUrls = rowsWithCreatedAt
      .filter(
        (row) =>
          staleIdSet.has(row.idAttachment) &&
          row.isUploaded &&
          row.url &&
          isUploadedBlobUrl(row.url),
      )
      .map((row) => row.url as string);

    // The rows go before Blob is asked, the order sa_deleteAttachment keeps
    // for the same reason: if del() ran first and the row delete then failed,
    // the rows would be left pointing at a 404. Deleting the rows first and
    // having the blob call fail instead leaves orphaned blobs, which the next
    // sweep's first pass collects.
    await db.delete(attachments).where(inArray(attachments.idAttachment, staleIds));
    deletedAttachments = staleIds.length;

    if (blobUrls.length > 0) {
      await del(blobUrls);
      deletedBlobs += blobUrls.length;
    }
  }

  return Response.json({ deletedBlobs, deletedAttachments });
}
