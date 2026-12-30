import { and, asc, eq, or, sql } from "drizzle-orm";
import { db } from "./index";
import { storySceneLinks, vStoryScenes } from "./schema";
import type { RunScene } from "@/lib/run";
import type { SceneKind } from "@/lib/scenes";
import { sessionHeadingOf } from "@/lib/stories";

// The links between a story's scenes (story_scene_links), read and ordered
// here because two actions modules need them: the Linked scenes dropdown's
// own (components/scene-links/actions.ts) and the run table's, which moves
// the table along one (sa_transitionRunScene). The callers check that the
// scenes are the caller's; nothing here reads the session.

/** Anything that can run a query: the pool, or the transaction a caller is already inside. */
type Executor = Pick<typeof db, "select">;

/**
 * A pair of scenes as story_scene_links stores it, the lower id first. A
 * link has no direction, so every read and write of one pair goes through
 * this and finds the same row whichever scene it started from.
 */
export function orderedPair(x: number, y: number): { a: number; b: number } {
  return x < y ? { a: x, b: y } : { a: y, b: x };
}

/** The condition that picks out the one row linking these two scenes. */
export function linkBetween(x: number, y: number) {
  const { a, b } = orderedPair(x, y);
  return and(eq(storySceneLinks.idStorySceneA, a), eq(storySceneLinks.idStorySceneB, b));
}

/** Whether the two scenes are linked. */
export async function areLinked(x: number, y: number, executor: Executor = db): Promise<boolean> {
  const [row] = await executor
    .select({ id: storySceneLinks.idStorySceneLink })
    .from(storySceneLinks)
    .where(linkBetween(x, y))
    .limit(1);
  return row !== undefined;
}

/**
 * The scenes linked to this one, each as the scene selectors list a scene:
 * its title, status, kind and the sitting it was played in. By title, then
 * id, so the list keeps its order as links come and go.
 */
export async function linkedScenes(idStoryScene: number): Promise<RunScene[]> {
  const rows = await db
    .select({
      idStoryScene: vStoryScenes.idStoryScene,
      title: vStoryScenes.sceneTitle,
      status: vStoryScenes.status,
      kind: vStoryScenes.kind,
      idStorySession: vStoryScenes.idStorySession,
      sessionNumber: vStoryScenes.sessionNumber,
      sessionTitle: vStoryScenes.sessionTitle,
    })
    .from(storySceneLinks)
    // The scene at the other end: whichever of the link's two columns does
    // not hold this scene.
    .innerJoin(
      vStoryScenes,
      sql`${vStoryScenes.idStoryScene} = case when ${storySceneLinks.idStorySceneA} = ${idStoryScene} then ${storySceneLinks.idStorySceneB} else ${storySceneLinks.idStorySceneA} end`,
    )
    .where(
      or(
        eq(storySceneLinks.idStorySceneA, idStoryScene),
        eq(storySceneLinks.idStorySceneB, idStoryScene),
      ),
    )
    .orderBy(asc(vStoryScenes.sceneTitle), asc(vStoryScenes.idStoryScene));

  return rows.map((row) => ({
    idStoryScene: row.idStoryScene!,
    title: row.title!,
    status: row.status!,
    // The view's column is untyped, but the table's story_scenes_kind enum
    // holds it to SceneKind.
    kind: row.kind as SceneKind,
    sessionHeading: sessionHeadingOf(row),
  }));
}
