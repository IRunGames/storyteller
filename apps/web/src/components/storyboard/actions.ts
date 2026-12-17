"use server";

import { and, desc, eq, ne, sql } from "drizzle-orm";
import { idSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { attachmentOrFirstUrl } from "@/db/attachment-url";
import { sceneItems } from "@/db/scene-items";
import { listStatusOptions } from "@/db/status-options";
import { storyAccess } from "@/db/story-access";
import { band, card, openBoard, sceneRows, sessionColumns } from "@/db/storyboard";
import { requireUser } from "@/lib/authorize";
import type { PlayScene } from "@/lib/play-scene";
import { toPublicElement, toPublicSceneElement } from "@/lib/realtime/events";
import { SCENE_ELEMENT_HIDDEN } from "@/lib/scene-elements";
import { SCENE_KIND_INTRO } from "@/lib/scenes";
import { SCENE_LOCKED_STATUS, SESSION_DONE_STATUS } from "@/lib/status";
import type { IntroRecap } from "@/lib/storyboard";

const { stories, storyScenes, storySessions, vStoryScenes, vStorySessions } = schema;

/**
 * Whether the caller is a guest the story's table does not seat. A guest
 * reaches these reads through requireUser() only so the display table can
 * show them the recap of the story they joined, so they read as a player
 * there and nowhere else; a public story's reading, which storyAccess gives
 * anyone signed in, stays an account's.
 */
function guestOffTheTable(user: { isAnonymous: boolean }, atTheTable: boolean): boolean {
  return user.isAnonymous && !atTheTable;
}

/**
 * The recap an intro scene shows above its stacks (IntroRecap in
 * lib/storyboard.ts): the session opened just before the intro's own, by
 * the order v_story_sessions numbers them in, with its scenes as the
 * storyboard's cards in the storyboard's order. Null when the caller may not
 * read the story (openBoard), and for a scene that is not this story's or
 * not an intro.
 *
 * Who sees what is the storyboard's rule, read through the storyboard's own
 * helpers so it is written once: the storyteller gets the previous session
 * whatever its status, with every scene attached to it; anyone else gets it
 * only once it is done, with only its completed scenes (sceneRows), and the
 * table's notes, lingering questions and link only at the table, not as a
 * reader of a public story. A previous session not yet done is no session at
 * all for them, never an earlier done one in its place, since the recap is
 * of the sitting just before. Intro scenes are left out of the cards: the
 * recap shows what was played, not the recap before it.
 *
 * `asPlayers` is the display table's: the storyteller may put it on a
 * screen the players look at, so with it the storyteller is answered
 * exactly as a seated player is (a done session's completed scenes, the
 * table's notes and link kept, isStoryteller false). It only ever narrows:
 * anyone else is answered as without it.
 *
 * Gated by requireUser() so the display table can call it for a guest
 * seated at the story, whom storyAccess answers as a player. A guest is
 * held to that story as the display table's own reads hold them
 * (loadPlayStory in components/play/actions.ts): the public reading an
 * account has of any public story is not theirs (guestOffTheTable).
 */
export async function sa_getIntroRecap(
  idStory: number,
  idStoryScene: number,
  options?: { asPlayers?: boolean },
): Promise<IntroRecap | null> {
  const user = await requireUser();
  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return null;
  const opened = await openBoard(user.id, idStory);
  if (!opened || guestOffTheTable(user, opened.atTheTable)) return null;
  // The storyteller is at the table, so a player's reading of it is the
  // board with the storyteller's widening taken off; atTheTable stays.
  const board =
    opened.isStoryteller && options?.asPlayers === true
      ? { ...opened, isStoryteller: false }
      : opened;

  const [intro] = await db
    .select({ kind: storyScenes.kind, idStorySession: storyScenes.idStorySession })
    .from(storyScenes)
    .where(and(eq(storyScenes.idStoryScene, id.data), eq(storyScenes.idStory, board.story.idStory)))
    .limit(1);
  if (!intro || intro.kind !== SCENE_KIND_INTRO) return null;
  const none: IntroRecap = {
    isStoryteller: board.isStoryteller,
    session: null,
    sceneStatusOptions: [],
  };
  if (intro.idStorySession === null) return none;

  // The link is read off the table: the view does not carry it to Drizzle.
  const [previous] = await db
    .select({ ...sessionColumns, link: storySessions.link })
    .from(vStorySessions)
    .innerJoin(storySessions, eq(storySessions.idStorySession, vStorySessions.idStorySession))
    .where(
      and(
        eq(vStorySessions.idStory, board.story.idStory),
        sql`(${vStorySessions.createdAt}, ${vStorySessions.idStorySession}) < (
          select s.created_at, s.id_story_session from story_sessions s
          where s.id_story_session = ${intro.idStorySession})`,
      ),
    )
    .orderBy(desc(vStorySessions.createdAt), desc(vStorySessions.idStorySession))
    .limit(1);
  if (!previous) return none;
  if (!board.isStoryteller && previous.status !== SESSION_DONE_STATUS) return none;

  const scenes = await sceneRows(
    board,
    and(
      eq(vStoryScenes.idStorySession, previous.idStorySession),
      ne(vStoryScenes.kind, SCENE_KIND_INTRO),
    ),
  );
  return {
    isStoryteller: board.isStoryteller,
    session: {
      ...band(
        board,
        previous,
        scenes.map((scene) => card(board, scene)),
      ),
      link: board.atTheTable ? previous.link : null,
    },
    // The db reader, not sa_listStatusOptions: that action is an account's,
    // and the display table asks this for a guest too.
    sceneStatusOptions: await listStatusOptions("story_scenes"),
  };
}

/**
 * One scene of the board as the players' table would show it, for the
 * card's Elements: its text, its stacks and cover, and its elements with
 * hidden ones left out and each description kept back where its link keeps
 * it back, exactly as sa_getScenePreview reads one. The session is left
 * null, as there: this is the scene, not a sitting. The cover is the card's
 * picture (attachmentOrFirstUrl), so the dialog opens on what the card
 * showed.
 *
 * Who may look follows sa_getStoryboard: the storyteller at any scene of
 * theirs; a player of the story, or anyone signed in when it is public,
 * only at a completed scene of a done sitting. Null otherwise, and for an
 * id that names nothing. The scene's notes are the table's, written there
 * by the players (sa_setPlaySceneText), so a public reader gets the
 * description without them, as they get a session's.
 *
 * Gated by requireUser() because a recap card on the display table opens
 * its Elements here: a guest seated at the story is a player to storyAccess
 * and reads as one, and is refused a public story's scene, as
 * sa_getIntroRecap refuses them (guestOffTheTable).
 */
export async function sa_getStoryboardScene(idStoryScene: number): Promise<PlayScene | null> {
  const user = await requireUser();
  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return null;

  const [row] = await db
    .select({
      idStory: stories.idStory,
      idCreatedByUser: stories.idCreatedByUser,
      isPublic: stories.isPublic,
      isLookingForPlayers: stories.isLookingForPlayers,
      isActive: stories.isActive,
      idStoryScene: storyScenes.idStoryScene,
      title: storyScenes.sceneTitle,
      status: storyScenes.status,
      tags: storyScenes.tags,
      coverUrl: attachmentOrFirstUrl("STORY_SCENE", "story_scenes", "id_story_scene"),
      description: storyScenes.sceneDescription,
      notes: storyScenes.notes,
      sessionStatus: storySessions.status,
    })
    .from(storyScenes)
    .innerJoin(stories, eq(stories.idStory, storyScenes.idStory))
    .leftJoin(storySessions, eq(storySessions.idStorySession, storyScenes.idStorySession))
    .where(eq(storyScenes.idStoryScene, id.data))
    .limit(1);
  if (!row) return null;

  const access = await storyAccess(user.id, row);
  if (access === null) return null;
  const atTheTable = access !== "public";
  if (guestOffTheTable(user, atTheTable)) return null;
  if (
    access !== "storyteller" &&
    (row.status !== SCENE_LOCKED_STATUS || row.sessionStatus !== SESSION_DONE_STATUS)
  ) {
    return null;
  }

  // The scene as it was played, for the storyteller too: a hidden element
  // was never shown at the table, so the board does not show it either.
  // Whether a picture has fog on it is for the storyteller's full-size
  // preview alone, so the players and the public are not given it.
  const isStoryteller = access === "storyteller";
  const items = await sceneItems(row.idStory, row.idStoryScene, [SCENE_ELEMENT_HIDDEN], {
    fogActive: isStoryteller,
  });
  return {
    idStorySession: null,
    scene: {
      idStoryScene: row.idStoryScene,
      title: row.title,
      status: row.status,
      text: { description: row.description, notes: atTheTable ? row.notes : null },
    },
    tags: row.tags,
    coverUrl: row.coverUrl,
    items: items.map((item) => ({
      element: toPublicElement(
        item.element,
        item.imageUrl,
        item.link.showInfo,
        item.fogCovered,
        isStoryteller && item.fogActive,
      ),
      // The board shows the scene as it was set, not how hurt anything got
      // in it, so it gives no health drop.
      sceneElement: toPublicSceneElement(item.link, null),
    })),
    // The board is read, not played, so it sounds nothing.
    hiddenAudio: [],
  };
}
