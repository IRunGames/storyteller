import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { idSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { attachmentOrFirstUrl, attachmentUrl } from "@/db/attachment-url";
import { storyAccess } from "@/db/story-access";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import type { SceneKind } from "@/lib/scenes";
import type { StoryboardScene, StoryboardSession } from "@/lib/storyboard";

const { stories, storyScenes, vStoryScenes, vStorySessions } = schema;

/**
 * The story and what the caller may see of it, or null when there is no
 * such story or the caller may not read it: the storyteller and the story's
 * players may, and anyone signed in when the story is public
 * (db/story-access.ts), the two failures one answer so a stranger learns
 * nothing from the difference. Every read of the board, the storyboard
 * page's and an intro scene's recap (components/storyboard/actions.ts),
 * opens it this way before reading any of it, so the helpers below are
 * handed what the caller may see.
 */
export async function openBoard(userId: string, idStory: number) {
  const id = idSchema.safeParse(idStory);
  if (!id.success) return null;

  const [story] = await db
    .select({
      idStory: stories.idStory,
      title: stories.title,
      idCreatedByUser: stories.idCreatedByUser,
      isPublic: stories.isPublic,
      isLookingForPlayers: stories.isLookingForPlayers,
      isActive: stories.isActive,
      imageUrl: attachmentUrl("STORY", "stories", "id_story"),
    })
    .from(stories)
    .where(eq(stories.idStory, id.data))
    .limit(1);
  if (!story) return null;

  const access = await storyAccess(userId, story);
  if (access === null) return null;
  return {
    story,
    isStoryteller: access === "storyteller",
    // The notes and lingering questions are the table's, the storyteller's
    // and the players', and not a public reader's, as on the session page.
    atTheTable: access !== "public",
  };
}

export type Board = NonNullable<Awaited<ReturnType<typeof openBoard>>>;

/**
 * The scenes of the board that match `where`, in play order: the finished
 * scenes by their number, then the ones started but not finished by when
 * they went into play, then the ones never run, which have neither. The id
 * last so the order is the same on every load. The storyteller sees every
 * scene; anyone else only the completed ones.
 */
export function sceneRows(board: Board, where: SQL | undefined, offset = 0, limit?: number) {
  const query = db
    .select({
      idStoryScene: sql<number>`${vStoryScenes.idStoryScene}`,
      idStorySession: vStoryScenes.idStorySession,
      title: sql<string>`${vStoryScenes.sceneTitle}`,
      description: vStoryScenes.sceneDescription,
      notes: storyScenes.notes,
      status: sql<string>`${vStoryScenes.status}`,
      kind: vStoryScenes.kind,
      imageUrl: attachmentOrFirstUrl("STORY_SCENE", "v_story_scenes", "id_story_scene"),
      sceneNumber: vStoryScenes.sceneNumber,
      length: vStoryScenes.length,
    })
    .from(vStoryScenes)
    // The view was built from the scenes table before it had notes, so
    // they come from the table itself.
    .innerJoin(storyScenes, eq(storyScenes.idStoryScene, vStoryScenes.idStoryScene))
    .where(
      and(
        eq(vStoryScenes.idStory, board.story.idStory),
        board.isStoryteller ? undefined : eq(vStoryScenes.status, SCENE_LOCKED_STATUS),
        where,
      ),
    )
    .orderBy(
      sql`${vStoryScenes.sceneNumber} asc nulls last`,
      sql`${vStoryScenes.activeAt} asc nulls last`,
      asc(vStoryScenes.idStoryScene),
    )
    .offset(offset);
  return limit === undefined ? query : query.limit(limit);
}

/**
 * A sitting's own columns as the board shows it, off v_story_sessions, for a
 * select that adds what else it needs; band() turns a row into the sitting.
 */
export const sessionColumns = {
  idStorySession: sql<number>`${vStorySessions.idStorySession}`,
  number: sql<number>`${vStorySessions.sessionNumber}`.mapWith(Number),
  title: vStorySessions.title,
  status: sql<string>`${vStorySessions.status}`,
  // created_at is nullable in the schema because every audit column
  // is, but the database always stamps it; the type wants a Date.
  startedAt: sql<Date>`${vStorySessions.createdAt}`.mapWith(vStorySessions.createdAt),
  summary: vStorySessions.summary,
  notes: vStorySessions.notes,
  lingeringQuestions: vStorySessions.lingeringQuestions,
};

/** A sitting as sessionColumns reads it, before its scenes are added. */
export type SessionRow = Omit<StoryboardSession, "scenes">;

/**
 * One sitting as the board gives it to this reader, with the cards played
 * in it. The notes and lingering questions are the table's, so they are
 * kept from a reader of a public story here, once, for the storyboard and
 * the recap alike. Each field is named rather than the row spread, so a
 * column a caller selects beside these is never passed on unchecked.
 */
export function band(board: Board, row: SessionRow, scenes: StoryboardScene[]): StoryboardSession {
  return {
    idStorySession: row.idStorySession,
    number: row.number,
    title: row.title,
    status: row.status,
    startedAt: row.startedAt,
    summary: row.summary,
    notes: board.atTheTable ? row.notes : null,
    lingeringQuestions: board.atTheTable ? row.lingeringQuestions : null,
    scenes,
  };
}

export function card(
  board: Board,
  scene: Awaited<ReturnType<typeof sceneRows>>[number],
): StoryboardScene {
  return {
    idStoryScene: scene.idStoryScene,
    title: scene.title,
    description: scene.description,
    // The scene's notes are the table's too, as sa_getStoryboardScene keeps them.
    notes: board.atTheTable ? scene.notes : null,
    status: scene.status,
    // The view's column is untyped, but the table's story_scenes_kind enum
    // holds it to SceneKind.
    kind: scene.kind as SceneKind,
    imageUrl: scene.imageUrl,
    sceneNumber: scene.sceneNumber,
    length: scene.length,
  };
}
