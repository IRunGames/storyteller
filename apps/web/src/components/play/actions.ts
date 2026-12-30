"use server";

import { and, asc, eq, exists, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { elementViewOf } from "@/lib/element-view";
import { headers } from "next/headers";
import { idSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import { attachmentUrl } from "@/db/attachment-url";
import { elementAudioUrl } from "@/db/element-audio";
import { hasOpenSession } from "@/db/open-session";
import { atTableCount, waitingCount } from "@/db/session-player-counts";
import {
  currentScene,
  playerPillPictures,
  sceneItems,
  type PlayerPillPicture,
} from "@/db/scene-items";
import { storyTemplate } from "@/db/stat-block-systems";
import { appendActivityLog } from "@/db/activity-log";
import { ownedScene, ownedSession, writableScene } from "@/db/story-access";
import {
  chatById,
  insertChat,
  listChats,
  listSceneChats,
  listSessionChats,
  type ChatPage,
} from "@/db/chats";
import { auth } from "@/lib/auth";
import { requireAccount, requireUser } from "@/lib/authorize";
import { serverEnv } from "@/lib/env";
import { removeGuestsFrom } from "@/lib/guests";
import {
  isUnplayable,
  WAITING_STALE_SECONDS,
  type PlayStory,
  type WaitingRoomState,
} from "@/lib/play";
import { EMPTY_PLAY_SCENE, type HiddenAudio, type PlayScene } from "@/lib/play-scene";
import {
  publishChat,
  publishChatDeleted,
  publishLater,
  publishTableCount,
} from "@/lib/realtime/publish";
import {
  publishElementChanged,
  publishSceneChanged,
  publishSceneElement,
} from "@/lib/realtime/publish-scene";
import { elementSchema } from "@/lib/element-schemas";
import { sceneTextSchema } from "@/lib/scene-schemas";
import { type SetSceneTextResult } from "@/lib/scenes";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import {
  toHiddenAudio,
  toPlayerAudio,
  toPublicElement,
  toPublicSceneElement,
} from "@/lib/realtime/events";
import { storyChatTopic, storyStateTopic } from "@/lib/realtime/topics";
import type { PublicChat } from "@/lib/realtime/chat-events";
import { chatTextSchema } from "@/lib/chat-schemas";
import { parseChatCommand } from "@/lib/chat-commands";
import { rollDice } from "@/lib/dice";
import { rollText } from "@/lib/roll";
import {
  SCENE_ELEMENT_HIDDEN,
  SCENE_ELEMENT_SHOWN,
  SCENE_ELEMENT_TAPPED,
} from "@/lib/scene-elements";
import { formErrors } from "@/lib/forms";
import {
  INFO_NOT_SHOWING,
  NOT_AT_THIS_TABLE,
  NOT_IN_THIS_SCENE,
  NOT_TAPPED,
  NOT_THIS_STORYS_ELEMENT,
  NOT_YOUR_LINE,
  NO_TABLE_TO_TALK_AT,
  SCENE_COMPLETE,
  SCENE_NOT_BEING_PLAYED,
} from "@/lib/messages";

const { stories, storyPlayers, sessionPlayers, storyScenes, elements, sceneElements, chats } =
  schema;

/**
 * The story as the table and the waiting room see it, or null when there is
 * no such story or the caller is neither its storyteller nor one of its
 * players. The two cases are one answer on purpose: a stranger gets the same
 * not-found page as a bad id, not a hint that the story is there.
 */
async function loadPlayStory(userId: string, idStory: number): Promise<PlayStory | null> {
  const id = idSchema.safeParse(idStory);
  if (!id.success) return null;

  // A correlated EXISTS, as the play picker uses, so a storyteller who also
  // has a player row still comes back once.
  const seated = exists(
    db
      .select({ one: storyPlayers.idStoryPlayer })
      .from(storyPlayers)
      .where(and(eq(storyPlayers.idStory, stories.idStory), eq(storyPlayers.idUser, userId))),
  );

  const [story] = await db
    .select({
      idStory: stories.idStory,
      title: stories.title,
      imageUrl: attachmentUrl("STORY", "stories", "id_story"),
      // NULL = userId is NULL in SQL, and Boolean(null) is false, so a story
      // with no recorded creator has no owner rather than an error.
      isOwner: eq(stories.idCreatedByUser, userId).mapWith(Boolean),
      isActive: stories.isActive,
      isArchived: stories.isArchived,
      hasOpenSession,
      idStorySession: stories.idStorySession,
    })
    .from(stories)
    .where(and(eq(stories.idStory, id.data), or(eq(stories.idCreatedByUser, userId), seated)))
    .limit(1);

  return story ?? null;
}

/**
 * The story behind /stories/[id]/play, for the page to choose between the
 * table, the waiting room and the dialog that says the story cannot be
 * played. Null sends the page to not-found.
 */
export async function sa_getPlayStory(idStory: number): Promise<PlayStory | null> {
  const user = await requireUser();
  return loadPlayStory(user.id, idStory);
}

export type ActivateStoryResult = { ok: true } | { ok: false; error: string };

/**
 * Switches a story the caller created back on, from the dialog that stops
 * the table opening for an inactive one. Archiving is left alone: an
 * archived story comes back through the edit form, where the storyteller can
 * see what else they are restoring. The creator is checked in the UPDATE's
 * WHERE, so a story that is not theirs, or is not there, changes nothing and
 * says so.
 */
export async function sa_activateStory(idStory: number): Promise<ActivateStoryResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success) return { ok: false, error: "That story could not be found." };

  const updated = await db
    .update(stories)
    .set({ isActive: true, idUpdatedByUser: user.id })
    .where(and(eq(stories.idStory, id.data), eq(stories.idCreatedByUser, user.id)))
    .returning({ idStory: stories.idStory });
  if (updated.length === 0) {
    return { ok: false, error: "Only the storyteller who created this story can make it active." };
  }
  return { ok: true };
}

// The caller's waiting row for a story: the one with no session yet. The
// partial unique index session_players_waiting_player_key allows one.
function waitingRow(idStory: number, userId: string) {
  return and(
    eq(sessionPlayers.idStory, idStory),
    eq(sessionPlayers.idCreatedByUser, userId),
    isNull(sessionPlayers.idStorySession),
  );
}

/**
 * One heartbeat from the waiting room: keeps the caller's row WAITING, and
 * reports how many are waiting and whether the table has opened. Null when
 * the caller may not wait here at all, which the page has already checked; a
 * null here means the story went away or they lost their place in it while
 * waiting.
 *
 * The storyteller has no row: they open the table, they do not wait at it,
 * and the page sends them straight through. Nor does a player once the table
 * has opened; the room hands them to /stories/[id]/play, which seats them
 * with sa_joinSession.
 */
export async function sa_waitForSession(idStory: number): Promise<WaitingRoomState | null> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return null;

  const state = {
    hasOpenSession: story.hasOpenSession,
    isUnplayable: isUnplayable(story),
  };
  if (story.isOwner || state.hasOpenSession || state.isUnplayable) {
    return { ...state, waitingSince: new Date(), waitingCount: 0 };
  }

  // Nothing moves a quiet row out of WAITING: a closed tab leaves its row
  // there until the player comes back or leaves. Freshness is read from the
  // heartbeat instead, in two places. A row whose last beat is older than
  // WAITING_STALE_SECONDS is not counted (db/session-player-counts.ts), and when its
  // player does come back, waiting_at is set afresh here so the clock does
  // not count the absence. The CASE reads the row as it was before this
  // update.
  const stale = sql`now() - make_interval(secs => ${WAITING_STALE_SECONDS})`;

  // WAITING to WAITING is no transition, so the workflow neither checks it
  // nor restamps waiting_at, which is why the CASE does that by hand; the
  // update still lets set_updated_at stamp the heartbeat. From AWAY or LEFT
  // it is a real move, and the workflow stamps a fresh waiting_at itself.
  const [row] = await db
    .insert(sessionPlayers)
    .values({ idStory: story.idStory, idCreatedByUser: user.id, idUpdatedByUser: user.id })
    .onConflictDoUpdate({
      target: [sessionPlayers.idStory, sessionPlayers.idCreatedByUser],
      targetWhere: isNull(sessionPlayers.idStorySession),
      set: {
        status: "WAITING",
        idUpdatedByUser: user.id,
        waitingAt: sql`case when ${sessionPlayers.updatedAt} < ${stale} then now() else ${sessionPlayers.waitingAt} end`,
      },
    })
    .returning({ waitingAt: sessionPlayers.waitingAt });

  const [count] = await db
    .select({ waiting: waitingCount(stories.idStory) })
    .from(stories)
    .where(eq(stories.idStory, story.idStory));

  return {
    ...state,
    // The workflow stamps waiting_at on the insert and on every move into
    // WAITING, so it is only null if the workflow was taken off the table.
    waitingSince: row.waitingAt ?? new Date(),
    waitingCount: count?.waiting ?? 1,
  };
}

/**
 * Takes the caller out of the waiting room when they give up or leave the
 * page, so the count drops at once rather than when their heartbeat goes
 * quiet. The waiting row is deleted rather than moved to LEFT: it was never
 * attached to a session, so there is no attendance in it to keep, and
 * coming back starts a new row with a new clock. Only ever the caller's own
 * waiting row; a row already attached to a session is not touched, and an
 * absent one is a no-op.
 */
export async function sa_leaveWaitingRoom(idStory: number): Promise<void> {
  const user = await requireUser();
  const id = idSchema.safeParse(idStory);
  if (!id.success) return;

  await db.delete(sessionPlayers).where(waitingRow(id.data, user.id));
}

/**
 * A guest leaving the story's table: their seat and presence there go, and
 * a guest seated nowhere else is deleted and their session cookie cleared,
 * since a guest has no account to come back to and the join link makes them
 * anew (lib/guests.ts). Called from the display table's Leave and the
 * waiting room's Give up. Someone with an account is not touched; they
 * leave a story from its page.
 */
export async function sa_leaveAsGuest(idStory: number): Promise<void> {
  const user = await requireUser();
  const id = idSchema.safeParse(idStory);
  if (!user.isAnonymous || !id.success) return;
  const deleted = await removeGuestsFrom(id.data, [user.id]);
  // The session row went with the user; signing out still clears the
  // cookie on this response, so the browser stops sending a dead one.
  if (deleted.length > 0) await auth.api.signOut({ headers: await headers() });
}

/**
 * Seats a player at the story's session being played, as /stories/[id]/play
 * renders the table for them. The session is the story's own pointer, never
 * an id the client sent, and nothing happens unless it is being played and
 * the caller is one of the story's players; the storyteller is not a player
 * of their own story and gets no row.
 *
 * A player who already has a row for this session (they were at the table,
 * dropped out, and came back) is moved back to PRESENT on it, and a waiting
 * row they left behind goes to LEFT, since they are no longer waiting.
 * Otherwise their waiting row, if they came through the room, is attached
 * to the session and moved to PRESENT, keeping its waiting_at as a record of
 * how long they waited for it; failing both, a new PRESENT row is made.
 */
export async function sa_joinSession(idStory: number): Promise<void> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  if (!story || story.isOwner || !story.hasOpenSession || story.idStorySession === null) return;
  const idStorySession = story.idStorySession;

  await db.transaction(async (tx) => {
    const atSession = and(
      eq(sessionPlayers.idStorySession, idStorySession),
      eq(sessionPlayers.idCreatedByUser, user.id),
    );
    const [existing] = await tx
      .select({ status: sessionPlayers.status })
      .from(sessionPlayers)
      .where(atSession)
      .limit(1);

    if (existing) {
      if (existing.status !== "PRESENT") {
        await tx
          .update(sessionPlayers)
          .set({ status: "PRESENT", idUpdatedByUser: user.id })
          .where(atSession);
      }
      await tx
        .update(sessionPlayers)
        .set({ status: "LEFT", idUpdatedByUser: user.id })
        .where(
          and(
            waitingRow(story.idStory, user.id),
            inArray(sessionPlayers.status, ["WAITING", "AWAY"]),
          ),
        );
      return;
    }

    const attached = await tx
      .update(sessionPlayers)
      .set({ idStorySession, status: "PRESENT", idUpdatedByUser: user.id })
      .where(waitingRow(story.idStory, user.id))
      .returning({ id: sessionPlayers.idSessionPlayer });
    if (attached.length > 0) return;

    // Another tab of theirs may have seated them since the select above;
    // the unique index turns the second insert into a no-op.
    await tx
      .insert(sessionPlayers)
      .values({
        idStory: story.idStory,
        idStorySession,
        status: "PRESENT",
        idCreatedByUser: user.id,
        idUpdatedByUser: user.id,
      })
      .onConflictDoNothing();
  });
  // A player sat down, so every table's chat header counts them.
  publishLater(async () => publishTableCount(story.idStory, await atTableCount(story.idStory)));
}

/**
 * The scene being played as the players' table shows it: the scene the
 * story's current session is on, its tags and cover, and the elements in it
 * the players may see, each whole with its link and the sound it plays for
 * them, as the state topic publishes them. INVISIBLE links are left out
 * here as they are there; the background tracks of those that are playing
 * for the players come apart, as hidden audio, so a table that loads the
 * scene mid-track plays them in step. Empty, with the session, when the
 * session is on no scene, and empty altogether when nothing is being
 * played. Null for a story the caller neither tells nor plays in, as
 * sa_getPlayStory answers.
 *
 * The owner gets it too, so the storyteller can open /stories/[id]/play in
 * another window and see what the players see; the page sends them to
 * /stories/[id]/run itself.
 */
export async function sa_getPlayScene(idStory: number): Promise<PlayScene | null> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return null;

  const current = await currentScene(story.idStory);
  if (current === null) return EMPTY_PLAY_SCENE;
  if (current.idStoryScene === null) {
    return { ...EMPTY_PLAY_SCENE, idStorySession: current.idStorySession };
  }

  const [scene] = await db
    .select({
      idStoryScene: storyScenes.idStoryScene,
      title: storyScenes.sceneTitle,
      status: storyScenes.status,
      kind: storyScenes.kind,
      tags: storyScenes.tags,
      wideTags: storyScenes.wideTags,
      elementView: storyScenes.elementView,
      cardSize: storyScenes.cardSize,
      coverUrl: attachmentUrl("STORY_SCENE", "story_scenes", "id_story_scene"),
      description: storyScenes.sceneDescription,
      notes: storyScenes.notes,
    })
    .from(storyScenes)
    .where(
      and(
        eq(storyScenes.idStoryScene, current.idStoryScene),
        eq(storyScenes.idStory, story.idStory),
      ),
    )
    .limit(1);
  if (!scene) return { ...EMPTY_PLAY_SCENE, idStorySession: current.idStorySession };

  const rows = await sceneItems(story.idStory, scene.idStoryScene, [SCENE_ELEMENT_HIDDEN]);
  const template = await storyTemplate(story.idStory);
  const hiddenAudio = await hiddenAudioOf(story.idStory, scene.idStoryScene);
  return {
    idStorySession: current.idStorySession,
    scene: {
      idStoryScene: scene.idStoryScene,
      title: scene.title,
      status: scene.status,
      kind: scene.kind,
      text: { description: scene.description, notes: scene.notes },
    },
    tags: scene.tags,
    wideTags: scene.wideTags,
    elementView: elementViewOf(scene.elementView, scene.cardSize),
    coverUrl: scene.coverUrl,
    items: rows.map((row) => ({
      element: toPublicElement(row.element, row.imageUrl, row.link.showInfo, row.fogCovered),
      sceneElement: toPublicSceneElement(
        row.link,
        template,
        toPlayerAudio(row.element, row.link, row.audioUrl),
      ),
    })),
    hiddenAudio,
  };
}

/**
 * The hidden audio of a scene of the story, by the rule scene_audio.changed
 * is sent by (toHiddenAudio): its INVISIBLE links whose element is
 * background audio that is playing for the players. The query narrows to
 * the background tracks that have been started; toHiddenAudio reads the
 * rest of playback_info through its schema, so a value the column holds but
 * the schema refuses is read as the defaults, as everywhere else.
 */
async function hiddenAudioOf(idStory: number, idStoryScene: number): Promise<HiddenAudio[]> {
  const rows = await db
    .select({
      idSceneElement: sceneElements.idSceneElement,
      element: { kind: elements.kind, audioMode: elements.audioMode },
      link: { playbackInfo: sceneElements.playbackInfo },
      audioUrl: elementAudioUrl("elements"),
    })
    .from(sceneElements)
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idStoryScene, idStoryScene),
        eq(elements.idStory, idStory),
        eq(sceneElements.status, SCENE_ELEMENT_HIDDEN),
        eq(elements.kind, "AUDIO"),
        eq(elements.audioMode, "BACKGROUND"),
        sql`${sceneElements.playbackInfo}->>'startedAt' is not null`,
      ),
    )
    .orderBy(asc(sceneElements.idSceneElement));
  return rows.flatMap((row) => {
    const audio = toHiddenAudio(row.element, row.link, row.audioUrl);
    return audio === null ? [] : [{ idSceneElement: row.idSceneElement, audio }];
  });
}

/**
 * The pictures a link's pill on the players' table moves between in its
 * full-size preview, while the storyteller shows the players the element's
 * info (scene_elements.show_info): the link's for this scene and the
 * element's own, each marked with which, as the players see them, fog and
 * all (playerPillPictures). Only for a link in
 * the scene being played that the table shows (not INVISIBLE); for anything
 * else, and for a link whose info is not shown, none. The storyteller
 * looking on is held to the same, to see what the players see. A guest at
 * the table is given them too, as the pill is theirs as well.
 */
export async function sa_getPlayPillPictures(
  idStory: number,
  idSceneElement: number,
): Promise<PlayerPillPicture[]> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  const link = idSchema.safeParse(idSceneElement);
  if (!story || !link.success) return [];

  const current = await currentScene(story.idStory);
  if (current?.idStoryScene == null) return [];
  const [row] = await db
    .select({
      idElement: sceneElements.idElement,
      status: sceneElements.status,
      showInfo: sceneElements.showInfo,
    })
    .from(sceneElements)
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idSceneElement, link.data),
        eq(sceneElements.idStoryScene, current.idStoryScene),
        eq(elements.idStory, story.idStory),
      ),
    )
    .limit(1);
  if (!row || row.status === SCENE_ELEMENT_HIDDEN || !row.showInfo) return [];
  return playerPillPictures(link.data, row.idElement);
}

/**
 * The panel behind the scene's title on the players' table: a player, or
 * the storyteller looking on, writes up the scene's description and notes
 * as it is played. Who may is writableScene's rule (db/story-access.ts): a
 * player only the scene the session is on while it is not complete, which
 * is the one scene their table shows them, by the rule
 * sa_untapPlaySceneElement holds a player to; the storyteller any scene of
 * the story, a complete one included, as from the run table. Every table
 * hears the scene changed and reads it afresh. Field errors come back for
 * the form.
 */
export async function sa_setPlaySceneText(
  idStory: number,
  idStoryScene: number,
  input: unknown,
): Promise<SetSceneTextResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const scene = idSchema.safeParse(idStoryScene);
  if (!story.success || !scene.success) return { ok: false, errors: { root: NOT_AT_THIS_TABLE } };
  const writable = await writableScene(user.id, story.data, scene.data, { allowLocked: true });
  if (!writable.ok) {
    const root = {
      "not-yours": NOT_AT_THIS_TABLE,
      "not-being-played": SCENE_NOT_BEING_PLAYED,
      locked: SCENE_COMPLETE,
    }[writable.reason];
    return { ok: false, errors: { root } };
  }

  const parsed = sceneTextSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: formErrors(parsed.error) };
  }
  const text = { description: parsed.data.description || null, notes: parsed.data.notes || null };

  await db
    .update(storyScenes)
    .set({ sceneDescription: text.description, notes: text.notes, idUpdatedByUser: user.id })
    .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.data)));
  publishLater(() => publishSceneChanged(story.data));
  return { ok: true, text };
}

export type SetElementNotesResult =
  { ok: true; notes: string | null } | { ok: false; error: string };

/**
 * The Notes field in a pill's info popover on the players' table: the
 * players' own notes on the element (elements.notes), written as the scene
 * is played. Anyone the story seats may (loadPlayStory), the storyteller
 * looking on included. A player may only write on an element they can see,
 * by the rule sa_getPlayScene reads by: linked to the scene the session is
 * on, and not hidden there. The storyteller sees every element, so the
 * rule is not applied to them. Trimmed, and empty stored as null, as the
 * column holds it.
 *
 * Every change is appended to the element's activity_log through the
 * database's own _append_activity_log (appendActivityLog), as a `notes_change_log` entry with
 * the caller's id as its userId and, by the function's own lookup, their
 * name, and the notes before and after under activityData. Notes the same
 * as those stored write nothing, log nothing and send nothing, so the log
 * holds only changes. A change sends the element to every table, as an
 * edit of it would.
 *
 * Refused when the caller is not at the story's table, the element is not
 * the story's, a player cannot see it, or the notes are too long; the
 * refusal is the field's message.
 */
export async function sa_setPlayElementNotes(
  idStory: number,
  idElement: number,
  input: unknown,
): Promise<SetElementNotesResult> {
  const user = await requireAccount();
  const story = await loadPlayStory(user.id, idStory);
  const element = idSchema.safeParse(idElement);
  if (!story) return { ok: false, error: NOT_AT_THIS_TABLE };
  if (!element.success) return { ok: false, error: NOT_THIS_STORYS_ELEMENT };
  const parsed = elementSchema.shape.notes.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const notes = parsed.data || null;

  const [current] = await db
    .select({ notes: elements.notes })
    .from(elements)
    .where(and(eq(elements.idElement, element.data), eq(elements.idStory, story.idStory)))
    .limit(1);
  if (!current) return { ok: false, error: NOT_THIS_STORYS_ELEMENT };
  if (!story.isOwner && !(await playerSees(story.idStory, element.data))) {
    return { ok: false, error: NOT_IN_THIS_SCENE };
  }
  if (current.notes === notes) return { ok: true, notes };

  // The write and its log entry land together or not at all. The function
  // reads and rewrites activity_log itself, by the row's primary key, so
  // the update names only the notes.
  await db.transaction(async (tx) => {
    await tx
      .update(elements)
      .set({ notes, idUpdatedByUser: user.id })
      .where(eq(elements.idElement, element.data));
    await appendActivityLog(
      {
        table: "elements",
        recordId: element.data,
        category: "notes_change_log",
        details: "notes",
        source: "play element info",
        userId: user.id,
        data: { previousNotes: current.notes, notes },
      },
      tx,
    );
  });
  publishLater(() => publishElementChanged(story.idStory, element.data));
  return { ok: true, notes };
}

export type UntapSceneElementResult = { ok: true; status: string } | { ok: false; error: string };

/**
 * The turned arrow at the start of a tapped player pill: a player readies
 * the card, moving its link to the scene from TAPPED back to READY. Only
 * for the scene the session is on, while it is not complete, and only for
 * a card the player can see (playerSees) whose info the storyteller is
 * showing, which is the rule the pill shows the button by; the storyteller
 * looking on is held to everything but the info rule, since they see it all.
 *
 * The database logs the move on the link's activity_log itself, but with no
 * user, so the untap appends its own `untap_log` entry through
 * _append_activity_log with the caller's id and, by the function's own
 * lookup, their name, together in one transaction with the move. The link
 * is then sent to every table, the storyteller's included.
 */
export async function sa_untapPlaySceneElement(
  idStory: number,
  idStoryScene: number,
  idSceneElement: number,
): Promise<UntapSceneElementResult> {
  const user = await requireAccount();
  const story = await loadPlayStory(user.id, idStory);
  const scene = idSchema.safeParse(idStoryScene);
  const link = idSchema.safeParse(idSceneElement);
  if (!story || !scene.success) return { ok: false, error: NOT_AT_THIS_TABLE };
  if (!link.success) return { ok: false, error: NOT_IN_THIS_SCENE };

  const current = await currentScene(story.idStory);
  if (current === null || current.idStoryScene !== scene.data) {
    return { ok: false, error: SCENE_NOT_BEING_PLAYED };
  }
  const [played] = await db
    .select({ status: storyScenes.status })
    .from(storyScenes)
    .where(and(eq(storyScenes.idStoryScene, scene.data), eq(storyScenes.idStory, story.idStory)))
    .limit(1);
  if (!played) return { ok: false, error: SCENE_NOT_BEING_PLAYED };
  if (played.status === SCENE_LOCKED_STATUS) return { ok: false, error: SCENE_COMPLETE };

  // The link by its own id, since an element may be in the scene more than once.
  const where = and(
    eq(sceneElements.idStoryScene, scene.data),
    eq(sceneElements.idSceneElement, link.data),
  );
  const [row] = await db
    .select({
      idSceneElement: sceneElements.idSceneElement,
      idElement: sceneElements.idElement,
      status: sceneElements.status,
      showInfo: sceneElements.showInfo,
    })
    .from(sceneElements)
    .where(where)
    .limit(1);
  if (!row || row.status === SCENE_ELEMENT_HIDDEN) return { ok: false, error: NOT_IN_THIS_SCENE };
  if (row.status !== SCENE_ELEMENT_TAPPED) return { ok: false, error: NOT_TAPPED };
  if (!row.showInfo && !story.isOwner) return { ok: false, error: INFO_NOT_SHOWING };

  const [named] = await db
    .select({ name: elements.name })
    .from(elements)
    .where(eq(elements.idElement, row.idElement))
    .limit(1);

  const said = await db.transaction(async (tx) => {
    await tx
      .update(sceneElements)
      .set({ status: SCENE_ELEMENT_SHOWN, idUpdatedByUser: user.id })
      .where(where);
    await appendActivityLog(
      {
        table: "scene_elements",
        recordId: row.idSceneElement,
        category: "untap_log",
        details: "untapped",
        source: "play pill",
        userId: user.id,
        data: { previousStatus: SCENE_ELEMENT_TAPPED, status: SCENE_ELEMENT_SHOWN },
      },
      tx,
    );
    // The table says so in the chat, named as the chat names the sender.
    const who = story.isOwner ? "Storyteller" : user.nickName || user.name;
    return insertChat(
      {
        idStory: story.idStory,
        idStoryScene: scene.data,
        text: `${who} untapped ${named?.name ?? "a card"}`,
        isSystem: true,
        userId: user.id,
      },
      tx,
    );
  });
  publishLater(() => publishSceneElement(story.idStory, scene.data, row.idSceneElement));
  publishLater(() => publishChat(story.idStory, said));
  return { ok: true, status: SCENE_ELEMENT_SHOWN };
}

/**
 * Whether the players can see the element right now: the story's playing
 * session is on a scene, and the element is linked there other than as
 * INVISIBLE, which is what sa_getPlayScene lists and the topic publishes.
 */
async function playerSees(idStory: number, idElement: number): Promise<boolean> {
  const current = await currentScene(idStory);
  if (current === null || current.idStoryScene === null) return false;
  const [link] = await db
    .select({ idSceneElement: sceneElements.idSceneElement })
    .from(sceneElements)
    .where(
      and(
        eq(sceneElements.idStoryScene, current.idStoryScene),
        eq(sceneElements.idElement, idElement),
        ne(sceneElements.status, SCENE_ELEMENT_HIDDEN),
      ),
    )
    .limit(1);
  return link !== undefined;
}

/** How the browser reaches the broker and what it listens to there. */
export type StoryChannel = {
  /** The broker's WebSocket address, wss://host:port/mqtt. */
  url: string;
  username: string;
  password: string;
  /** The story's state topic. */
  topic: string;
  /** The story's chat topic, which the same connection listens to. */
  chatTopic: string;
};

/**
 * What the players' table needs to subscribe to the story's state topic:
 * the broker's WebSocket address and the subscribe-only login the
 * environment holds for players. Handed only to the story's storyteller and
 * its players, as the scene is, since the login can read any story's
 * topic (the broker's authorization rule is for story/#, not for one
 * story); null for anyone else, and null when the broker is not configured,
 * which the table takes as "no live updates".
 *
 * The login is a shared one because EMQX Serverless has no API for making
 * logins, so there is one per deployment rather than one per player; see the
 * plan for the per-story JWT that a Dedicated deployment would allow.
 */
export async function sa_getStoryChannel(idStory: number): Promise<StoryChannel | null> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return null;

  const env = serverEnv();
  const address = env.MQTT_ADDRESS;
  const username = env.MQTT_PLAYER_USERNAME;
  const password = env.MQTT_PLAYER_PASSWORD;
  if (!address || !username || !password) return null;

  return {
    url: `wss://${address}:${env.MQTT_WS_TLS_PORT}/mqtt`,
    username,
    password,
    topic: storyStateTopic(story.idStory),
    chatTopic: storyChatTopic(story.idStory),
  };
}

/** A page of the chat, and how many are at the table: the players seated and the storyteller. */
export type ChatLoad = ChatPage & { atTable: number };

const EMPTY_CHAT_PAGE: ChatLoad = { chats: [], hasPrevious: false, atTable: 0 };

/**
 * The table chat as it opens: the last CHAT_PAGE_SIZE lines of the scene
 * being played (or, on no scene, those said on none since the session
 * opened), oldest first; with `before`, the page before that line, for
 * Previous…. Nothing for anyone but the story's storyteller and its players,
 * and nothing while no session is being played, since the chat is the
 * table's and there is no table.
 */
export async function sa_listChats(idStory: number, before?: number): Promise<ChatLoad> {
  const user = await requireUser();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return EMPTY_CHAT_PAGE;
  const cursor = before === undefined ? undefined : idSchema.safeParse(before);
  if (cursor && !cursor.success) return EMPTY_CHAT_PAGE;

  const current = await currentScene(story.idStory);
  if (current === null) return EMPTY_CHAT_PAGE;
  const [page, atTable] = await Promise.all([
    listChats(story.idStory, current, cursor?.data),
    atTableCount(story.idStory),
  ]);
  return { ...page, atTable };
}

const NO_CHAT: ChatPage = { chats: [], hasPrevious: false };

/**
 * A scene's chat lines and rolls as the storyteller reads them back at any
 * time: the last CHAT_PAGE_SIZE said on the scene, oldest first, and with
 * `before` the page before that line. sa_listChats answers nothing once no
 * session is being played, which is exactly when a scene is written up, so
 * this one does not ask whether there is a table. Nothing for anyone but the
 * story's storyteller: a player reads the chat at the table, through
 * sa_listChats.
 */
export async function sa_listSceneChat(idStoryScene: number, before?: number): Promise<ChatPage> {
  const user = await requireAccount();
  const scene = idSchema.safeParse(idStoryScene);
  const cursor = before === undefined ? undefined : idSchema.safeParse(before);
  if (!scene.success || (cursor && !cursor.success)) return NO_CHAT;

  // A read, so a complete scene is answered: those are the ones written up.
  const owned = await ownedScene(user.id, scene.data, { allowLocked: true });
  if (!owned.ok) return NO_CHAT;
  return listSceneChats(owned.scene.idStory, owned.scene.idStoryScene, cursor?.data);
}

/**
 * A whole sitting's chat as the storyteller reads it back: the lines said
 * on the scenes played in it and those said on no scene while it ran, paged
 * as sa_listSceneChat pages. Nothing for anyone but the story's storyteller.
 */
export async function sa_listSessionChat(
  idStorySession: number,
  before?: number,
): Promise<ChatPage> {
  const user = await requireAccount();
  const session = idSchema.safeParse(idStorySession);
  const cursor = before === undefined ? undefined : idSchema.safeParse(before);
  if (!session.success || (cursor && !cursor.success)) return NO_CHAT;

  const owned = await ownedSession(user.id, session.data);
  if (!owned) return NO_CHAT;
  return listSessionChats(owned.idStory, owned.idStorySession, cursor?.data);
}

export type ChatResult = { ok: true; chat: PublicChat } | { ok: false; error: string };

/**
 * One line said at the table, by the story's storyteller or one of its
 * players, saved against the scene the session is on (taken here, not from
 * the client) and sent to every table, the sender's own included. Refused
 * for anyone else, and while no session is being played.
 *
 * A line starting with "/" is a command (lib/chat-commands.ts), never said
 * as it was typed: /roll rolls here, on the server, so nobody can send a
 * result of their own, and the line says the total and what it was for
 * ("6 for initiative") with the dice beside it. A command there is not, or
 * a roll that cannot be made, is refused and nothing is saved.
 */
export async function sa_postChat(idStory: number, text: unknown): Promise<ChatResult> {
  const user = await requireAccount();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return { ok: false, error: NOT_AT_THIS_TABLE };

  const parsed = chatTextSchema.safeParse(text);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const command = parseChatCommand(parsed.data);
  if (command && !command.ok) return { ok: false, error: command.error };
  const rolled = command ? rollDice(command.notation, command.label) : null;
  if (rolled && !rolled.ok) return { ok: false, error: rolled.error };

  const current = await currentScene(story.idStory);
  if (current === null) return { ok: false, error: NO_TABLE_TO_TALK_AT };

  const chat = await insertChat({
    idStory: story.idStory,
    idStoryScene: current.idStoryScene,
    text: rolled ? rollText(rolled.roll) : parsed.data,
    isSystem: false,
    userId: user.id,
    roll: rolled?.roll,
  });
  publishLater(() => publishChat(story.idStory, chat));
  return { ok: true, chat };
}

/**
 * A line the caller said, put right in place: the text replaced and the
 * line marked edited, then sent to every table again. Only the sender's own
 * lines, and never one the table put there itself or a roll, whose dice
 * are what was rolled. No session is needed,
 * so a line can still be corrected once the scene has moved on. Text that
 * comes back the same is no edit, and the line is answered as it stands.
 */
export async function sa_editChat(
  idStory: number,
  idChat: number,
  text: unknown,
): Promise<ChatResult> {
  const user = await requireAccount();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return { ok: false, error: NOT_AT_THIS_TABLE };
  const id = idSchema.safeParse(idChat);
  if (!id.success) return { ok: false, error: NOT_YOUR_LINE };

  const parsed = chatTextSchema.safeParse(text);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const mine = and(
    eq(chats.idChat, id.data),
    eq(chats.idStory, story.idStory),
    eq(chats.idCreatedByUser, user.id),
    eq(chats.isSystem, false),
    isNull(chats.roll),
  );
  const [held] = await db.select({ text: chats.chatText }).from(chats).where(mine).limit(1);
  if (!held) return { ok: false, error: NOT_YOUR_LINE };

  if (held.text !== parsed.data) {
    await db
      .update(chats)
      .set({ chatText: parsed.data, isEdited: true, idUpdatedByUser: user.id })
      .where(mine);
  }
  const chat = await chatById(id.data);
  if (!chat) return { ok: false, error: NOT_YOUR_LINE };
  if (held.text !== parsed.data) {
    publishLater(() => publishChat(story.idStory, chat, "chat.edited"));
  }
  return { ok: true, chat };
}

export type DeleteChatResult = { ok: true; idChat: number } | { ok: false; error: string };

/**
 * A line the caller said, taken back: the row is deleted and every table is
 * told to drop it. The same lines sa_editChat may rewrite, and no others:
 * the sender's own, never one the table put there itself, and never a roll,
 * whose dice are what was rolled. No session is needed, as for an edit.
 */
export async function sa_deleteChat(idStory: number, idChat: number): Promise<DeleteChatResult> {
  const user = await requireAccount();
  const story = await loadPlayStory(user.id, idStory);
  if (!story) return { ok: false, error: NOT_AT_THIS_TABLE };
  const id = idSchema.safeParse(idChat);
  if (!id.success) return { ok: false, error: NOT_YOUR_LINE };

  const deleted = await db
    .delete(chats)
    .where(
      and(
        eq(chats.idChat, id.data),
        eq(chats.idStory, story.idStory),
        eq(chats.idCreatedByUser, user.id),
        eq(chats.isSystem, false),
        isNull(chats.roll),
      ),
    )
    .returning({ idChat: chats.idChat });
  if (deleted.length === 0) return { ok: false, error: NOT_YOUR_LINE };

  publishLater(() => publishChatDeleted(story.idStory, id.data));
  return { ok: true, idChat: id.data };
}
