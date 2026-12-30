// What the MCP server's read and write tools both need (docs/mcp.md): the
// ids every tool takes, the check that a story is the caller's to tell,
// and whether a scene is the one at the table.
import * as z from "zod";
import { sa_getElementDetail } from "@/components/elements/actions";
import { sa_getStorySceneForEdit } from "@/components/prep/actions";
import { sa_listSceneLinks } from "@/components/scene-elements/actions";
import { sa_getSessionForEdit } from "@/components/stories/actions";
import { currentScene } from "@/db/scene-items";
import { ownedStory } from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import { MCP_HOLDER_AT_TABLE, MCP_NOT_THIS_STORYS } from "@/lib/messages";
import type { SceneItem } from "@/lib/scene-elements";

// Any whole number: a row a seed made has an id below zero (every game
// system's is), and an id that names nothing is refused where it is looked up.
export const id = (what: string) => z.int32().describe(what);

/** The longest a title, a name or a label may be, and a description, notes or summary. */
export const SHORT_TEXT = 200;
export const LONG_TEXT = 8000;
export const LINK_TEXT = 2000;

/** A text an action takes, null for none, held to the length its column takes. */
export const textOf = (max: number) => z.string().max(max).nullable();

/** How many rows a list answers at most in one call, and when the call does not say. */
export const PAGE_MAX = 50;
export const pageInput = {
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("How many rows to skip: 0 for the first page, then nextOffset from the last answer."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PAGE_MAX)
    .default(10)
    .describe(`How many rows to answer, 1 to ${PAGE_MAX}.`),
};

export type Page<Row> = { rows: Row[]; hasMore: boolean; nextOffset: number | null };

/**
 * One page of a list an action reads a fixed number of rows of at a time:
 * the action is asked again from where its last answer ended until the page
 * is full and one row past it, which is what says whether there is more.
 */
export async function pageOf<Row>(
  offset: number,
  limit: number,
  read: (offset: number) => Promise<Row[]>,
): Promise<Page<Row>> {
  const rows: Row[] = [];
  while (rows.length <= limit) {
    const more = await read(offset + rows.length);
    if (more.length === 0) break;
    rows.push(...more);
  }
  return slice(rows, 0, limit, offset);
}

/** One page cut from rows already read whole. */
export function slice<Row>(all: Row[], from: number, limit: number, offset = from): Page<Row> {
  const hasMore = all.length > from + limit;
  return {
    rows: all.slice(from, from + limit),
    hasMore,
    nextOffset: hasMore ? offset + limit : null,
  };
}

/**
 * A placement, named the one way every tool names it: the scene and the
 * placement's own id (idSceneElement), both from get_scene.
 */
export const placementInput = z
  .object({
    idStoryScene: id("The scene the element is placed in."),
    idSceneElement: id("The placement's id, from get_scene."),
  })
  .describe("One placement of an element: the scene it is in and its idSceneElement.");

export type PlacementInput = z.infer<typeof placementInput>;
export const idStory = id("The story's id, from list_stories.");

/** Whether the caller is the story's storyteller, which is what every tool is for. */
export async function tellsStory(idStory: number): Promise<boolean> {
  const user = await requireAccount();
  return (await ownedStory(user.id, idStory)) !== null;
}

/**
 * The scene the story's table is on: its current session is being played
 * and is on this scene; null when nothing is being played, or the session
 * is on no scene. What the players see of it changes the moment it is
 * written to, so the write tools leave all but its text alone until the
 * table moves on.
 */
export async function tableScene(idStory: number): Promise<number | null> {
  return (await currentScene(idStory))?.idStoryScene ?? null;
}

/** Whether the scene is the one the story's table is on (tableScene). */
export async function atTheTable(idStory: number, idStoryScene: number): Promise<boolean> {
  return (await tableScene(idStory)) === idStoryScene;
}

/**
 * The element a placement is of. A scene item names it only inside its key,
 * which playItemKey builds as kind:idElement:idSceneElement.
 */
export function elementOf(item: SceneItem): number {
  return Number(item.key.split(":")[1]);
}

/**
 * A scene item as the tools answer it: the ids the next call needs, the
 * element's own names apart from the placement's label, and how it stands
 * in the scene. `shownAs` is what the players' table calls it now, which is
 * the label, the name or the initial name, and so is never to be taken for
 * the element's name.
 */
export function placement(item: SceneItem) {
  return {
    idSceneElement: item.idSceneElement,
    idElement: elementOf(item),
    kind: item.kind,
    name: item.fields?.name ?? item.label,
    initialName: item.fields?.initial_name ?? null,
    title: item.fields?.title ?? null,
    label: item.fields?.label ?? null,
    shownAs: item.label,
    status: item.sceneStatus,
    stacks: item.sceneTags ?? [],
    showInfo: item.showInfo,
    hasStatBlocks: item.hasStatBlocks ?? false,
    imageUrl: item.imageUrl,
  };
}

/** Whether the element is placed in the scene at the table. */
export async function placedAtTable(idStory: number, idElement: number): Promise<boolean> {
  return [...(await tablePlacements(idStory)).values()].includes(idElement);
}

/** The placements of the scene at the table, by id, with the element each is of. */
export async function tablePlacements(idStory: number): Promise<Map<number, number>> {
  const scene = await tableScene(idStory);
  const links = scene === null ? null : await sa_listSceneLinks(idStory, scene);
  return new Map(
    (links?.items ?? []).flatMap((item) =>
      item.idSceneElement === undefined ? [] : [[item.idSceneElement, elementOf(item)]],
    ),
  );
}

const HOLDER_KINDS = ["STORY_SESSION", "STORY_SCENE", "ELEMENT", "PLACEMENT"] as const;

/**
 * What a file is given to or shown by, or a hand is held by: a session, a
 * scene or an element by its id, or a placement, named as everywhere else.
 */
export const holderInput = z
  .object({
    kind: z
      .enum(HOLDER_KINDS)
      .describe(
        "STORY_SESSION for a session, STORY_SCENE for a scene, ELEMENT for an element, " +
          "PLACEMENT for one placement of an element.",
      ),
    id: id("The session's, scene's or element's id. Leave out for a placement.").optional(),
    placement: placementInput.optional().describe("For PLACEMENT: the placement."),
  })
  .describe("A session, a scene, an element, or one placement of an element.");

export type HolderInput = z.infer<typeof holderInput>;

/** A holder as the actions name it: the kind the attachments table uses and the row's id. */
export type Holder = {
  kind: "STORY_SESSION" | "STORY_SCENE" | "ELEMENT" | "SCENE_ELEMENT";
  id: number;
  /** A placement's scene. */
  idStoryScene?: number;
};

/** The holder a call named, as the actions take it, or what is missing from it. */
export function holderOfInput(input: HolderInput): Holder | string {
  if (input.kind === "PLACEMENT") {
    if (!input.placement)
      return "A PLACEMENT holder needs placement: the scene and idSceneElement.";
    return {
      kind: "SCENE_ELEMENT",
      id: input.placement.idSceneElement,
      idStoryScene: input.placement.idStoryScene,
    };
  }
  if (input.id === undefined) return "Name the holder's id.";
  return { kind: input.kind, id: input.id };
}

/**
 * Why a file tool may not touch the holder named, or null when it may: it
 * is one of this story's, and is neither the scene at the table nor
 * something placed in it, whose pictures the players are looking at.
 */
export async function holderRefusal(idStory: number, holder: Holder): Promise<string | null> {
  switch (holder.kind) {
    case "STORY_SESSION":
      return (await sa_getSessionForEdit(holder.id))?.idStory === idStory
        ? null
        : MCP_NOT_THIS_STORYS;
    case "STORY_SCENE":
      if ((await sa_getStorySceneForEdit(holder.id))?.idStory !== idStory) {
        return MCP_NOT_THIS_STORYS;
      }
      return (await atTheTable(idStory, holder.id)) ? MCP_HOLDER_AT_TABLE : null;
    case "ELEMENT":
      if (!(await sa_getElementDetail(idStory, holder.id))) return MCP_NOT_THIS_STORYS;
      return (await placedAtTable(idStory, holder.id)) ? MCP_HOLDER_AT_TABLE : null;
    case "SCENE_ELEMENT": {
      const links = await sa_listSceneLinks(idStory, holder.idStoryScene!);
      if (!links?.items.some((item) => item.idSceneElement === holder.id)) {
        return MCP_NOT_THIS_STORYS;
      }
      return (await atTheTable(idStory, holder.idStoryScene!)) ? MCP_HOLDER_AT_TABLE : null;
    }
  }
}

/**
 * One placement's own fields, as get_element and update_placement answer
 * them: the app's row with its `tags` named `stacks`, which is what every
 * tool here calls the columns a placement is filed in.
 */
export function placementDetail<Link extends { tags: string[] }>({ tags, ...rest }: Link) {
  return { ...rest, stacks: tags };
}
