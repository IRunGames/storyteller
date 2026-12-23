import { and, asc, eq, ne, sql } from "drizzle-orm";
import { elementViewOf } from "@/lib/element-view";
import { db } from "./index";
import {
  annotatedForStoryteller,
  elementPictureCount,
  linkPictureCount,
  attachmentUrl,
  sceneElementFogActive,
  sceneElementFogCovered,
  sceneElementImageUrl,
} from "./attachment-url";
import { elementAudioUrl } from "./element-audio";
import { sceneElements, storyScenes, vSceneElements } from "./schema";
import { readPlaybackInfo, type AudioMode } from "@/lib/audio";
import { ELEMENT_KINDS, isElementKind } from "@/lib/elements";
import { toPublicAudio } from "@/lib/realtime/events";
import {
  DEFAULT_ELEMENT_SHOWING,
  isElementShowing,
  pillLink,
  pillText,
  playItemKey,
  type SceneItem,
} from "@/lib/scene-elements";
import { EMPTY_PLAY_SPACE, type RunPlaySpace } from "@/lib/run";
import { readStatBlocks } from "@/lib/stat-block-schemas";
import { healthLevel, type StatBlockSystem } from "@/lib/stat-blocks";
import { storyTemplate } from "./stat-block-systems";

// The storyteller's read model of a scene: its play space and the pills in
// it, built from v_scene_elements. The run table's actions build it after
// every write that hands a pill back, so it lives here, outside any "use
// server" module, where the actions split by concern can all reach it.

/**
 * Whether a link carries any stat block: its jsonb has a key. Read beside
 * the view's columns, which do not carry the blocks themselves; the view's
 * row is named by its table, as attachmentUrl names its source, since the
 * select list leaves columns bare.
 */
export function linkHasStatBlocks(source: string) {
  return sql<boolean>`(
    select link.stat_blocks <> '{}'::jsonb
    from ${sceneElements} link
    where link.id_scene_element = ${sql.identifier(source)}.id_scene_element
  )`;
}

/**
 * A link's stat blocks, raw, read beside the view's columns as
 * linkHasStatBlocks is, for its pill's health drop (healthLevel).
 */
export function linkStatBlocks(source: string) {
  return sql<unknown>`(
    select link.stat_blocks
    from ${sceneElements} link
    where link.id_scene_element = ${sql.identifier(source)}.id_scene_element
  )`;
}

/**
 * What a pill's sound is built from (storytellerAudio), beside the element's
 * kind: read with everything else a pill shows (linkedColumns), and alone
 * for a write that builds its pill from what it has in hand (linkAudio).
 */
const audioColumns = {
  kind: vSceneElements.kind,
  audioMode: vSceneElements.audioMode,
  playbackInfo: vSceneElements.playbackInfo,
  audioUrl: elementAudioUrl("v_scene_elements"),
};

/** Everything a pill shows, as one row of v_scene_elements carries it: the select list, used whole. */
export const linkedColumns = {
  ...audioColumns,
  idElement: vSceneElements.idElement,
  name: vSceneElements.name,
  initialName: vSceneElements.initialName,
  title: vSceneElements.title,
  tags: vSceneElements.tags,
  status: vSceneElements.status,
  showing: vSceneElements.elementShowing,
  showInfo: vSceneElements.showInfo,
  imageUrl: sceneElementImageUrl("v_scene_elements", "v_scene_elements"),
  annotated: annotatedForStoryteller("v_scene_elements", "v_scene_elements"),
  fogCovered: sceneElementFogCovered("v_scene_elements", "v_scene_elements"),
  fogActive: sceneElementFogActive("v_scene_elements", "v_scene_elements"),
  scenePictureCount: linkPictureCount("v_scene_elements"),
  elementPictureCount: elementPictureCount("v_scene_elements"),
  url: vSceneElements.elementUrl,
  urlText: vSceneElements.elementUrlText,
  sceneUrl: vSceneElements.url,
  sceneUrlText: vSceneElements.urlText,
  idSceneElement: vSceneElements.idSceneElement,
  hasStatBlocks: linkHasStatBlocks("v_scene_elements"),
  statBlocks: linkStatBlocks("v_scene_elements"),
  label: vSceneElements.label,
};

/**
 * One row as linkedColumns selects it: every field as the view's column has
 * it, nullable, since the view's columns are all nullable to Drizzle. Spelled
 * out rather than inferred from the select, so a reader sees the shape.
 */
export type LinkedViewRow = {
  idElement: number | null;
  kind: string | null;
  name: string | null;
  initialName: string | null;
  title: string | null;
  tags: string[] | null;
  status: string | null;
  showing: string | null;
  showInfo: boolean | null;
  imageUrl: string | null;
  annotated: boolean | null;
  fogCovered: boolean | null;
  fogActive: boolean | null;
  scenePictureCount: number | null;
  elementPictureCount: number | null;
  url: string | null;
  urlText: string | null;
  sceneUrl: string | null;
  sceneUrlText: string | null;
  idSceneElement: number | null;
  hasStatBlocks: boolean | null;
  /** The link's stat blocks as stored, for its health drop. */
  statBlocks: unknown;
  label: string | null;
  /** The element's audio mode, the link's saved playback, and the file's address (storytellerAudio). */
  audioMode: AudioMode | null;
  playbackInfo: unknown;
  audioUrl: string | null;
};

/**
 * What linkedItem is built from: the element's fields and the link's. Every
 * field is here; the builders below fill the ones a read did not have.
 */
export type LinkedRow = {
  idElement: number;
  kind: string;
  name: string;
  initialName: string | null;
  title: string | null;
  tags: string[];
  status: string;
  showing: string | null;
  /** Whether the players see its description; the column's default when not read. */
  showInfo: boolean | null;
  /** The picture the pill shows: the link's own cover in this scene, else the element's. */
  imageUrl: string | null;
  /** Whether that picture is the element's annotated one (annotatedForStoryteller). */
  annotated: boolean | null;
  /** Whether that picture is a players' copy covered in fog (sceneElementFogCovered). */
  fogCovered: boolean | null;
  /** Whether that picture is a players' copy with fog on it anywhere (sceneElementFogActive). */
  fogActive: boolean | null;
  /** How many pictures the link has of its own and the element of its own (SceneItem.pictureCounts). */
  scenePictureCount: number | null;
  elementPictureCount: number | null;
  /** The element's external link, and the link's own for this scene (pillLink). */
  url: string | null;
  urlText: string | null;
  sceneUrl: string | null;
  sceneUrlText: string | null;
  /** The link's own id and whether it carries a stat block. */
  idSceneElement: number | null;
  hasStatBlocks: boolean | null;
  /** How full the link's health indicator is (healthLevel); null for no drop. */
  health: number | null;
  /** The link's own label (scene_elements.label), one of the fields the pill may show. */
  label: string | null;
  /**
   * An Audio element's playback with its Play for players switch
   * (SceneItem.audio): null for one with no file, absent for any other kind.
   * A write building its row by hand reads it with linkAudio.
   */
  audio?: SceneItem["audio"];
};

/**
 * A LinkedRow from whatever a write has in hand: the fields it knows, with
 * the rest absent, which reads as "none" or "the default". The five places
 * that used to build the seventeen fields by hand each pass what they have.
 */
export function linkedRowOf(
  known: Pick<LinkedRow, "idElement" | "kind" | "name"> & Partial<LinkedRow>,
): LinkedRow {
  return {
    initialName: null,
    title: null,
    tags: [],
    status: "",
    showing: null,
    showInfo: null,
    imageUrl: null,
    annotated: null,
    fogCovered: null,
    fogActive: null,
    scenePictureCount: null,
    elementPictureCount: null,
    url: null,
    urlText: null,
    sceneUrl: null,
    sceneUrlText: null,
    idSceneElement: null,
    hasStatBlocks: null,
    health: null,
    label: null,
    ...known,
  };
}

/**
 * A row of v_scene_elements as a LinkedRow, or null for one with no element
 * behind it, which the view's nullable columns allow in type though a link
 * always has its element. The link's health is read against the story's
 * template (storyTemplate).
 */
export function fromViewRow(
  row: LinkedViewRow,
  template: Pick<StatBlockSystem, "idSystem" | "definition"> | null,
): LinkedRow | null {
  if (row.idElement === null || row.kind === null || row.name === null) return null;
  return linkedRowOf({
    idElement: row.idElement,
    kind: row.kind,
    name: row.name,
    initialName: row.initialName,
    title: row.title,
    tags: row.tags ?? [],
    status: row.status ?? "",
    showing: row.showing,
    showInfo: row.showInfo,
    imageUrl: row.imageUrl,
    annotated: row.annotated,
    fogCovered: row.fogCovered,
    fogActive: row.fogActive,
    scenePictureCount: row.scenePictureCount,
    elementPictureCount: row.elementPictureCount,
    url: row.url,
    urlText: row.urlText,
    sceneUrl: row.sceneUrl,
    sceneUrlText: row.sceneUrlText,
    idSceneElement: row.idSceneElement,
    hasStatBlocks: row.hasStatBlocks,
    health: healthLevel(template, readStatBlocks(row.statBlocks)),
    label: row.label,
    audio: storytellerAudio(row),
  });
}

/**
 * An Audio element's sound as the storyteller's pill holds it: what every
 * table is told (toPublicAudio, so an effect reads as not playing), with
 * the link's Play for players switch as stored, since the storyteller's own
 * table plays the sound whether the players hear it or not. Null for an
 * Audio element with no file yet, undefined for every other kind: an
 * element changed to another kind keeps its audio-tagged file, so the kind
 * is checked, not the file. Exported for the playback action
 * (sa_setSceneElementAudio), which builds the state it answers from the row
 * it has just written rather than keeping a second copy of these rules.
 */
export function storytellerAudio(
  row: Pick<LinkedViewRow, "kind" | "audioMode" | "playbackInfo" | "audioUrl">,
): SceneItem["audio"] {
  if (row.kind !== "AUDIO" || row.audioMode === null) return undefined;
  if (row.audioUrl === null) return null;
  return {
    ...toPublicAudio(row, row.audioMode, row.audioUrl),
    forPlayers: readPlaybackInfo(row.playbackInfo).forPlayers,
  };
}

/**
 * One link's sound as the storyteller's pill holds it (storytellerAudio),
 * read as committed, for the writes that build the pill they hand back from
 * what they have in hand (linkedRowOf) rather than reading it back whole:
 * a new element's file is given in the same transaction, and an edit may
 * change the kind, so the write's own values do not say it. Undefined for a
 * link that is not the story's, as for an element that is not Audio.
 */
export async function linkAudio(
  idStory: number,
  idSceneElement: number,
): Promise<SceneItem["audio"]> {
  const [row] = await db
    .select(audioColumns)
    .from(vSceneElements)
    .where(
      and(eq(vSceneElements.idSceneElement, idSceneElement), eq(vSceneElements.idStory, idStory)),
    )
    .limit(1);
  return row ? storytellerAudio(row) : undefined;
}

/**
 * An element linked to the scene, as the play space holds it. The pill is
 * labelled with whichever field the link's element_showing names, the
 * element's initial name for a new link and the link's own label for a copy,
 * falling back to the name when that field is empty (pillText).
 * `showing` is null or unknown only for a row read before the column
 * existed, and shows the default. Keyed by the link as well as the element
 * (playItemKey), since an element may be in the scene more than once.
 */
export function linkedItem(row: LinkedRow): SceneItem {
  const fields = {
    initial_name: row.initialName,
    name: row.name,
    title: row.title,
    label: row.label,
  };
  const showing = isElementShowing(row.showing) ? row.showing : DEFAULT_ELEMENT_SHOWING;
  const { label, detail } = pillText(fields, showing);
  return {
    key: playItemKey(row.kind, row.idElement, row.idSceneElement),
    kind: row.kind as SceneItem["kind"],
    label,
    detail,
    imageUrl: row.imageUrl,
    ...(row.annotated ? { annotated: true } : {}),
    ...(row.fogCovered ? { fogCovered: true } : {}),
    ...(row.fogActive ? { fogActive: true } : {}),
    ...(row.scenePictureCount === null && row.elementPictureCount === null
      ? {}
      : {
          pictureCounts: {
            scene: row.scenePictureCount ?? 0,
            element: row.elementPictureCount ?? 0,
          },
        }),
    sceneTags: row.tags,
    sceneStatus: row.status,
    showInfo: row.showInfo ?? true,
    ...(row.idSceneElement == null ? {} : { idSceneElement: row.idSceneElement }),
    hasStatBlocks: row.hasStatBlocks ?? false,
    ...(row.health === null ? {} : { health: row.health }),
    link: pillLink(
      { url: row.sceneUrl, urlText: row.sceneUrlText },
      { url: row.url, urlText: row.urlText },
    ),
    fields,
    showing,
    ...(row.audio === undefined ? {} : { audio: row.audio }),
  };
}

/**
 * One link of a scene of the story with everything its pill shows, read for
 * a write that hands the pill back (the stacks menu's move), or null
 * when the link is not the scene's. The story is checked because nothing in
 * the database holds a link's element to the scene's story.
 */
export async function linkedRow(
  idStory: number,
  idStoryScene: number,
  idSceneElement: number,
): Promise<LinkedRow | null> {
  const [row] = await db
    .select(linkedColumns)
    .from(vSceneElements)
    .where(
      and(
        eq(vSceneElements.idStoryScene, idStoryScene),
        eq(vSceneElements.idSceneElement, idSceneElement),
        eq(vSceneElements.idStory, idStory),
      ),
    )
    .limit(1);
  return row ? fromViewRow(row, await storyTemplate(idStory)) : null;
}

/**
 * The element's links to a scene of the story other than `idSceneElement`,
 * each as its pill now is, in the order they were made: read after an edit
 * of one copy (sa_updateSceneElement), which changes the element every copy
 * shows and none of the others' own fields. Empty for an element in the
 * scene once.
 */
export async function elementCopies(
  idStory: number,
  idStoryScene: number,
  idElement: number,
  idSceneElement: number,
): Promise<SceneItem[]> {
  const rows = await db
    .select(linkedColumns)
    .from(vSceneElements)
    .where(
      and(
        eq(vSceneElements.idStoryScene, idStoryScene),
        eq(vSceneElements.idElement, idElement),
        ne(vSceneElements.idSceneElement, idSceneElement),
        eq(vSceneElements.idStory, idStory),
      ),
    )
    .orderBy(asc(vSceneElements.idSceneElement));
  if (rows.length === 0) return [];
  const template = await storyTemplate(idStory);
  return rows
    .map((row) => fromViewRow(row, template))
    .filter((row): row is LinkedRow => row !== null)
    .map(linkedItem);
}

/**
 * The play space for one scene of the story: its tags and cover, and the
 * elements brought into it (scene_elements) in the kinds' order, People to
 * Ephemera, as the library tabs list them, and by name within a kind. The
 * elements' keys are the library's own, so one already here cannot be added
 * again from the library. Empty for a scene that is not the story's.
 */
export async function spaceFor(idStory: number, idStoryScene: number): Promise<RunPlaySpace> {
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
    .where(and(eq(storyScenes.idStoryScene, idStoryScene), eq(storyScenes.idStory, idStory)))
    .limit(1);
  if (!scene) return EMPTY_PLAY_SPACE;

  const rows = await db
    .select(linkedColumns)
    .from(vSceneElements)
    .where(
      and(
        eq(vSceneElements.idStoryScene, scene.idStoryScene),
        // Nothing in the database holds a link's element to the scene's
        // story, so a link to another story's element is not this scene's.
        eq(vSceneElements.idStory, idStory),
      ),
    )
    .orderBy(asc(vSceneElements.name), asc(vSceneElements.idElement));

  const order = (kind: string) => ELEMENT_KINDS.indexOf(kind as (typeof ELEMENT_KINDS)[number]);
  const template = await storyTemplate(idStory);
  const linked = rows
    .map((row) => fromViewRow(row, template))
    .filter((row): row is LinkedRow => row !== null && isElementKind(row.kind))
    .sort((a, b) => order(a.kind) - order(b.kind))
    .map(linkedItem);

  return {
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
    inPlay: linked,
  };
}
