import { and, eq, inArray, ne, sql, type SQL } from "drizzle-orm";

import type { Executor } from "./covers";
import { db } from "./index";
import { stopElementAudio } from "./scene-audio";
import { attachments, attachmentUses } from "./schema";
import { ALLOWED_AUDIO_TYPES, AUDIO_TAG } from "@/lib/audio";
import { newElementAudioSchema } from "@/lib/element-schemas";
import type { ElementKind } from "@/lib/elements";
import { isUploadedBlobUrl } from "@/lib/image-uploads";
import { AUDIO_ONLY_ON_AUDIO_ELEMENTS, NOT_THIS_STORYS_AUDIO } from "@/lib/messages";

/** tags @> '{audio}', the predicate attachment_uses_one_audio_idx is built on, as useIsCover is for covers. */
const useIsAudio = sql<boolean>`${attachmentUses.tags} @> array[${AUDIO_TAG}]::text[]`;

/**
 * The address of the element's audio file, or null when it has none or the
 * file is not READY: its ELEMENT use tagged AUDIO_TAG. `elementSource` is the
 * element's table alias, as elementCover takes, named as an identifier so a
 * bare id_element in the subquery is not its own.
 */
export function elementAudioUrl(elementSource: string): SQL<string | null> {
  return sql<string | null>`(
    select vu.url
    from v_attachment_uses vu
    where vu.kind = 'ELEMENT'
      and vu.external_id = ${sql.identifier(elementSource)}.${sql.identifier("id_element")}
      and vu.status = 'READY'
      and vu.tags @> array[${AUDIO_TAG}]::text[]
    limit 1
  )`;
}

/**
 * elementAudioUrl for a list of one kind of element, as the library's
 * lists read it (sa_listStoryElements, sa_listSceneLibraryElements): the
 * address for the Audio kind, and a plain null for any other, so a list of
 * people does not run the subquery once a row for nothing.
 */
export function listedAudioUrl(elementSource: string, kind: ElementKind): SQL<string | null> {
  return kind === "AUDIO" ? elementAudioUrl(elementSource) : sql<string | null>`null`;
}

/** What changing an element's audio needs of the caller's transaction: its uses, and its links' playback. */
type AudioExecutor = Executor & Pick<typeof db, "select">;

/** The file the element plays now, in the caller's transaction: its ELEMENT use tagged audio, or null. */
async function elementAudioId(tx: AudioExecutor, idElement: number): Promise<number | null> {
  const [use] = await tx
    .select({ idAttachment: attachmentUses.idAttachment })
    .from(attachmentUses)
    .where(
      and(eq(attachmentUses.kind, "ELEMENT"), eq(attachmentUses.idExternal, idElement), useIsAudio),
    )
    .limit(1);
  return use?.idAttachment ?? null;
}

/**
 * Gives the element this file as its audio, taking the tag off any other, in
 * the caller's transaction. An element's audio is the one file it plays, so
 * the use the tag comes off goes too rather than staying behind as a bare use
 * that would be listed among the element's pictures; the file stays the
 * story's. The old one goes first, since attachment_uses_one_audio_idx
 * refuses two at once. Whether the file is the story's, READY and an upload
 * of ours that is audio, and the element an audio element, is the caller's
 * to have checked.
 *
 * Answers whether the element plays another file than it did. When it does,
 * its links are stopped at the start (stopElementAudio), in the same
 * transaction, since what they saved was of the old file; telling the
 * players' tables is the caller's.
 */
export async function setElementAudio(
  tx: AudioExecutor,
  idElement: number,
  idAttachment: number,
  userId: string,
): Promise<boolean> {
  const before = await elementAudioId(tx, idElement);
  await clearElementAudio(tx, idElement, idAttachment);
  await tx
    .insert(attachmentUses)
    .values({
      idAttachment,
      kind: "ELEMENT",
      idExternal: idElement,
      tags: [AUDIO_TAG],
      idCreatedByUser: userId,
      idUpdatedByUser: userId,
    })
    .onConflictDoUpdate({
      target: [attachmentUses.idAttachment, attachmentUses.kind, attachmentUses.idExternal],
      set: {
        tags: sql`case when ${useIsAudio} then ${attachmentUses.tags} else array_append(${attachmentUses.tags}, ${AUDIO_TAG}) end`,
        idUpdatedByUser: userId,
      },
    });
  const changed = before !== idAttachment;
  if (changed) await stopElementAudio(tx, idElement);
  return changed;
}

/**
 * Takes the element's audio away, but for the file `except`, when one is
 * named, and answers whether it took one. Taken away altogether (no
 * `except`), the element's links are stopped at the start of the file they
 * had (stopElementAudio), for setElementAudio's reason; with an `except`,
 * setElementAudio is giving it that file and stops them itself.
 */
export async function clearElementAudio(
  tx: AudioExecutor,
  idElement: number,
  except?: number,
): Promise<boolean> {
  const taken = await tx
    .delete(attachmentUses)
    .where(
      and(
        eq(attachmentUses.kind, "ELEMENT"),
        eq(attachmentUses.idExternal, idElement),
        useIsAudio,
        except === undefined ? undefined : ne(attachmentUses.idAttachment, except),
      ),
    )
    .returning({ idAttachment: attachmentUses.idAttachment });
  if (taken.length > 0 && except === undefined) await stopElementAudio(tx, idElement);
  return taken.length > 0;
}

/**
 * Whether a file is one of the story's finished audio files: what an
 * element's audio is chosen from, as storyPictureUrl answers for a picture.
 * id_story on attachments is the story that owns the file, whichever of its
 * parts use it, so this covers the story's pool whole. Only an upload to our
 * own store counts (isUploadedAudio): an address typed in is one of the
 * caller's choosing, which every player's table would fetch.
 */
export async function isStoryAudio(idStory: number, idAttachment: number): Promise<boolean> {
  const [row] = await db
    .select({ url: attachments.url, isUploaded: attachments.isUploaded })
    .from(attachments)
    .where(
      and(
        eq(attachments.idAttachment, idAttachment),
        eq(attachments.idStory, idStory),
        eq(attachments.status, "READY"),
        inArray(attachments.contentType, [...ALLOWED_AUDIO_TYPES]),
      ),
    )
    .limit(1);
  return row !== undefined && isUploadedAudio(row);
}

/**
 * Whether an audio row is a file uploaded to our own store, the one kind of
 * audio the app plays: is_uploaded, and an address on the store's host. The
 * design leaves typed links to audio elsewhere out, and every players' table
 * fetches the address an element plays.
 */
export function isUploadedAudio(row: { url: string | null; isUploaded: boolean | null }): boolean {
  return row.isUploaded === true && row.url !== null && isUploadedBlobUrl(row.url);
}

/**
 * The audio file a create form sent for the element it is making
 * (newElementAudioSchema), checked before anything is written: none, or one
 * of the story's finished audio files for an element of the Audio kind. The
 * story's own, since the form's field uploads into the story's pool as the
 * new-element form's pictures do; the action that makes the element gives it
 * the file in its transaction (setElementAudio). Shared by the board's
 * create and the run table's, which are two actions modules.
 */
export async function newElementAudio(
  idStory: number,
  kind: ElementKind,
  input: unknown,
): Promise<{ ok: true; idAttachment: number | null } | { ok: false; error: string }> {
  const parsed = newElementAudioSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: NOT_THIS_STORYS_AUDIO };
  const idAttachment = parsed.data.idAudioAttachment;
  if (idAttachment === null) return { ok: true, idAttachment: null };
  if (kind !== "AUDIO") return { ok: false, error: AUDIO_ONLY_ON_AUDIO_ELEMENTS };
  if (!(await isStoryAudio(idStory, idAttachment))) {
    return { ok: false, error: NOT_THIS_STORYS_AUDIO };
  }
  return { ok: true, idAttachment };
}
