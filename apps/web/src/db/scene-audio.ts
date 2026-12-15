import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { db } from "./index";
import { sceneElements, storyScenes } from "./schema";
import { audioPositionAt, readPlaybackInfo, type PlaybackInfo } from "@/lib/audio";

// The writes that stop a story's saved sound without the storyteller
// pressing pause: the session being played suspended or ended, or a session
// started or resumed (pauseStoryAudio), the table moving off a scene
// (pauseSceneAudio), an element that stops being Audio (pauseElementAudio),
// and an element whose file or mode changes (stopElementAudio). Each writes
// the links it finds playing as paused, inside the caller's transaction, and
// answers the links it wrote. What the players' tables are told is the
// caller's to say: a scene the table has left, or a session no longer being
// played, has no table to tell. The run screen's own controls write through
// sa_setSceneElementAudio (components/scene-elements/actions.ts). Here
// rather than in an actions module, since several of them pause.

/** What a pause needs of the caller's transaction: to read the playing links and write them back. */
export type Executor = Pick<typeof db, "select" | "update">;

/** What a stop makes of a link's stored playback: the playback to write, or null to leave the link as it is. */
type Stop = (info: PlaybackInfo, nowMs: number) => PlaybackInfo | null;

/**
 * Writes what `stop` makes of every link `where` names. Worked out per row
 * in TypeScript from the stored object read through readPlaybackInfo, as
 * sa_setSceneElementAudio writes it, so the keys a stop does not change are
 * written back as they were. The rows are read FOR UPDATE, in id order so
 * two stops at once take their locks in the same order, and a play from the
 * run screen at the same moment waits for this one rather than writing over
 * it.
 */
async function stopLinks(tx: Executor, where: SQL, stop: Stop): Promise<number[]> {
  const rows = await tx
    .select({
      idSceneElement: sceneElements.idSceneElement,
      playbackInfo: sceneElements.playbackInfo,
    })
    .from(sceneElements)
    .where(where)
    .orderBy(sceneElements.idSceneElement)
    .for("update");
  const nowMs = Date.now();
  const written: number[] = [];
  for (const row of rows) {
    const next = stop(readPlaybackInfo(row.playbackInfo), nowMs);
    if (next === null) continue;
    await tx
      .update(sceneElements)
      .set({ playbackInfo: next })
      .where(eq(sceneElements.idSceneElement, row.idSceneElement));
    written.push(row.idSceneElement);
  }
  return written;
}

/**
 * A playing link paused where it now stands: its saved position plus the
 * time since it started (audioPositionAt), not wrapped by the track's
 * length, which only a table knows. A link that is not playing is left
 * untouched, as is one whose startedAt is not a time, which every table
 * reads as not playing already.
 */
const pausedWhereItStands: Stop = (info, nowMs) => {
  const stood = audioPositionAt(info, nowMs, null);
  return stood.playing ? { ...info, startedAt: null, position: stood.position } : null;
};

/** Only the links saved as playing are read for a pause; the rest have nothing to pause. */
const savedPlaying = sql`${sceneElements.playbackInfo} ->> 'startedAt' is not null`;

/** Writes every link `where` names that is playing as paused where it now stands. */
function pauseLinks(tx: Executor, where: SQL): Promise<number[]> {
  return stopLinks(tx, and(where, savedPlaying)!, pausedWhereItStands);
}

/** Writes every playing link of the scene as paused where it now stands. Returns the links it paused. */
export async function pauseSceneAudio(tx: Executor, idStoryScene: number): Promise<number[]> {
  return pauseLinks(tx, eq(sceneElements.idStoryScene, idStoryScene));
}

/** Writes every playing link of the story's scenes as paused where it now stands. Returns the links it paused. */
export async function pauseStoryAudio(tx: Executor, idStory: number): Promise<number[]> {
  const scenesOfStory = tx
    .select({ idStoryScene: storyScenes.idStoryScene })
    .from(storyScenes)
    .where(eq(storyScenes.idStory, idStory));
  return pauseLinks(tx, inArray(sceneElements.idStoryScene, scenesOfStory));
}

/**
 * Writes every playing link of the element, in any scene, as paused where it
 * now stands. Returns the links it paused. For an element that stops being
 * Audio: no table plays it any more, and one changed back must not start
 * again on its own.
 */
export async function pauseElementAudio(tx: Executor, idElement: number): Promise<number[]> {
  return pauseLinks(tx, eq(sceneElements.idElement, idElement));
}

/**
 * How an edit of an element stops the sound its links saved: `pause`, for
 * an Audio element that becomes another kind, its links paused where they
 * stand (pauseElementAudio), so one changed back does not start again by
 * itself; `rewind`, for one that stays Audio but changes between Effect and
 * Background, its links stopped at the start (stopElementAudio), since an
 * effect's playing is never saved and background's is, so what one mode
 * saved means nothing to the other; null for any other edit, which leaves
 * the sound alone. `after` is the element as the edit writes it
 * (elementColumns), whose mode is null for any kind but Audio.
 */
export type SoundStop = "pause" | "rewind" | null;

export function soundStopOnEdit(
  before: { kind: string; audioMode: string | null },
  after: { kind: string; audioMode: string | null },
): SoundStop {
  if (before.kind !== "AUDIO") return null;
  if (after.kind !== "AUDIO") return "pause";
  return before.audioMode === after.audioMode ? null : "rewind";
}

/**
 * Writes the stop soundStopOnEdit chose, in the caller's transaction. The
 * players' tables are the caller's to tell (publishElementAudioGone) for any
 * stop but null.
 */
export async function stopSound(tx: Executor, idElement: number, stop: SoundStop): Promise<void> {
  if (stop === "pause") await pauseElementAudio(tx, idElement);
  else if (stop === "rewind") await stopElementAudio(tx, idElement);
}

/**
 * Writes every link of the element, in any scene, as stopped at the start of
 * its file, its loop, volume and Play for players kept. Returns the links it
 * wrote. For an element whose file changes or goes, or that changes between
 * Effect and Background: what a link saved (when it started, how far in it
 * was) is of the sound it had, and kept for the new one it would start that
 * part way through at every players' table, or play an effect by the rules
 * of background. A link already stopped at the start is left untouched.
 */
export async function stopElementAudio(tx: Executor, idElement: number): Promise<number[]> {
  return stopLinks(
    tx,
    and(eq(sceneElements.idElement, idElement), isNotNull(sceneElements.playbackInfo))!,
    (info) =>
      info.startedAt === null && info.position === 0
        ? null
        : { ...info, startedAt: null, position: 0 },
  );
}
