"use server";

import { and, asc, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { idSchema, offsetSchema, searchSchema } from "@/lib/schemas";
import { db, schema } from "@/db";
import {
  attachmentUrl,
  elementOtherPictures,
  elementPictureFogActive,
  elementPictureFogCovered,
  elementPictureUrl,
} from "@/db/attachment-url";
import { isStoryAudio, listedAudioUrl, newElementAudio, setElementAudio } from "@/db/element-audio";
import { elementOrderBy } from "@/db/element-order";
import { createScene } from "@/db/scenes";
import { ownedElement, ownedScene, ownedStory, storyAccess } from "@/db/story-access";
import { soundStopOnEdit, stopSound } from "@/db/scene-audio";
import { currentScene, sceneItems, sceneLinksOf, type SceneItemRow } from "@/db/scene-items";
import { requireAccount } from "@/lib/authorize";
import { DEFAULT_AUDIO_MODE, type AudioMode } from "@/lib/audio";
import {
  ELEMENT_KINDS,
  ELEMENT_SORT_KEYS,
  ELEMENTS_PAGE_SIZE,
  audioElementName,
  elementColumns,
  type ElementKind,
  type ElementSort,
  type StoryElement,
} from "@/lib/elements";
import { likeContains } from "@/lib/filter-text";
import { safeRedirect } from "@/lib/safe-redirect";
import { elementSchema } from "@/lib/element-schemas";
import { sceneSchema, type SceneValues } from "@/lib/scene-schemas";
import {
  SCENE_KIND_INTRO,
  SCENES_PAGE_SIZE,
  type SceneElementInfo,
  type SceneKind,
  type SceneSessionOption,
  type StoryScene,
  type StorySceneDetail,
} from "@/lib/scenes";
import {
  DEFAULT_ELEMENT_SHOWING,
  isElementShowing,
  pillText,
  SCENE_ELEMENT_HIDDEN,
} from "@/lib/scene-elements";
import { publishLater } from "@/lib/realtime/publish";
import {
  publishElementAudioGone,
  publishElementChanged,
  publishSceneChanged,
  publishSceneElementRemoved,
} from "@/lib/realtime/publish-scene";
import { statBlockSystems } from "@/db/stat-block-systems";
import { readStatBlocks, statBlocksSchema } from "@/lib/stat-block-schemas";
import type { StatBlocks, StatBlockSystem } from "@/lib/stat-blocks";
import { sessionHeading, sessionHeadingOf } from "@/lib/stories";
import { formErrors } from "@/lib/forms";
import {
  ELEMENT_NOT_YOURS,
  NOT_THIS_STORYS_AUDIO,
  SCENE_NOT_YOURS,
  STORY_NOT_YOURS,
} from "@/lib/messages";
import { SCENE_LOCKED_STATUS } from "@/lib/status";

const { attachments, elements, stories, storyScenes, storySessions, vStoryScenes } = schema;

// The Prep Work board's own reads and writes. The board is the storyteller's
// working material, so every one of these proves the caller owns the story
// (db/story-access.ts) before it answers, rather than leaning on the page
// having done it; a refusal comes back as `root`, where the form shows it.

// The statuses a column is showing. They are compared against the rows, never
// interpolated, but a bound keeps a runaway list out of the query; a workflow
// with more statuses than this is not a workflow.
const statusesSchema = z.array(z.string().min(1).max(64)).max(50);

const kindSchema = z.enum(ELEMENT_KINDS);
const elementSortSchema = z.enum(ELEMENT_SORT_KEYS);

// What the Scenes column asks for, and what each kind's column adds to it.
const sceneListQuerySchema = z.object({
  offset: offsetSchema,
  query: searchSchema,
  statuses: statusesSchema.optional(),
});
const elementListQuerySchema = sceneListQuerySchema.extend({
  kind: kindSchema,
  sort: elementSortSchema,
});

/**
 * The scene /stories/<id>/scenes opens, which the title menu's Build scenes
 * links to: the one the storyteller touched last, so the link picks up where
 * they left off, or, for a story with no scenes yet, a new one titled "New
 * scene", with no session, made here so the builder has something to open.
 * Only a story with none gets one, so loading the page again opens the same
 * scene rather than making another. Null, with nothing made, for any other
 * account and for an id no story can have. A guest gets no answer at all:
 * requireAccount() throws for one, before anything is read or made.
 */
export async function sa_getOrCreateSceneToBuild(idStory: number): Promise<number | null> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success) return null;

  return db.transaction(async (tx) => {
    // The story row is locked before the scenes are looked at, so a second
    // load of the page at the same moment waits here until the first has
    // committed, then finds the scene the first made instead of making one
    // of its own. Without the lock both would find no scenes and both would
    // insert. The owner is part of the WHERE, so this is the owner check
    // too, and anyone else matches no row and locks nothing.
    const [story] = await tx
      .select({ idStory: stories.idStory })
      .from(stories)
      .where(and(eq(stories.idStory, id.data), eq(stories.idCreatedByUser, user.id)))
      .for("update")
      .limit(1);
    if (!story) return null;

    const last = await lastTouchedScene(tx, id.data);
    if (last !== null) return last;

    // As sa_createLiveScene makes one, so it is what the live page's + would
    // have made: a plain title to rename from the panel behind it.
    return createScene({ idStory: id.data, title: "New scene", userId: user.id }, tx);
  });
}

/** A transaction on the database, as db.transaction hands it to its callback. */
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The story's scene whose row changed last, or null for a story with none.
 * No owner check: its caller has made one, inside the transaction that holds
 * the story's lock.
 */
async function lastTouchedScene(tx: Transaction, idStory: number): Promise<number | null> {
  const [scene] = await tx
    .select({ idStoryScene: storyScenes.idStoryScene })
    .from(storyScenes)
    .where(eq(storyScenes.idStory, idStory))
    // Scenes written in one statement share an updated_at, so the id
    // breaks the tie.
    .orderBy(desc(storyScenes.updatedAt), desc(storyScenes.idStoryScene))
    .limit(1);
  return scene?.idStoryScene ?? null;
}

/**
 * The sitting a scene was played in, as a card and a panel both want it: the
 * number on its own, and the heading the Timeline would give it. Null on both
 * counts for a scene still waiting on the board, and for the row of a session
 * the view could not number, which would only happen mid-delete.
 */
function sessionOf(row: {
  idStorySession: number | null;
  sessionNumber: number | null;
  sessionTitle: string | null;
}): { sessionNumber: number | null; sessionHeading: string | null } {
  const heading = sessionHeadingOf(row);
  return { sessionNumber: heading === null ? null : row.sessionNumber, sessionHeading: heading };
}

/**
 * A page of the story's scenes, newest first, optionally narrowed by what the
 * Scenes search box holds.
 *
 * The search runs against story_scenes.search_text, the generated column the
 * database builds from the scene's status, title and description, so a
 * storyteller finds a scene by any of the three and by words the row holds
 * but the card does not show. It is a database search rather than a filter
 * over the rows already loaded, which would only ever search the first page.
 */
export async function sa_listStoryScenes(
  idStory: number,
  offset: number,
  query: string = "",
  statuses?: string[],
): Promise<StoryScene[]> {
  const user = await requireAccount();
  // A page, a search or a filter that is out of bounds is a bad request,
  // answered as a story that is not the caller's is: with nothing.
  const parsed = sceneListQuerySchema.safeParse({ offset, query, statuses });
  if (!parsed.success) return [];
  const { offset: skip, query: needle } = parsed.data;
  // Undefined is "no such filter", which is not the same as an empty list:
  // every status switched off above the search box asks for nothing, and
  // gets nothing.
  const shown = parsed.data.statuses;

  const id = idSchema.safeParse(idStory);
  if (!id.success) return [];
  if ((await ownedStory(user.id, id.data)) === null) return [];
  if (shown?.length === 0) return [];

  const matchesStory = eq(vStoryScenes.idStory, id.data);
  const rows = await db
    .select({
      idStoryScene: vStoryScenes.idStoryScene,
      idStorySession: vStoryScenes.idStorySession,
      status: vStoryScenes.status,
      statusAt: vStoryScenes.statusAt,
      kind: vStoryScenes.kind,
      sceneNumber: vStoryScenes.sceneNumber,
      length: vStoryScenes.length,
      title: vStoryScenes.sceneTitle,
      description: vStoryScenes.sceneDescription,
      sessionNumber: vStoryScenes.sessionNumber,
      sessionTitle: vStoryScenes.sessionTitle,
    })
    .from(vStoryScenes)
    .where(
      and(
        matchesStory,
        needle === "" ? undefined : ilike(vStoryScenes.searchText, likeContains(needle)),
        shown === undefined ? undefined : inArray(vStoryScenes.status, shown),
      ),
    )
    // Grouped by the sitting each scene belongs to, most recently touched
    // first, and a scene not yet in one comes before them all: it is the prep
    // still to be done, and Postgres sorts nulls first on a descending column
    // without being asked. Within a sitting, the workflow's own order — the
    // seed numbers statuses downwards, so descending runs from the status a
    // scene starts in to the one it ends in — and then the scene's own
    // updated_at, newest first, to break the remaining ties stably.
    .orderBy(
      desc(vStoryScenes.sessionUpdatedAt),
      desc(vStoryScenes.idStatus),
      desc(vStoryScenes.updatedAt),
      desc(vStoryScenes.idStoryScene),
    )
    .limit(SCENES_PAGE_SIZE)
    .offset(skip);

  return rows.map((row) => ({
    idStoryScene: row.idStoryScene!,
    idStorySession: row.idStorySession,
    status: row.status!,
    statusAt: row.statusAt,
    // The view's column is untyped, but the table's story_scenes_kind enum
    // holds it to SceneKind.
    kind: row.kind as SceneKind,
    sceneNumber: row.sceneNumber,
    length: row.length,
    title: row.title!,
    description: row.description,
    ...sessionOf(row),
  }));
}

/**
 * How many scenes the story has in all, for the count beside the Scenes
 * heading. Deliberately not narrowed by the search box: the heading says how
 * big the column is, not how much of it a query happens to match.
 */
export async function sa_countStoryScenes(idStory: number): Promise<number> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStory);
  if (!id.success) return 0;
  if ((await ownedStory(user.id, id.data)) === null) return 0;

  const [row] = await db
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(storyScenes)
    .where(eq(storyScenes.idStory, id.data));
  return row?.count ?? 0;
}

/**
 * A page of the story's elements of one kind, by name unless another of
 * ELEMENT_SORT_KEYS is asked for (elementOrderBy), optionally narrowed by
 * what that kind's search box holds and by the statuses still switched on
 * above it. The board gives each kind a column of its own; the run page's
 * library is what asks for another sort.
 *
 * The search runs against elements.search_text, the generated column the
 * database builds from the element's status, names, title, description,
 * notes and tags, so a storyteller finds an element by words the card does
 * not show. Each comes with its cover as the storyteller is shown it and how
 * many other pictures it holds, for the board's pills, and an Audio element
 * with its mode and its file's address, for the run screen's library.
 */
export async function sa_listStoryElements(
  idStory: number,
  kind: ElementKind,
  offset: number,
  query: string = "",
  statuses?: string[],
  sort: ElementSort = "name",
): Promise<StoryElement[]> {
  const user = await requireAccount();
  const parsed = elementListQuerySchema.safeParse({ offset, query, statuses, kind, sort });
  if (!parsed.success) return [];
  const { offset: skip, query: needle, kind: ofKind, sort: order } = parsed.data;
  // As in sa_listStoryScenes: undefined is no filter, an empty list is none.
  const shown = parsed.data.statuses;

  const id = idSchema.safeParse(idStory);
  if (!id.success) return [];
  if ((await ownedStory(user.id, id.data)) === null) return [];
  if (shown?.length === 0) return [];

  return db
    .select({
      idElement: elements.idElement,
      status: elements.status,
      name: elements.name,
      title: elements.title,
      description: elements.description,
      coverUrl: elementPictureUrl("elements"),
      coverFogCovered: elementPictureFogCovered("elements"),
      coverFogActive: elementPictureFogActive("elements"),
      otherPictures: elementOtherPictures("elements"),
      // An Audio element's file and mode, for the run screen's library to
      // audition it from the row.
      audioMode: elements.audioMode,
      audioUrl: listedAudioUrl("elements", ofKind),
    })
    .from(elements)
    .where(
      and(
        eq(elements.idStory, id.data),
        eq(elements.kind, ofKind),
        needle === "" ? undefined : ilike(elements.searchText, likeContains(needle)),
        shown === undefined ? undefined : inArray(elements.status, shown),
      ),
    )
    .orderBy(...elementOrderBy(order))
    .limit(ELEMENTS_PAGE_SIZE)
    .offset(skip);
}

/**
 * How many elements of each kind the story has, for the count beside each
 * kind's column heading; not narrowed by the search box, as
 * sa_countStoryScenes is not. A kind the story has none of counts zero.
 */
export async function sa_countStoryElements(idStory: number): Promise<Record<ElementKind, number>> {
  const user = await requireAccount();
  const counts = Object.fromEntries(ELEMENT_KINDS.map((kind) => [kind, 0])) as Record<
    ElementKind,
    number
  >;

  const id = idSchema.safeParse(idStory);
  if (!id.success) return counts;
  if ((await ownedStory(user.id, id.data)) === null) return counts;

  const rows = await db
    .select({ kind: elements.kind, count: sql<number>`count(*)`.mapWith(Number) })
    .from(elements)
    .where(eq(elements.idStory, id.data))
    .groupBy(elements.kind);
  for (const row of rows) {
    const kind = kindSchema.safeParse(row.kind);
    if (kind.success) counts[kind.data] = row.count;
  }
  return counts;
}

/**
 * One scene as its info panel shows it, or null when there is no such scene,
 * the id is unusable, or the caller is not the storyteller whose story it
 * belongs to. Everything the row holds: what the storyteller wrote, the
 * picture, and which sitting it was played in.
 *
 * The session is named the way the Timeline names it, counted in the same
 * opening order, so the two columns of the board agree on what session three
 * is.
 */
export async function sa_getStoryScene(idStoryScene: number): Promise<StorySceneDetail | null> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return null;

  const [row] = await db
    .select({
      idStoryScene: vStoryScenes.idStoryScene,
      idStorySession: vStoryScenes.idStorySession,
      status: vStoryScenes.status,
      statusAt: vStoryScenes.statusAt,
      sceneNumber: vStoryScenes.sceneNumber,
      length: vStoryScenes.length,
      title: vStoryScenes.sceneTitle,
      description: vStoryScenes.sceneDescription,
      startedAt: vStoryScenes.activeAt,
      idStory: vStoryScenes.idStory,
      // The scene's picture is an attachments row now, not a column of the
      // view; the key keeps its name because it still holds a url to show.
      imageLink: attachmentUrl("STORY_SCENE", "v_story_scenes", "id_story_scene"),
      sessionNumber: vStoryScenes.sessionNumber,
      sessionTitle: vStoryScenes.sessionTitle,
      owner: stories.idCreatedByUser,
      isPublic: stories.isPublic,
      isLookingForPlayers: stories.isLookingForPlayers,
      isActive: stories.isActive,
    })
    .from(vStoryScenes)
    .innerJoin(stories, eq(stories.idStory, vStoryScenes.idStory))
    .where(eq(vStoryScenes.idStoryScene, id.data))
    .limit(1);

  if (!row) return null;

  // The storyteller reads any scene of theirs. Anyone else reads only a
  // completed scene, and only of a story they may read: its players, or
  // anyone signed in when the story is public (db/story-access.ts). A scene
  // still waiting or in play is prep, and both it and a scene of a story the
  // caller has no part in get the same answer as a scene that is not there.
  // Only the storyteller may change it, which the page and the panel learn
  // from isStoryteller.
  const isStoryteller = row.owner === user.id;
  if (!isStoryteller) {
    if (row.status !== SCENE_LOCKED_STATUS) return null;
    const access = await storyAccess(user.id, {
      idStory: row.idStory!,
      idCreatedByUser: row.owner,
      isPublic: row.isPublic,
      isLookingForPlayers: row.isLookingForPlayers,
      isActive: row.isActive,
    });
    if (access === null) return null;
  }

  return {
    idStoryScene: row.idStoryScene!,
    idStorySession: row.idStorySession,
    status: row.status!,
    statusAt: row.statusAt,
    sceneNumber: row.sceneNumber,
    length: row.length,
    title: row.title!,
    description: row.description,
    imageLink: row.imageLink,
    startedAt: row.startedAt,
    idStory: row.idStory!,
    ...sessionOf(row),
    isStoryteller,
    elements: (
      await sceneItems(row.idStory!, row.idStoryScene!, isStoryteller ? [] : [SCENE_ELEMENT_HIDDEN])
    ).map((item) => sceneElementInfo(item, isStoryteller)),
  };
}

/**
 * An element of the scene as its info panel shows it (SceneElementInfo):
 * as written for the storyteller, and as the players' table labels it for a
 * player, the way toPlayItem does, with the description only while the
 * link's show_info allows it.
 */
function sceneElementInfo(
  { element, link }: SceneItemRow,
  isStoryteller: boolean,
): SceneElementInfo {
  const base = { idSceneElement: link.idSceneElement, kind: element.kind, status: link.status };
  if (isStoryteller) {
    return {
      ...base,
      label: element.name,
      detail: element.title || null,
      description: element.description,
    };
  }
  const showing = isElementShowing(link.elementShowing)
    ? link.elementShowing
    : DEFAULT_ELEMENT_SHOWING;
  const { label, detail } = pillText(
    {
      initial_name: element.initialName,
      name: element.name,
      title: element.title,
      label: link.label,
    },
    showing,
  );
  return { ...base, label, detail, description: link.showInfo ? element.description : null };
}

/**
 * The story's sittings, oldest first, as the scene form's select offers
 * them. Numbered by their place in that order, which is how the Timeline
 * numbers them, so "3. Kildealg" means the same sitting in both places.
 */
async function sessionOptions(idStory: number): Promise<SceneSessionOption[]> {
  const rows = await db
    .select({ idStorySession: storySessions.idStorySession, title: storySessions.title })
    .from(storySessions)
    .where(eq(storySessions.idStory, idStory))
    .orderBy(asc(storySessions.createdAt), asc(storySessions.idStorySession));
  return rows.map((row, index) => ({
    idStorySession: row.idStorySession,
    label: sessionHeading({ number: index + 1, title: row.title }),
  }));
}

/** The sittings a scene of this story may be put in; nothing for anyone but its storyteller. */
export async function sa_listSceneSessionOptions(idStory: number): Promise<SceneSessionOption[]> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStory);
  if (!id.success) return [];
  if ((await ownedStory(user.id, id.data)) === null) return [];

  return sessionOptions(id.data);
}

export type SceneFormResult = { ok: false; errors: Record<string, string> };

// What the edit actions answer for a scene in SCENE_LOCKED_STATUS: there is
// no field to put it on, so it goes on root, where the form shows it on top.
const SCENE_LOCKED_MESSAGE = "A completed scene can no longer be edited.";

/**
 * What a create action answers: ok once the row is in, so the board's dialog
 * can close and the column fetch it, or the errors for the form.
 */
export type CreateResult = { ok: true } | SceneFormResult;

/** What sa_createElement answers: the new element's id, for a caller that goes on to use it. */
export type CreateElementResult = { ok: true; idElement: number } | SceneFormResult;

/**
 * Parses the form, and checks that the sitting it names, if any, is one of
 * this story's: the select only offers those, but the id comes from the
 * browser like everything else.
 */
async function parseScene(
  idStory: number,
  input: unknown,
): Promise<{ values: SceneValues } | SceneFormResult> {
  const parsed = sceneSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };

  const { idStorySession } = parsed.data;
  if (idStorySession !== null) {
    const [session] = await db
      .select({ idStory: storySessions.idStory })
      .from(storySessions)
      .where(eq(storySessions.idStorySession, idStorySession))
      .limit(1);
    if (session?.idStory !== idStory) {
      return { ok: false, errors: { idStorySession: "That session is not part of this story." } };
    }
  }
  return { values: parsed.data };
}

/**
 * Validates and adds a scene to a story the caller created, from the board's
 * New scene dialog. The status is left to the column default, the workflow's
 * first. Field errors come back for the form; ok means the dialog can close
 * and the Scenes column load the new scene.
 */
export async function sa_createStoryScene(idStory: number, input: unknown): Promise<CreateResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success || (await ownedStory(user.id, id.data)) === null) {
    return { ok: false, errors: { root: STORY_NOT_YOURS } };
  }

  const parsed = await parseScene(id.data, input);
  if (!("values" in parsed)) return parsed;

  const { values } = parsed;
  await createScene({
    idStory: id.data,
    title: values.title,
    description: values.description,
    idStorySession: values.idStorySession,
    userId: user.id,
  });

  return { ok: true };
}

/**
 * A scene as the edit form holds it, with the story it belongs to and the
 * sittings that story has, or null when there is no such scene, the id is
 * unusable, or the caller is not its storyteller. `locked` is true for a
 * scene in SCENE_LOCKED_STATUS, which the form shows but will not save;
 * `status` is what the form's pill starts from.
 */
export async function sa_getStorySceneForEdit(idStoryScene: number): Promise<{
  idStory: number;
  status: string;
  kind: SceneKind;
  locked: boolean;
  values: { title: string; description: string; idStorySession: number | null };
  sessions: SceneSessionOption[];
} | null> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return null;

  // A read: the form shows a complete scene, locked, so the lock is set aside here.
  const owned = await ownedScene(user.id, id.data, { allowLocked: true });
  if (!owned.ok) return null;
  const row = owned.scene;

  return {
    idStory: row.idStory,
    status: row.status,
    kind: row.kind,
    locked: row.status === SCENE_LOCKED_STATUS,
    // "" rather than null for the textarea, as sa_getStoryForEdit does.
    values: {
      title: row.title,
      description: row.description ?? "",
      idStorySession: row.idStorySession,
    },
    sessions: await sessionOptions(row.idStory),
  };
}

/**
 * Validates and saves the edit form over a scene on a story the caller
 * created, then goes back to the story's Prep Work board, or to `returnTo`
 * when the form was opened from somewhere else (a scene's preview): a path
 * of this site only, anything else being the board (safeRedirect). A scene
 * in SCENE_LOCKED_STATUS is refused (ownedScene): it has been played out,
 * and the card offers no edit for it. The status check is repeated in the
 * UPDATE's WHERE, so a scene completed between the read and the write is not
 * overwritten. A scene that is not the caller's comes back as `root`, as
 * the lock does. Every table is told the scene changed.
 */
export async function sa_updateStoryScene(
  idStoryScene: number,
  input: unknown,
  returnTo?: string,
): Promise<SceneFormResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return { ok: false, errors: { root: SCENE_NOT_YOURS } };
  const owned = await ownedScene(user.id, id.data);
  if (!owned.ok) {
    const root = owned.reason === "locked" ? SCENE_LOCKED_MESSAGE : SCENE_NOT_YOURS;
    return { ok: false, errors: { root } };
  }
  const row = owned.scene;

  const parsed = await parseScene(row.idStory, input);
  if (!("values" in parsed)) return parsed;

  const { values } = parsed;
  // An intro opens the session it was made in, so it is not moved to another.
  if (row.kind === SCENE_KIND_INTRO && values.idStorySession !== row.idStorySession) {
    return {
      ok: false,
      errors: { idStorySession: "An introduction stays in the session it was made in." },
    };
  }
  const updated = await db
    .update(storyScenes)
    .set({
      sceneTitle: values.title,
      sceneDescription: values.description || null,
      idStorySession: values.idStorySession,
      idUpdatedByUser: user.id,
    })
    .where(
      and(
        eq(storyScenes.idStoryScene, id.data),
        sql`${storyScenes.status} <> ${SCENE_LOCKED_STATUS}`,
      ),
    )
    .returning({ idStoryScene: storyScenes.idStoryScene });
  if (updated.length === 0) {
    return { ok: false, errors: { root: SCENE_LOCKED_MESSAGE } };
  }
  // The scene's text may be what a table is showing; every table reads it
  // afresh, as it does after the panel behind the scene's title saves.
  publishLater(() => publishSceneChanged(row.idStory));

  redirect(safeRedirect(returnTo, `/stories/${row.idStory}/library`));
}

export type DeleteSceneResult = { ok: true } | { ok: false; error: string };

/**
 * The board's Delete on a scene card: removes the scene from its story,
 * completed or not. A completed scene is the record of what was played, but
 * it is the storyteller's to take out; the card asks them first. The database
 * does the rest: a session that was on it is left on no scene
 * (story_sessions.id_story_scene is ON DELETE SET NULL), its links to
 * elements go (scene_elements.id_story_scene is ON DELETE CASCADE) while the
 * elements stay, its links to other scenes go (story_scene_links, both
 * columns ON DELETE CASCADE) while those scenes stay, and its uses of
 * attachments go by trigger
 * (tr_ad_story_scenes_attachment_uses) while the files stay the story's.
 *
 * Refused for a scene that is not there or is on someone else's story,
 * alike, as sa_getStorySceneForEdit answers both with null.
 */
export async function sa_deleteStoryScene(idStoryScene: number): Promise<DeleteSceneResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStoryScene);
  if (!id.success) return { ok: false, error: SCENE_NOT_YOURS };

  // A complete scene is the storyteller's to take out, so the lock is set aside.
  const owned = await ownedScene(user.id, id.data, { allowLocked: true });
  if (!owned.ok) return { ok: false, error: SCENE_NOT_YOURS };
  const row = owned.scene;

  // Asked before the delete, since afterwards the session no longer names
  // the scene: a table playing it is told to reload onto no scene, and a
  // table elsewhere is told nothing, as with any other change to preparation.
  const wasCurrent = (await currentScene(row.idStory))?.idStoryScene === id.data;
  await db.delete(storyScenes).where(eq(storyScenes.idStoryScene, id.data));
  if (wasCurrent) publishLater(() => publishSceneChanged(row.idStory));
  return { ok: true };
}

export type ElementFormResult = SceneFormResult;

/** What the element form needs to draw stat blocks: the story's own system, and every system that has stats. */
export type StatBlockSystems = { storySystem: number | null; systems: StatBlockSystem[] };

/**
 * For the element form: the story's system, so a new element starts with
 * that system's block, and every system with stats, for the cards and the
 * "add a stat block" select. The story's system is only told to its
 * storyteller; the systems are reference data anyone signed in may read.
 */
export async function sa_listStatBlockSystems(idStory: number): Promise<StatBlockSystems> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  const story = id.success ? await ownedStory(user.id, id.data) : null;
  return {
    storySystem: story?.idSystem ?? null,
    // The story's own copy of its system's definition, when it has one, is
    // the storyteller's to see, as the story's system is.
    systems: await statBlockSystems(story?.idStory ?? null),
  };
}

/**
 * The blocks a form posted, checked against their systems' definitions (the
 * story's own copy standing in for its system's), or the field errors keyed
 * under statBlocks as the form names its inputs. Nothing when the form
 * posted none.
 */
async function parseStatBlocks(
  idStory: number,
  posted: Record<string, unknown> | undefined,
): Promise<{ blocks: StatBlocks | undefined } | SceneFormResult> {
  if (posted === undefined) return { blocks: undefined };
  const parsed = statBlocksSchema(await statBlockSystems(idStory)).safeParse(posted);
  if (!parsed.success) {
    return { ok: false, errors: formErrors(parsed.error, ["statBlocks"]) };
  }
  return { blocks: parsed.data };
}

/**
 * Validates and adds an element to a story the caller created, from the
 * board's New element dialog. The status is left to the column default, the
 * workflow's first. Field errors come back for the form; ok means the dialog
 * can close and the element's kind column load it, and comes with the new
 * element's id, which the MCP server's create_element hands on.
 *
 * An `idAudioAttachment` beside the fields is the audio file the form's
 * audio field uploaded into the story's pool, or chose from it, before the
 * element existed: the new element's audio (setElementAudio), in the same
 * transaction as the insert, so an element is never made without the file
 * it was given. Only an Audio element takes one, and only one of the
 * story's finished audio files (newElementAudio).
 */
export async function sa_createElement(
  idStory: number,
  input: unknown,
): Promise<CreateElementResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idStory);
  if (!id.success || (await ownedStory(user.id, id.data)) === null) {
    return { ok: false, errors: { root: STORY_NOT_YOURS } };
  }

  const parsed = elementSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };
  const values = parsed.data;
  const statBlocks = await parseStatBlocks(id.data, values.statBlocks);
  if ("ok" in statBlocks) return statBlocks;
  const audio = await newElementAudio(id.data, values.kind, input);
  if (!audio.ok) return { ok: false, errors: { root: audio.error } };

  const idElement = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(elements)
      .values({
        idStory: id.data,
        ...elementColumns(values),
        statBlocks: statBlocks.blocks ?? {},
        idCreatedByUser: user.id,
        idUpdatedByUser: user.id,
      })
      .returning({ idElement: elements.idElement });
    if (audio.idAttachment !== null) {
      await setElementAudio(tx, created.idElement, audio.idAttachment, user.id);
    }
    return created.idElement;
  });

  return { ok: true, idElement };
}

export type CreateAudioElementResult =
  { ok: true; idElement: number } | { ok: false; error: string };

/**
 * The library's Audio tab's upload: an Audio element made from one of the
 * story's finished audio files, once it has gone up into the story's pool,
 * so several files dropped together become several elements with no form
 * between. The element is named for the file, without its extension, plays
 * as the default mode (an effect) and takes the file as its audio in the
 * same transaction (setElementAudio), as sa_createElement gives a new
 * element its file. It is the story's alone, in no scene; its name, mode
 * and the rest are changed where any element's are.
 */
export async function sa_createAudioElementFromFile(
  idStory: number,
  idAttachment: number,
): Promise<CreateAudioElementResult> {
  const user = await requireAccount();
  const story = idSchema.safeParse(idStory);
  const file = idSchema.safeParse(idAttachment);
  if (!story.success || (await ownedStory(user.id, story.data)) === null) {
    return { ok: false, error: STORY_NOT_YOURS };
  }
  if (!file.success || !(await isStoryAudio(story.data, file.data))) {
    return { ok: false, error: NOT_THIS_STORYS_AUDIO };
  }

  const [row] = await db
    .select({ fileName: attachments.fileName })
    .from(attachments)
    .where(eq(attachments.idAttachment, file.data))
    .limit(1);
  const idElement = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(elements)
      .values({
        idStory: story.data,
        kind: "AUDIO",
        name: audioElementName(row?.fileName ?? null),
        audioMode: DEFAULT_AUDIO_MODE,
        idCreatedByUser: user.id,
        idUpdatedByUser: user.id,
      })
      .returning({ idElement: elements.idElement });
    await setElementAudio(tx, created.idElement, file.data, user.id);
    return created.idElement;
  });
  return { ok: true, idElement };
}

/**
 * An element as the edit form holds it, with the story it belongs to, or null
 * when there is no such element, the id is unusable, or the caller is not its
 * storyteller. The nullable columns come back as "" for the inputs, as
 * sa_getStorySceneForEdit's do.
 */
export async function sa_getElementForEdit(idElement: number): Promise<{
  idStory: number;
  values: {
    kind: ElementKind;
    name: string;
    initialName: string;
    title: string;
    description: string;
    notes: string;
    privateNotes: string;
    url: string;
    urlText: string;
    /** How an Audio element plays; null for every other kind. */
    audioMode: AudioMode | null;
    /** As stored; the form reads each stat against its definition (lib/stat-blocks.ts). */
    statBlocks: StatBlocks;
  };
} | null> {
  const user = await requireAccount();

  const id = idSchema.safeParse(idElement);
  if (!id.success) return null;

  const [row] = await db
    .select({
      idStory: elements.idStory,
      kind: elements.kind,
      name: elements.name,
      initialName: elements.initialName,
      title: elements.title,
      description: elements.description,
      notes: elements.notes,
      privateNotes: elements.privateNotes,
      url: elements.url,
      urlText: elements.urlText,
      audioMode: elements.audioMode,
      statBlocks: elements.statBlocks,
      owner: stories.idCreatedByUser,
    })
    .from(elements)
    .innerJoin(stories, eq(stories.idStory, elements.idStory))
    .where(eq(elements.idElement, id.data))
    .limit(1);
  if (!row || row.owner !== user.id) return null;

  return {
    idStory: row.idStory,
    values: {
      // The column is the elements_kind enum, so it is always one of these.
      kind: kindSchema.parse(row.kind),
      name: row.name,
      initialName: row.initialName ?? "",
      title: row.title ?? "",
      description: row.description ?? "",
      notes: row.notes ?? "",
      privateNotes: row.privateNotes ?? "",
      url: row.url ?? "",
      urlText: row.urlText ?? "",
      audioMode: row.audioMode,
      statBlocks: readStatBlocks(row.statBlocks),
    },
  };
}

export type DeleteElementResult = { ok: true; idStory: number } | { ok: false; error: string };

/**
 * The edit page's Delete: removes an element from its story entirely. The
 * database takes its links to scenes with it (scene_elements.id_element is
 * ON DELETE CASCADE), so it leaves every scene's play space too. Its
 * picture is only pointed at (elements.id_attachment), so the attachment
 * stays in its story's or scene's list. The story comes back for the page
 * to go to its board.
 *
 * Refused for an element that is not there or is on someone else's story,
 * alike, as sa_getElementForEdit answers both with null.
 *
 * An Audio element's sound stops at the players' tables: its links in the
 * scene being played are read before the delete takes them, and each is
 * then said to be gone (publishSceneElementRemoved), which stops a shown
 * track with its pill and, its element gone, says the link has no sound, so
 * a hidden track stops too.
 */
export async function sa_deleteElement(idElement: number): Promise<DeleteElementResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idElement);
  if (!id.success) return { ok: false, error: ELEMENT_NOT_YOURS };
  const row = await ownedElement(user.id, id.data);
  if (!row) return { ok: false, error: ELEMENT_NOT_YOURS };

  const played = row.kind === "AUDIO" ? await currentScene(row.idStory) : null;
  const idStoryScene = played?.idStoryScene ?? null;
  const sounding =
    idStoryScene === null
      ? []
      : (await sceneLinksOf(idStoryScene, id.data)).map((idSceneElement) => ({
          idStoryScene,
          idSceneElement,
        }));

  await db.delete(elements).where(eq(elements.idElement, id.data));
  // With the row gone, the players' table is told it is not in the current
  // scene, which is what publishElementChanged says of an element it cannot
  // find there.
  publishLater(() => publishElementChanged(row.idStory, id.data));
  for (const link of sounding) {
    publishLater(() =>
      publishSceneElementRemoved(row.idStory, link.idStoryScene, id.data, link.idSceneElement),
    );
  }
  return { ok: true, idStory: row.idStory };
}

/**
 * Validates and saves the edit form over an element on a story the caller
 * created, then goes back to the story's Prep Work board. The kind may
 * change, which moves the element to that kind's column; an element that
 * stops being Audio loses its mode with it (elementColumns), and keeps its
 * audio file's use, so a change back plays the same file. An element that is
 * not the caller's comes back as `root`. Every table is sent the element.
 * One that stops being Audio stops playing too: its links are written as
 * paused where they stand in the same transaction; one changed between
 * Effect and Background stops as well, its links back at the start
 * (soundStopOnEdit, stopSound). Either way the players' tables are told its
 * sound is gone (publishElementAudioGone).
 */
export async function sa_updateElement(
  idElement: number,
  input: unknown,
): Promise<ElementFormResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idElement);
  if (!id.success) return { ok: false, errors: { root: ELEMENT_NOT_YOURS } };
  const row = await ownedElement(user.id, id.data);
  if (!row) return { ok: false, errors: { root: ELEMENT_NOT_YOURS } };

  const parsed = elementSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };
  const values = parsed.data;
  const statBlocks = await parseStatBlocks(row.idStory, values.statBlocks);
  if ("ok" in statBlocks) return statBlocks;

  // The blocks are written per system: the keys the form took off go, the
  // blocks it carries replace the stored ones, and a system the form never
  // showed is left as it was. Within one system the form's block replaces
  // the stored one whole, which is last write wins against the table: an
  // edit page left open through a session and saved afterwards puts that
  // system's pools back as they were. Accepted for now; a per-stat merge is
  // the change if it bites.
  // Spelled out as ARRAY[...] rather than bound as one parameter, which the
  // driver would flatten into its elements.
  const removed = sql.join(
    (values.removedSystems ?? []).map((idSystem) => sql`${String(idSystem)}`),
    sql`, `,
  );
  const columns = elementColumns(values);
  const stop = soundStopOnEdit(row, columns);
  await db.transaction(async (tx) => {
    await tx
      .update(elements)
      .set({
        ...columns,
        ...(statBlocks.blocks !== undefined
          ? {
              statBlocks: sql`(${elements.statBlocks} - ARRAY[${removed}]::text[]) || ${JSON.stringify(statBlocks.blocks)}::jsonb`,
            }
          : {}),
        idUpdatedByUser: user.id,
      })
      .where(eq(elements.idElement, id.data));
    await stopSound(tx, id.data, stop);
  });
  // The element may be in the scene being played; every table is sent it
  // as it now is, as the run table's edit sends it.
  publishLater(() => publishElementChanged(row.idStory, id.data));
  if (stop !== null) publishLater(() => publishElementAudioGone(row.idStory, id.data));

  redirect(`/stories/${row.idStory}/library`);
}
