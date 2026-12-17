"use server";

import { and, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { idSchema, offsetSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { band, card, openBoard, sceneRows, sessionColumns, type Board } from "@/db/storyboard";
import { requireAccount } from "@/lib/authorize";
import { SESSION_DONE_STATUS } from "@/lib/status";
import {
  STORYBOARD_SESSIONS_PAGE,
  STORYBOARD_UNPLAYED_PAGE,
  type Storyboard,
  type StoryboardScenesPage,
  type StoryboardSessionCursor,
  type StoryboardSessionsPage,
} from "@/lib/storyboard";

const { vStoryScenes, vStorySessions } = schema;

const cursorSchema = z.object({ number: z.number().int(), idStorySession: idSchema });

/**
 * A page of the board's sittings with their scenes: the latest
 * STORYBOARD_SESSIONS_PAGE, or the ones before `before`, oldest first, and
 * whether there are earlier still. The storyteller sees every sitting;
 * anyone else only the done ones. Read latest first with one row over the
 * page to learn whether more exist, then turned round for the board.
 */
async function sessionsPage(
  board: Board,
  before: StoryboardSessionCursor | null,
): Promise<StoryboardSessionsPage> {
  const rows = await db
    .select(sessionColumns)
    .from(vStorySessions)
    .where(
      and(
        eq(vStorySessions.idStory, board.story.idStory),
        board.isStoryteller ? undefined : eq(vStorySessions.status, SESSION_DONE_STATUS),
        // Before the cursor in the opening order, which is what numbers the
        // sittings; the id orders two opened in one statement.
        before === null
          ? undefined
          : or(
              lt(vStorySessions.sessionNumber, before.number),
              and(
                eq(vStorySessions.sessionNumber, before.number),
                lt(vStorySessions.idStorySession, before.idStorySession),
              ),
            ),
      ),
    )
    .orderBy(desc(vStorySessions.sessionNumber), desc(vStorySessions.idStorySession))
    .limit(STORYBOARD_SESSIONS_PAGE + 1);
  const more = rows.length > STORYBOARD_SESSIONS_PAGE;
  const page = rows.slice(0, STORYBOARD_SESSIONS_PAGE).reverse();

  const scenes =
    page.length === 0
      ? []
      : await sceneRows(
          board,
          inArray(
            vStoryScenes.idStorySession,
            page.map((session) => session.idStorySession),
          ),
        );

  const sessions = page.map((session) =>
    band(
      board,
      session,
      scenes
        .filter((scene) => scene.idStorySession === session.idStorySession)
        .map((scene) => card(board, scene)),
    ),
  );
  return { sessions, more };
}

/**
 * A page of the scenes in no sitting yet, from `offset` in the grid's
 * order, and whether there are more after. The storyteller's alone: empty
 * for anyone else, since the grid is theirs. One row over the page to
 * learn whether more exist.
 */
async function unplayedPage(board: Board, offset: number): Promise<StoryboardScenesPage> {
  if (!board.isStoryteller) return { scenes: [], more: false };
  const rows = await sceneRows(
    board,
    isNull(vStoryScenes.idStorySession),
    offset,
    STORYBOARD_UNPLAYED_PAGE + 1,
  );
  return {
    scenes: rows.slice(0, STORYBOARD_UNPLAYED_PAGE).map((scene) => card(board, scene)),
    more: rows.length > STORYBOARD_UNPLAYED_PAGE,
  };
}

/**
 * The story's storyboard (lib/storyboard.ts): its latest sittings oldest
 * first, each with the scenes played in it in play order, and for the
 * storyteller the first of the scenes in no sitting yet, with a word on
 * whether either has more (sa_getStoryboardSessions, sa_getStoryboardUnplayed
 * fetch them). Null when there is no such story or the caller may not read
 * it (openBoard).
 *
 * What each reader gets follows the rule sa_getStorySession keeps: the
 * storyteller sees every sitting and every scene, since the board is theirs;
 * anyone else sees only the done sittings, and in each only the completed
 * scenes, because until a sitting is done its scenes are prep the players
 * have not been shown, and a scene attached to a sitting but never run stays
 * prep after it.
 */
export async function sa_getStoryboard(idStory: number): Promise<Storyboard | null> {
  const user = await requireAccount();
  const board = await openBoard(user.id, idStory);
  if (!board) return null;

  const [latest, unplayed] = await Promise.all([sessionsPage(board, null), unplayedPage(board, 0)]);
  return {
    idStory: board.story.idStory,
    title: board.story.title,
    imageUrl: board.story.imageUrl,
    isStoryteller: board.isStoryteller,
    sessions: latest.sessions,
    moreSessions: latest.more,
    unplayed: unplayed.scenes,
    moreUnplayed: unplayed.more,
  };
}

/**
 * The STORYBOARD_SESSIONS_PAGE sittings before `before`, the oldest on the
 * board so far, for its More button; who sees which as sa_getStoryboard.
 * Null for a story the caller may not read, or a cursor that is not one.
 */
export async function sa_getStoryboardSessions(
  idStory: number,
  before: StoryboardSessionCursor,
): Promise<StoryboardSessionsPage | null> {
  const user = await requireAccount();
  const cursor = cursorSchema.safeParse(before);
  if (!cursor.success) return null;
  const board = await openBoard(user.id, idStory);
  if (!board) return null;
  return sessionsPage(board, cursor.data);
}

/**
 * The STORYBOARD_UNPLAYED_PAGE unplayed scenes from `offset`, how many the
 * grid holds so far, for its More button; the storyteller's alone, as
 * sa_getStoryboard. Null for a story the caller may not read, or an offset
 * that is not one.
 */
export async function sa_getStoryboardUnplayed(
  idStory: number,
  offset: number,
): Promise<StoryboardScenesPage | null> {
  const user = await requireAccount();
  const from = offsetSchema.safeParse(offset);
  if (!from.success) return null;
  const board = await openBoard(user.id, idStory);
  if (!board) return null;
  return unplayedPage(board, from.data);
}
