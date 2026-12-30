"use server";

import { and, desc, eq, isNull, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { idSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { insertChat } from "@/db/chats";
import { areLinked } from "@/db/scene-links";
import { pauseSceneAudio } from "@/db/scene-audio";
import { spaceFor } from "@/db/scene-space";
import { copyableLinks, copySceneLinks } from "@/db/copy-scene-links";
import { createScene } from "@/db/scenes";
import { ownedScene, ownedStory, playingSession, shownSession } from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import { elementViewOf, sceneElementViewSchema, type ElementView } from "@/lib/element-view";
import { sceneEntryText } from "@/lib/chat";
import { isTransitionRefusal, isUniqueViolation } from "@/lib/db-errors";
import { formErrors } from "@/lib/forms";
import {
  CHANGE_FAILED,
  NOT_THIS_STORY,
  NO_SESSION_FOR_SCENE,
  NO_SUCH_STACK,
  SCENE_COMPLETE,
  SCENES_NOT_LINKED,
  SESSION_HAS_INTRO,
  SESSION_NOT_BEING_PLAYED,
  STATUS_REFUSED,
  TABLE_ON_ANOTHER_SCENE,
} from "@/lib/messages";
import type { PublicChat } from "@/lib/realtime/chat-events";
import { publishChat, publishLater } from "@/lib/realtime/publish";
import { publishSceneChanged } from "@/lib/realtime/publish-scene";
import {
  EMPTY_PLAY_SPACE,
  RUN_SCENES_LIST_SIZE,
  type RunPlaySpace,
  type RunScene,
} from "@/lib/run";
import { stackKey, withStackWide } from "@/lib/scene-elements";
import { runSceneSchema, sceneTextWithTitleSchema } from "@/lib/scene-schemas";
import {
  INTRO_SCENE_TITLE,
  SCENE_KIND_INTRO,
  type SceneKind,
  type SetSceneTextResult,
} from "@/lib/scenes";
import { sceneStacksSchema, stackWideSchema } from "@/lib/stack-schemas";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { sessionHeadingOf } from "@/lib/stories";

const { sceneElements, stories, storyScenes, storySessions, vStoryScenes } = schema;

// The storyteller's table and the scene it is on: opening the play space,
// choosing and making scenes, and writing up the scene itself (its text and
// its stacks). What is in the scene is components/scene-elements/actions.ts,
// the element library components/elements/actions.ts, the session's
// controls components/sessions/actions.ts, and the join link the run
// page's own actions.ts beside it. Every action here starts with
// requireAccount() and answers only the story's storyteller.

/** The executor inside db.transaction, for a helper that may run within a caller's transaction. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// The scene status a scene is in while it is being played. The table moves
// a scene to it when the storyteller chooses it; the workflow lets every
// status reach it.
const ACTIVE = "ACTIVE";

const EMPTY = EMPTY_PLAY_SPACE;

/**
 * The panel behind the scene's title: the scene's description and notes,
 * written as it is played, and the title too when the panel renames the
 * scene, as the storyboard's card does. A complete scene takes it all: the
 * notes on a scene are often written once it is done, and its name is
 * settled on the board where the whole story is read, so this is the one
 * panel that asks ownedScene to allow a locked scene. The tables' panels
 * send text alone and the name stays. The players' table hears the scene
 * changed and reads it afresh, the new title included.
 *
 * Refused for a scene that is not this story's or the caller is not its
 * storyteller; field errors come back for the form.
 */
export async function sa_setSceneText(
  idStory: number,
  idStoryScene: number,
  input: unknown,
): Promise<SetSceneTextResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, errors: { root: NOT_THIS_STORY } };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data, allowLocked: true });
  if (!owned.ok) return { ok: false, errors: { root: NOT_THIS_STORY } };

  const parsed = sceneTextWithTitleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };
  const { title } = parsed.data;
  const text = { description: parsed.data.description || null, notes: parsed.data.notes || null };

  await db
    .update(storyScenes)
    .set({
      ...(title === undefined ? {} : { sceneTitle: title }),
      sceneDescription: text.description,
      notes: text.notes,
      idUpdatedByUser: user.id,
    })
    .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.data)));
  publishLater(() => publishSceneChanged(story.data));
  return title === undefined ? { ok: true, text } : { ok: true, text, title };
}

// The scenes of the session already holding an intro, for putSessionOn.
const intros = alias(storyScenes, "intros");

/**
 * Makes a scene of the story the one the session is on: moves it to ACTIVE
 * unless it already is (the workflow stamps active_at as it does), records
 * this sitting as the one it was played in when it has none yet, and points
 * the session at it. A scene played in an earlier sitting keeps that one;
 * story_scenes.id_story_session is where it was first played.
 *
 * A COMPLETE scene is only looked at: the session points at it, so the
 * table shows it, but it stays complete and no sitting is recorded for it.
 *
 * The scene the session was on before is left as it was. Whether it is
 * finished is the storyteller's call, made on its own pill. Its sound is not
 * left playing, though: its playing background tracks are written as paused
 * where they stand (pauseSceneAudio), so none starts by itself when the
 * table comes back to it. Nothing is sent for them: the players' tables
 * drop every sound on a real move, and a scene no table is on is told
 * nothing (publishSceneElement).
 *
 * When the session really moves (it was on another scene, or on none), the
 * table chat gets its divider, "Entering <scene>", saved against the new
 * scene in the same transaction and answered for the caller to publish once
 * its own answer has gone. Null when the session was already on this scene,
 * so loading it again adds no second divider.
 *
 * Given a caller's transaction it runs inside it, so a scene made at the table
 * (sa_createRunScene) is inserted and moved onto as one write; on its own it
 * opens a transaction of its own.
 */
async function putSessionOn(
  userId: string,
  idStorySession: number,
  idStoryScene: number,
  tx?: Tx,
): Promise<PublicChat | null> {
  const body = async (tx: Tx): Promise<PublicChat | null> => {
    const [before] = await tx
      .select({ idStoryScene: storySessions.idStoryScene, idStory: storySessions.idStory })
      .from(storySessions)
      .where(eq(storySessions.idStorySession, idStorySession))
      .limit(1);
    const left = before?.idStoryScene ?? null;
    if (left !== null && left !== idStoryScene) await pauseSceneAudio(tx, left);
    await tx
      .update(storyScenes)
      .set({ status: ACTIVE, idUpdatedByUser: userId })
      .where(
        and(
          eq(storyScenes.idStoryScene, idStoryScene),
          notInArray(storyScenes.status, [ACTIVE, SCENE_LOCKED_STATUS]),
        ),
      );
    await tx
      .update(storyScenes)
      .set({ idStorySession, idUpdatedByUser: userId })
      .where(
        and(
          eq(storyScenes.idStoryScene, idStoryScene),
          isNull(storyScenes.idStorySession),
          ne(storyScenes.status, SCENE_LOCKED_STATUS),
          // A session holds one intro (story_scenes_one_intro_per_session), so
          // an orphaned intro joins the session only while it has none; the
          // check sits in this UPDATE so it holds inside the transaction.
          or(
            ne(storyScenes.kind, SCENE_KIND_INTRO),
            notExists(
              tx
                .select({ one: sql`1` })
                .from(intros)
                .where(
                  and(eq(intros.idStorySession, idStorySession), eq(intros.kind, SCENE_KIND_INTRO)),
                ),
            ),
          ),
        ),
      );
    await tx
      .update(storySessions)
      .set({ idStoryScene, idUpdatedByUser: userId })
      .where(eq(storySessions.idStorySession, idStorySession));

    if (!before || before.idStoryScene === idStoryScene) return null;
    const [scene] = await tx
      .select({ title: storyScenes.sceneTitle })
      .from(storyScenes)
      .where(eq(storyScenes.idStoryScene, idStoryScene))
      .limit(1);
    return insertChat(
      {
        idStory: before.idStory,
        idStoryScene,
        text: sceneEntryText(scene?.title ?? "a new scene"),
        isSystem: true,
        userId,
      },
      tx,
    );
  };
  return tx ? body(tx) : db.transaction(body);
}

/** The divider putSessionOn saved, sent to every table; nothing when there was none. */
function publishEntry(idStory: number, entry: PublicChat | null): void {
  if (entry) publishLater(() => publishChat(idStory, entry));
}

/**
 * What the storyteller's play space opens with: the scene the table is on,
 * its tags and cover, and the elements brought into it, so the storyteller
 * starts from what they prepared for this moment rather than an empty space.
 * Named for what it may do: opening the table can put the session on a
 * scene, which is a write, so it is not a plain get.
 *
 * The scene is the current session's id_story_scene, reached through the
 * story's pointer to that session, while the session is being played or
 * paused: a pause is a break at the table, which stays on its scene. A
 * finished session, or none, starts the space empty.
 *
 * A session being played on no scene is put on the story's ACTIVE scene, if
 * it has one, the way choosing it from the header would (putSessionOn), so a
 * table opened on a story with a scene in play lands on that scene rather
 * than on nothing. With more than one, the most recently touched is taken,
 * which is the first the header's selector lists. Without one the space
 * starts empty: nothing is made active behind the storyteller's back.
 *
 * Empty for anyone but the story's storyteller, as for a story that is not
 * there: the scene and its elements are their preparation.
 */
export async function sa_openRunPlaySpace(idStory: number): Promise<RunPlaySpace> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStory);
  if (!id.success) return EMPTY;

  // A paused session still shows the scene it was on, so a reload during
  // the break opens on it; see shownSession.
  const shown = await shownSession(user.id, id.data);
  if (shown === null) return EMPTY;
  const session = shown.idStorySession;

  if (shown.idStoryScene !== null) {
    // spaceFor holds the scene to this story, which nothing in the database
    // does for a session's scene.
    return spaceFor(id.data, shown.idStoryScene);
  }
  // Putting the session on the active scene below is a write, which a
  // paused session does not take.
  if (!shown.isPlaying) return EMPTY;

  const [active] = await db
    .select({ idStoryScene: storyScenes.idStoryScene })
    .from(storyScenes)
    .where(and(eq(storyScenes.idStory, id.data), eq(storyScenes.status, ACTIVE)))
    .orderBy(desc(storyScenes.updatedAt), desc(storyScenes.idStoryScene))
    .limit(1);
  if (!active) return EMPTY;

  const entry = await putSessionOn(user.id, session, active.idStoryScene);
  // The players' table follows the session's scene too; see
  // lib/realtime/publish-scene.ts.
  publishLater(() => publishSceneChanged(id.data));
  publishEntry(id.data, entry);
  return spaceFor(id.data, active.idStoryScene);
}

/**
 * The story's RUN_SCENES_LIST_SIZE most recently touched scenes, newest
 * first, for the header's scene selector. updated_at moves on every change,
 * a status included, so the scenes in play rise to the top. Nothing for
 * anyone but the storyteller.
 */
export async function sa_listRunScenes(idStory: number): Promise<RunScene[]> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStory);
  if (!id.success) return [];
  if ((await ownedStory(user.id, id.data)) === null) return [];

  // The view, for the sitting each scene was played in as the Timeline
  // numbers it, which the selector shows under the title.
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
    .where(eq(vStoryScenes.idStory, id.data))
    .orderBy(desc(vStoryScenes.updatedAt), desc(vStoryScenes.idStoryScene))
    .limit(RUN_SCENES_LIST_SIZE);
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

/**
 * One scene's play space for its edit page, where its elements are shown in
 * their stacks beside the form: the same space the table would load, read
 * as it stands. Unlike sa_loadRunScene it needs no session and moves
 * nothing, since editing a scene is preparation, not playing it.
 *
 * Empty for a scene that is not this story's or a caller who is not its
 * storyteller, which are one answer, as sa_openRunPlaySpace gives.
 */
export async function sa_getScenePlaySpace(
  idStory: number,
  idStoryScene: number,
): Promise<RunPlaySpace> {
  const user = await requireAccount();

  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return EMPTY;
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data, allowLocked: true });
  if (!owned.ok) return EMPTY;

  return spaceFor(story.data, scene.data);
}

export type LoadRunSceneResult = { ok: true; space: RunPlaySpace } | { ok: false; error: string };

/**
 * Puts the session on a scene the storyteller chose from the header, and
 * answers with the play space for it. A PENDING scene becomes ACTIVE, and
 * an ACTIVE or COMPLETE one is loaded as it is: a complete scene stays
 * complete, and the table shows it locked.
 *
 * Refused when the scene is not this story's or the caller is not its
 * storyteller, which are one answer, and when no session is being played,
 * since there is no table to put the scene on.
 */
export async function sa_loadRunScene(
  idStory: number,
  idStoryScene: number,
): Promise<LoadRunSceneResult> {
  const user = await requireAccount();

  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, error: NOT_THIS_STORY };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data, allowLocked: true });
  if (!owned.ok) return { ok: false, error: NOT_THIS_STORY };

  const session = await playingSession(user.id, story.data);
  if (session === null) return { ok: false, error: NO_SESSION_FOR_SCENE };

  const entry = await putSessionOn(user.id, session, scene.data);
  publishLater(() => publishSceneChanged(story.data));
  publishEntry(story.data, entry);
  return { ok: true, space: await spaceFor(story.data, scene.data) };
}

/**
 * Moves the table along a link, from the scene it is on to a scene linked
 * to it (the Linked scenes dropdown beside the scene's title): the scene
 * being left becomes COMPLETE and the session is put on the other, as
 * sa_loadRunScene puts it, so a PENDING one becomes ACTIVE and a COMPLETE
 * one is loaded as it is, locked. The two land together: a move the
 * workflow refuses leaves the scene being left as it was. A scene already
 * complete is left so.
 *
 * The sound of the scene being left is paused where it stands by the move
 * itself (putSessionOn), and the players' tables, told the scene changed,
 * read the new one afresh, so nothing more is said about the old one's
 * sound as completing a scene the table stays on must (sa_setRowStatus).
 *
 * Refused when either scene is not this story's or the caller is not its
 * storyteller, which are one answer; when the two are not linked; when no
 * session is being played; and when the session is not on the scene being
 * left, since the table moved in another window and the scene that would be
 * completed is not the one the storyteller was asked about.
 */
export async function sa_transitionRunScene(
  idStory: number,
  idFromScene: number,
  idToScene: number,
): Promise<LoadRunSceneResult> {
  const user = await requireAccount();

  const story = idSchema.safeParse(idStory);
  const from = idSchema.safeParse(idFromScene);
  const to = idSchema.safeParse(idToScene);
  if (!story.success || !from.success || !to.success) return { ok: false, error: NOT_THIS_STORY };
  const access = { idStory: story.data, allowLocked: true };
  const left = await ownedScene(user.id, from.data, access);
  const entered = await ownedScene(user.id, to.data, access);
  if (!left.ok || !entered.ok) return { ok: false, error: NOT_THIS_STORY };
  if (!(await areLinked(from.data, to.data))) return { ok: false, error: SCENES_NOT_LINKED };

  const session = await playingSession(user.id, story.data);
  if (session === null) return { ok: false, error: NO_SESSION_FOR_SCENE };

  let moved: { on: true; entry: PublicChat | null } | { on: false };
  try {
    moved = await db.transaction(async (tx) => {
      // Read inside the transaction, so the scene completed below is the
      // one the session is on when the move is made.
      const [before] = await tx
        .select({ idStoryScene: storySessions.idStoryScene })
        .from(storySessions)
        .where(eq(storySessions.idStorySession, session))
        .limit(1);
      if (before?.idStoryScene !== from.data) return { on: false as const };
      await tx
        .update(storyScenes)
        .set({ status: SCENE_LOCKED_STATUS, idUpdatedByUser: user.id })
        .where(
          and(eq(storyScenes.idStoryScene, from.data), ne(storyScenes.status, SCENE_LOCKED_STATUS)),
        );
      return { on: true as const, entry: await putSessionOn(user.id, session, to.data, tx) };
    });
  } catch (error) {
    // The transition trigger raises rather than returns, and what it says
    // names database internals; both writes are rolled back, so the table
    // is where it was.
    if (!isTransitionRefusal(error)) throw error;
    return { ok: false, error: STATUS_REFUSED };
  }
  if (!moved.on) return { ok: false, error: TABLE_ON_ANOTHER_SCENE };

  publishLater(() => publishSceneChanged(story.data));
  publishEntry(story.data, moved.entry);
  return { ok: true, space: await spaceFor(story.data, to.data) };
}

export type CreateRunSceneResult =
  { ok: true; space: RunPlaySpace } | { ok: false; errors: Record<string, string> };

/**
 * Writes a new scene from the header's Create new scene, in the session
 * being played, and puts the table on it at once, ACTIVE: a scene made at
 * the table is made to be played now. It is inserted with the workflow's
 * default and then moved, so the move stamps active_at as any other does.
 * With no session being played the scene is made all the same, in the
 * workflow's default and in no sitting, as the board's New scene makes one,
 * and the table shows it to be prepared; nothing is made active.
 *
 * Field errors come back for the form, and a story the caller does not tell
 * as `root`.
 */
export async function sa_createRunScene(
  idStory: number,
  input: unknown,
): Promise<CreateRunSceneResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success || (await ownedStory(user.id, id.data)) === null) {
    return { ok: false, errors: { root: NOT_THIS_STORY } };
  }

  const parsed = runSceneSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: formErrors(parsed.error) };
  }

  const session = await playingSession(user.id, id.data);

  // The insert and the move onto the scene land together: a move the
  // workflow trigger refuses leaves no scene behind that the table never
  // went to.
  const { idStoryScene, entry } = await db.transaction(async (tx) => {
    const idStoryScene = await createScene(
      {
        idStory: id.data,
        title: parsed.data.title,
        description: parsed.data.description,
        idStorySession: session,
        userId: user.id,
      },
      tx,
    );
    const entry = session !== null ? await putSessionOn(user.id, session, idStoryScene, tx) : null;
    return { idStoryScene, entry };
  });

  if (session !== null) {
    publishLater(() => publishSceneChanged(id.data));
    publishEntry(id.data, entry);
  }
  return { ok: true, space: await spaceFor(id.data, idStoryScene) };
}

/** The intro scene of a session, or null when it has none. */
async function introOf(idStorySession: number): Promise<number | null> {
  const [row] = await db
    .select({ idStoryScene: storyScenes.idStoryScene })
    .from(storyScenes)
    .where(
      and(eq(storyScenes.idStorySession, idStorySession), eq(storyScenes.kind, SCENE_KIND_INTRO)),
    )
    .limit(1);
  return row?.idStoryScene ?? null;
}

/**
 * The intro of the session played just before this one, in the order
 * v_story_sessions.session_number counts in (created_at, then the id), with
 * the number of links it has to copy. Null when that session has no intro or
 * the intro has no links.
 */
async function previousIntro(
  idStory: number,
  idStorySession: number,
): Promise<{ idStoryScene: number; elementCount: number } | null> {
  const [previous] = await db
    .select({ idStorySession: storySessions.idStorySession })
    .from(storySessions)
    .where(
      and(
        eq(storySessions.idStory, idStory),
        sql`(${storySessions.createdAt}, ${storySessions.idStorySession}) < (
          select s.created_at, s.id_story_session from story_sessions s
          where s.id_story_session = ${idStorySession})`,
      ),
    )
    .orderBy(desc(storySessions.createdAt), desc(storySessions.idStorySession))
    .limit(1);
  if (!previous) return null;
  const idStoryScene = await introOf(previous.idStorySession);
  if (idStoryScene === null) return null;
  const elementCount = (await copyableLinks(idStory, idStoryScene, null)).length;
  return elementCount === 0 ? null : { idStoryScene, elementCount };
}

export type IntroState = {
  existing: { idStoryScene: number } | null;
  previous: { idStoryScene: number; elementCount: number } | null;
};

/**
 * What the run page's Intro mode needs to know: the intro the session being
 * played already has, and the previous session's intro that could be copied.
 * Null for anyone but the storyteller, and with no session being played.
 */
export async function sa_getIntroState(idStory: number): Promise<IntroState | null> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success || (await ownedStory(user.id, id.data)) === null) return null;
  const session = await playingSession(user.id, id.data);
  if (session === null) return null;
  const existing = await introOf(session);
  return {
    existing: existing === null ? null : { idStoryScene: existing },
    previous: await previousIntro(id.data, session),
  };
}

export type StartIntroSceneResult =
  | { ok: true; space: RunPlaySpace }
  | { ok: false; existing: number }
  | { ok: false; error: string };

const startIntroSchema = z.object({ copyPrevious: z.boolean() });

/**
 * Makes the session's intro scene and puts the table on it, active. With
 * copyPrevious the previous session's intro lends its stacks, wide stacks,
 * element view and card size, and its links are copied in. A session holds
 * one intro: when it has one, or two starts race and the database refuses the
 * second, nothing is made and the existing intro's id comes back for the
 * caller to load instead.
 */
export async function sa_startIntroScene(
  idStory: number,
  input: { copyPrevious: boolean },
): Promise<StartIntroSceneResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success || (await ownedStory(user.id, id.data)) === null) {
    return { ok: false, error: NOT_THIS_STORY };
  }
  const parsed = startIntroSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: CHANGE_FAILED };
  const session = await playingSession(user.id, id.data);
  if (session === null) return { ok: false, error: SESSION_NOT_BEING_PLAYED };

  const already = await introOf(session);
  if (already !== null) return { ok: false, existing: already };

  const previous = parsed.data.copyPrevious ? await previousIntro(id.data, session) : null;
  let made: { idStoryScene: number; entry: PublicChat | null };
  try {
    made = await db.transaction(async (tx) => {
      const idStoryScene = await createScene(
        {
          idStory: id.data,
          title: INTRO_SCENE_TITLE,
          kind: SCENE_KIND_INTRO,
          idStorySession: session,
          userId: user.id,
        },
        tx,
      );
      if (previous) {
        const [source] = await tx
          .select({
            tags: storyScenes.tags,
            wideTags: storyScenes.wideTags,
            elementView: storyScenes.elementView,
            cardSize: storyScenes.cardSize,
          })
          .from(storyScenes)
          .where(eq(storyScenes.idStoryScene, previous.idStoryScene));
        await tx
          .update(storyScenes)
          .set({ ...source, idUpdatedByUser: user.id })
          .where(eq(storyScenes.idStoryScene, idStoryScene));
        await copySceneLinks(tx, {
          idStory: id.data,
          idTargetScene: idStoryScene,
          idSourceScene: previous.idStoryScene,
          idSceneElements: null,
          userId: user.id,
        });
      }
      return { idStoryScene, entry: await putSessionOn(user.id, session, idStoryScene, tx) };
    });
  } catch (error) {
    // The transaction is rolled back, so the intro that won the race is
    // read afresh.
    if (isUniqueViolation(error)) {
      const existing = await introOf(session);
      if (existing !== null) return { ok: false, existing };
    }
    throw error;
  }

  publishLater(() => publishSceneChanged(id.data));
  publishEntry(id.data, made.entry);
  return { ok: true, space: await spaceFor(id.data, made.idStoryScene) };
}

export type SetSceneIntroResult = { ok: true; space: RunPlaySpace } | { ok: false; error: string };

/**
 * The Scene menu's Make this an intro scene, and its way back: the scene
 * becomes an introduction (kind INTRO), or a standard scene again. Nothing
 * else of it changes: it keeps its session, status, stacks and elements. As
 * an introduction it is scene 0 of its session and shows the previous
 * session's recap above its stacks (v_story_scenes, IntroRecap).
 *
 * A session holds one introduction, so a scene whose session already has
 * another is refused, here and by the database's index should two changes
 * race. A scene in no session is not held by that rule until a table is put
 * on it (putSessionOn). A complete scene is refused, as every other change
 * to one is. Answers with the scene's play space, which carries the kind.
 */
export async function sa_setSceneIntro(
  idStory: number,
  idStoryScene: number,
  intro: boolean,
): Promise<SetSceneIntroResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  const parsed = z.boolean().safeParse(intro);
  if (!story.success || !scene.success) return { ok: false, error: NOT_THIS_STORY };
  if (!parsed.success) return { ok: false, error: CHANGE_FAILED };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data });
  if (!owned.ok) {
    return { ok: false, error: owned.reason === "locked" ? SCENE_COMPLETE : NOT_THIS_STORY };
  }

  const session = owned.scene.idStorySession;
  if (parsed.data && session !== null) {
    const existing = await introOf(session);
    if (existing !== null && existing !== scene.data)
      return { ok: false, error: SESSION_HAS_INTRO };
  }
  let updated: { idStoryScene: number }[];
  try {
    updated = await db
      .update(storyScenes)
      .set({ kind: parsed.data ? SCENE_KIND_INTRO : "STANDARD", idUpdatedByUser: user.id })
      .where(
        and(eq(storyScenes.idStoryScene, scene.data), ne(storyScenes.status, SCENE_LOCKED_STATUS)),
      )
      .returning({ idStoryScene: storyScenes.idStoryScene });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: SESSION_HAS_INTRO };
    throw error;
  }
  // Completed between the read and the write.
  if (updated.length === 0) return { ok: false, error: SCENE_COMPLETE };

  publishLater(() => publishSceneChanged(story.data));
  return { ok: true, space: await spaceFor(story.data, scene.data) };
}

export type SetSceneStacksResult =
  { ok: true; tags: string[] } | { ok: false; errors: Record<string, string> };

/**
 * Manage stacks and the stack select's Create new stack: the scene's stacks,
 * which are its tags, in the order given. With `saveForStory` they also
 * become the story's standard_tags, which every scene made afterwards starts
 * with (standard_tags_for_story); scenes already made keep their own.
 *
 * A renamed stack takes its links with it: each of the scene's links filed
 * under the old name is filed under the new one. Links filed under a stack
 * that is taken away keep that tag: the play space shows them in the first
 * stack, and putting the stack back puts them back in it.
 *
 * Errors come back keyed by the field, as a form's do; a scene the caller
 * does not tell comes back as `root`, and a complete one on `tags`, where
 * the dialog shows it.
 */
export async function sa_setSceneStacks(
  idStory: number,
  idStoryScene: number,
  input: unknown,
): Promise<SetSceneStacksResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, errors: { root: NOT_THIS_STORY } };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data });
  if (!owned.ok) {
    return owned.reason === "locked"
      ? { ok: false, errors: { tags: SCENE_COMPLETE } }
      : { ok: false, errors: { root: NOT_THIS_STORY } };
  }

  const parsed = sceneStacksSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };
  const { tags, renames, saveForStory } = parsed.data;
  // A rename is of a stack the scene has; one it lacks means the dialog's
  // list is out of date.
  const moves = renames.filter((rename) => rename.from !== rename.to);
  if (moves.some((rename) => !owned.scene.tags.includes(rename.from))) {
    return { ok: false, errors: { tags: NO_SUCH_STACK } };
  }

  // The widened stacks follow the stacks: a renamed one stays wide under its
  // new name, one taken away is forgotten, and the Default stack's "" is no
  // tag, so it stays whatever the tags become.
  const renamed = new Map(moves.map((rename) => [rename.from, rename.to]));
  const wideTags = owned.scene.wideTags
    .map((key) => renamed.get(key) ?? key)
    .filter((key) => key === stackKey(null) || tags.includes(key));

  await db.transaction(async (tx) => {
    await tx
      .update(storyScenes)
      .set({ tags, wideTags, idUpdatedByUser: user.id })
      .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.data)));
    // The scene's links filed under a renamed stack follow it. In two
    // passes, through a placeholder no stack can be called (stackNameSchema
    // refuses control characters, and these start with one), so a swap (a
    // to b, b to a) does not fold both into one.
    const held = moves.map((_, index) => `\u0001rename-${index}`);
    for (const [index, rename] of moves.entries()) {
      await tx
        .update(sceneElements)
        .set({ tags: sql`array_replace(${sceneElements.tags}, ${rename.from}, ${held[index]})` })
        .where(eq(sceneElements.idStoryScene, scene.data));
    }
    for (const [index, rename] of moves.entries()) {
      await tx
        .update(sceneElements)
        .set({ tags: sql`array_replace(${sceneElements.tags}, ${held[index]}, ${rename.to})` })
        .where(eq(sceneElements.idStoryScene, scene.data));
    }
    if (saveForStory) {
      await tx
        .update(stories)
        .set({ standardTags: tags, idUpdatedByUser: user.id })
        .where(and(eq(stories.idStory, story.data), eq(stories.idCreatedByUser, user.id)));
    }
  });
  publishLater(() => publishSceneChanged(story.data));
  return { ok: true, tags };
}

export type SetStackWideResult = { ok: true; wideTags: string[] } | { ok: false; error: string };

/**
 * The expand button on a stack's heading: the stack is widened to the whole
 * play space, or narrowed back, on every table at once. The wide stacks are
 * the scene's (story_scenes.wide_tags), so the players' table and the
 * display table draw them as the storyteller's does, a table opened later
 * too, and the scene comes back as it was left. A complete scene takes it:
 * how its stacks are shown is not what is in them. The players' table hears
 * the scene changed and reads it afresh.
 */
export async function sa_setStackWide(
  idStory: number,
  idStoryScene: number,
  input: unknown,
): Promise<SetStackWideResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, error: NOT_THIS_STORY };
  const parsed = stackWideSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: CHANGE_FAILED };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data, allowLocked: true });
  if (!owned.ok) return { ok: false, error: NOT_THIS_STORY };

  const wideTags = withStackWide(owned.scene.wideTags, parsed.data.tag, parsed.data.wide);
  await db
    .update(storyScenes)
    .set({ wideTags, idUpdatedByUser: user.id })
    .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.data)));
  publishLater(() => publishSceneChanged(story.data));
  return { ok: true, wideTags };
}

export type SetSceneElementViewResult =
  { ok: true; elementView: ElementView } | { ok: false; error: string };

/**
 * The switch in the corner of the storyteller's play space: the scene's
 * elements are drawn as pills or as portrait cards, and the cards at one of
 * four sizes. It is the scene's (story_scenes.element_view, card_size), so
 * the scene opens the same way on the scene builder and the run page
 * whenever it is opened, and it is what the players' table draws for a
 * player who has not chosen a view of their own. A size left out keeps the
 * one the scene has: going back to cards finds the size last used, and
 * Medium the first time. A complete scene takes it, as it takes a widened
 * stack: how it is shown is not what is in it. The players' table hears the
 * scene changed and reads it afresh.
 */
export async function sa_setSceneElementView(
  idStory: number,
  idStoryScene: number,
  input: unknown,
): Promise<SetSceneElementViewResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, error: NOT_THIS_STORY };
  const parsed = sceneElementViewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: CHANGE_FAILED };
  const owned = await ownedScene(user.id, scene.data, { idStory: story.data, allowLocked: true });
  if (!owned.ok) return { ok: false, error: NOT_THIS_STORY };

  const elementView = elementViewOf(parsed.data.view, parsed.data.size ?? owned.scene.cardSize);
  await db
    .update(storyScenes)
    .set({
      elementView: elementView.view,
      cardSize: elementView.size,
      idUpdatedByUser: user.id,
    })
    .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.data)));
  publishLater(() => publishSceneChanged(story.data));
  return { ok: true, elementView };
}
