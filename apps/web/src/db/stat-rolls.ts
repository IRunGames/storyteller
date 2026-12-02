import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema as tables } from "@/db";
import { insertChat } from "@/db/chats";
import { currentScene, type CurrentScene } from "@/db/scene-items";
import { statBlockSystems } from "@/db/stat-block-systems";
import { ownedStory } from "@/db/story-access";
import { ELEMENT_NOT_YOURS } from "@/lib/messages";
import { publishChat, publishLater } from "@/lib/realtime/publish";
import { rollText, type Roll } from "@/lib/roll";
import { rollTitle, SCENE_ELEMENT_HIDDEN } from "@/lib/scene-elements";
import { idSchema } from "@/lib/schemas";
import { readStatBlocks } from "@/lib/stat-block-schemas";
import { type StatBlocks, type StatBlockSystem } from "@/lib/stat-blocks";

const { elements, sceneElements, stories, storyScenes } = tables;

/** Whose blocks: an element's own, or a scene element's copy. Both within a story of the caller's. */
export type StatBlockHolder =
  { idStory: number; idElement: number } | { idStory: number; idSceneElement: number };

/**
 * Whose roll a die at the table makes: the words the chat gives it (what
 * the pill shows the element as), and whether it stays off the chat and is
 * only shown to the storyteller, as a roll for an invisible element is.
 */
export type RollAs = { title: string; quiet: boolean };

export const holderSchema = z.union([
  z.object({ idStory: idSchema, idElement: idSchema }),
  z.object({ idStory: idSchema, idSceneElement: idSchema }),
]);

export const NO_STATS = { ok: false as const, error: "That system has no stats to fill in." };

/**
 * The holder's row as the actions need it: its stored blocks, the story's
 * system, and, for a scene element, the element and scene it links, which
 * the realtime event names. Null when the holder is not the story's.
 */
export type LoadedHolder = {
  blocks: StatBlocks;
  storySystem: number | null;
  /**
   * For a scene element, what its change is published as (the scene and the
   * link's own id, which the table draws a pill by) and the element it links,
   * whose own blocks a first save may fill in.
   */
  link: { idStoryScene: number; idSceneElement: number; idElement: number } | null;
  /** For a scene element, its element's own blocks; null for an element. */
  elementBlocks: StatBlocks | null;
};

export async function loadHolder(holder: StatBlockHolder): Promise<LoadedHolder | null> {
  if ("idElement" in holder) {
    const [row] = await db
      .select({ statBlocks: elements.statBlocks, storySystem: stories.idSystem })
      .from(elements)
      .innerJoin(stories, eq(stories.idStory, elements.idStory))
      .where(and(eq(elements.idElement, holder.idElement), eq(elements.idStory, holder.idStory)))
      .limit(1);
    return row
      ? {
          blocks: readStatBlocks(row.statBlocks),
          storySystem: row.storySystem,
          link: null,
          elementBlocks: null,
        }
      : null;
  }
  const [row] = await db
    .select({
      statBlocks: sceneElements.statBlocks,
      storySystem: stories.idSystem,
      idStoryScene: sceneElements.idStoryScene,
      idSceneElement: sceneElements.idSceneElement,
      idElement: sceneElements.idElement,
      elementBlocks: elements.statBlocks,
    })
    .from(sceneElements)
    .innerJoin(storyScenes, eq(storyScenes.idStoryScene, sceneElements.idStoryScene))
    .innerJoin(stories, eq(stories.idStory, storyScenes.idStory))
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idSceneElement, holder.idSceneElement),
        eq(storyScenes.idStory, holder.idStory),
      ),
    )
    .limit(1);
  return row
    ? {
        blocks: readStatBlocks(row.statBlocks),
        storySystem: row.storySystem,
        link: {
          idStoryScene: row.idStoryScene,
          idSceneElement: row.idSceneElement,
          idElement: row.idElement,
        },
        elementBlocks: readStatBlocks(row.elementBlocks),
      }
    : null;
}

/**
 * The holder and the system a change names, checked for the caller; or the
 * refusal to answer with. The caller is asked for by each action itself
 * (requireAccount), as test/guest-gate.test.ts wants to see. A holder or a
 * system that is not one is refused as an element that is not the caller's.
 */
export async function statBlockTarget(
  userId: string,
  holder: StatBlockHolder,
  idSystem: number,
): Promise<
  | { ok: true; holder: StatBlockHolder; found: LoadedHolder; system: StatBlockSystem }
  | { ok: false; error: string }
> {
  const parsed = holderSchema.safeParse(holder);
  const system = idSchema.safeParse(idSystem);
  if (!parsed.success || !system.success) return { ok: false, error: ELEMENT_NOT_YOURS };
  if ((await ownedStory(userId, parsed.data.idStory)) === null) {
    return { ok: false, error: ELEMENT_NOT_YOURS };
  }
  const found = await loadHolder(parsed.data);
  if (!found) return { ok: false, error: ELEMENT_NOT_YOURS };
  const systems = await statBlockSystems(parsed.data.idStory);
  const known = systems.find((candidate) => candidate.idSystem === system.data);
  if (!known) return NO_STATS;
  return { ok: true, holder: parsed.data, found, system: known };
}

/** Says a roll in the table chat, on the scene being played. */
export async function sayRoll(idStory: number, current: CurrentScene, userId: string, roll: Roll) {
  const chat = await insertChat({
    idStory,
    idStoryScene: current.idStoryScene,
    text: rollText(roll),
    isSystem: false,
    userId,
    roll,
  });
  publishLater(() => publishChat(idStory, chat));
}

/**
 * Posts a roll to the table chat when it can be: not when it is quiet (an
 * invisible element's, shown only to the storyteller), and not when the
 * story has no scene being played. True when it was posted.
 */
export async function announceRoll(
  idStory: number,
  userId: string,
  roll: Roll,
  quiet: boolean,
): Promise<boolean> {
  if (quiet) return false;
  const current = await currentScene(idStory);
  if (current === null) return false;
  await sayRoll(idStory, current, userId, roll);
  return true;
}

/**
 * Whose roll a holder's die makes: the words the chat gives it and whether
 * it stays with the storyteller. A scene element rolls as its pill shows it
 * (rollTitle), quietly while it is invisible to the players; an element
 * rolls by its name, in the open. Null when the holder is not in
 * holder.idStory. The caller has already checked the story is theirs.
 */
export async function holderRollAs(holder: StatBlockHolder): Promise<RollAs | null> {
  if ("idElement" in holder) {
    const [row] = await db
      .select({ name: elements.name })
      .from(elements)
      .where(and(eq(elements.idElement, holder.idElement), eq(elements.idStory, holder.idStory)))
      .limit(1);
    return row ? { title: row.name, quiet: false } : null;
  }
  const [row] = await db
    .select({
      status: sceneElements.status,
      showing: sceneElements.elementShowing,
      label: sceneElements.label,
      initialName: elements.initialName,
      name: elements.name,
      title: elements.title,
    })
    .from(sceneElements)
    .innerJoin(storyScenes, eq(storyScenes.idStoryScene, sceneElements.idStoryScene))
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idSceneElement, holder.idSceneElement),
        eq(storyScenes.idStory, holder.idStory),
        eq(elements.idStory, holder.idStory),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    title: rollTitle(
      { initial_name: row.initialName, name: row.name, title: row.title, label: row.label },
      row.showing,
    ),
    quiet: row.status === SCENE_ELEMENT_HIDDEN,
  };
}
