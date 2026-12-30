"use server";

import { and, desc, eq, ilike, ne, notExists, sql } from "drizzle-orm";
import { idSchema, searchSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { linkBetween, linkedScenes, orderedPair } from "@/db/scene-links";
import { ownedScene } from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import { likeContains } from "@/lib/filter-text";
import { LINK_NEEDS_OPEN_SCENE, NOT_THIS_STORY, SCENE_LINKS_ITSELF } from "@/lib/messages";
import type { RunScene } from "@/lib/run";
import type { SceneKind } from "@/lib/scenes";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { sessionHeadingOf } from "@/lib/stories";

const { storySceneLinks, vStoryScenes } = schema;

// The links between a story's scenes, for the Linked scenes dropdown beside
// a scene's title on the scene builder and the run page: the list, the
// scenes that can still be added to it, and adding and removing one. Every
// action starts with requireAccount() and holds each scene it is given to
// the story the caller names and tells (ownedScene), which is also what
// keeps a link's two scenes in one story. A complete scene's lock is set
// aside throughout: a link says how scenes relate, and is no part of what a
// scene holds, so a finished scene can still gain or lose one. Moving the
// table along a link is the run table's (sa_transitionRunScene).

// How many scenes the link popover offers for one search.
const LINKABLE_LIST_SIZE = 20;

/**
 * The scene's id once it is known to be a scene of this story that the
 * caller tells, complete or not; null otherwise.
 */
async function sceneOf(userId: string, idStory: number, idStoryScene: number) {
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return null;
  const owned = await ownedScene(userId, scene.data, { idStory: story.data, allowLocked: true });
  return owned.ok ? owned.scene : null;
}

/**
 * The scenes linked to this one, by title. Nothing for a scene that is not
 * this story's or a caller who is not its storyteller.
 */
export async function sa_listLinkedScenes(
  idStory: number,
  idStoryScene: number,
): Promise<RunScene[]> {
  const user = await requireAccount();
  const scene = await sceneOf(user.id, idStory, idStoryScene);
  if (scene === null) return [];
  return linkedScenes(scene.idStoryScene);
}

/**
 * The scenes the link popover offers for what was typed: the story's scenes
 * that are not complete, are not this scene and are not linked to it
 * already, matched as the builder's scene selector matches
 * (v_story_scenes.search_text). The unplayed come first, then each sitting's
 * scenes, the latest sitting first, as that selector orders them.
 *
 * Nothing for a scene that is not the caller's, nor for a search out of
 * bounds.
 */
export async function sa_searchLinkableScenes(
  idStory: number,
  idStoryScene: number,
  query: string,
): Promise<RunScene[]> {
  const user = await requireAccount();
  const parsed = searchSchema.safeParse(query);
  if (!parsed.success) return [];
  const scene = await sceneOf(user.id, idStory, idStoryScene);
  if (scene === null) return [];

  const needle = parsed.data.trim();
  const here = scene.idStoryScene;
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
    .from(vStoryScenes)
    .where(
      and(
        eq(vStoryScenes.idStory, scene.idStory),
        ne(vStoryScenes.status, SCENE_LOCKED_STATUS),
        ne(vStoryScenes.idStoryScene, here),
        // The pair is stored lower id first, so the row that would link the
        // two is looked for in that order.
        notExists(
          db
            .select({ one: sql`1` })
            .from(storySceneLinks)
            .where(
              and(
                sql`${storySceneLinks.idStorySceneA} = least(${vStoryScenes.idStoryScene}, ${here})`,
                sql`${storySceneLinks.idStorySceneB} = greatest(${vStoryScenes.idStoryScene}, ${here})`,
              ),
            ),
        ),
        needle === "" ? undefined : ilike(vStoryScenes.searchText, likeContains(needle)),
      ),
    )
    .orderBy(
      sql`${vStoryScenes.sessionNumber} desc nulls first`,
      desc(vStoryScenes.updatedAt),
      desc(vStoryScenes.idStoryScene),
    )
    .limit(LINKABLE_LIST_SIZE);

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

/** The scene's links as they stand after the change, or why it was refused. */
export type SceneLinksResult = { ok: true; linked: RunScene[] } | { ok: false; error: string };

/**
 * Links another scene of the story to this one, and answers this scene's
 * list with it in. Linking a pair that is linked already changes nothing
 * and answers the same.
 *
 * Refused when either scene is not this story's or the caller is not its
 * storyteller, which are one answer; for a scene and itself; and for a
 * complete scene being added, since a link is made to a scene still to be
 * played.
 */
export async function sa_linkScenes(
  idStory: number,
  idStoryScene: number,
  idOtherScene: number,
): Promise<SceneLinksResult> {
  const user = await requireAccount();
  const scene = await sceneOf(user.id, idStory, idStoryScene);
  const other = await sceneOf(user.id, idStory, idOtherScene);
  if (scene === null || other === null) return { ok: false, error: NOT_THIS_STORY };
  if (scene.idStoryScene === other.idStoryScene) return { ok: false, error: SCENE_LINKS_ITSELF };
  if (other.status === SCENE_LOCKED_STATUS) return { ok: false, error: LINK_NEEDS_OPEN_SCENE };

  const { a, b } = orderedPair(scene.idStoryScene, other.idStoryScene);
  await db
    .insert(storySceneLinks)
    .values({
      idStorySceneA: a,
      idStorySceneB: b,
      idCreatedByUser: user.id,
      idUpdatedByUser: user.id,
    })
    // Two windows linking the same pair at once: the second finds it made.
    .onConflictDoNothing();
  return { ok: true, linked: await linkedScenes(scene.idStoryScene) };
}

/**
 * Removes the link between two scenes, and answers this scene's list
 * without it. The scenes themselves are untouched. The dropdown asks before
 * it calls this (DeleteButton), as every removal does. A pair that is not
 * linked answers the list as it stands.
 *
 * Refused when either scene is not this story's or the caller is not its
 * storyteller, which are one answer.
 */
export async function sa_unlinkScenes(
  idStory: number,
  idStoryScene: number,
  idOtherScene: number,
): Promise<SceneLinksResult> {
  const user = await requireAccount();
  const scene = await sceneOf(user.id, idStory, idStoryScene);
  const other = await sceneOf(user.id, idStory, idOtherScene);
  if (scene === null || other === null) return { ok: false, error: NOT_THIS_STORY };

  await db.delete(storySceneLinks).where(linkBetween(scene.idStoryScene, other.idStoryScene));
  return { ok: true, linked: await linkedScenes(scene.idStoryScene) };
}
