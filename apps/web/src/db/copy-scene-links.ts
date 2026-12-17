import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { type Tx } from "@/db/decks";
import { copiedTags } from "@/lib/copy-scene-elements";

const { attachmentUses, elements, sceneElements, storyScenes } = schema;

/**
 * The links of one scene that can be copied into another of the story, in
 * their own order: all of them when `idSceneElements` is null, otherwise the
 * ones named. The element is held to the story as well, since nothing in the
 * database holds a link's element to its scene's story. A caller that was
 * told which links to copy compares the count with what it named, to refuse
 * a list that is out of date.
 */
export async function copyableLinks(
  idStory: number,
  idSourceScene: number,
  idSceneElements: number[] | null,
  executor: Tx | typeof db = db,
) {
  return executor
    .select({
      idSceneElement: sceneElements.idSceneElement,
      idElement: sceneElements.idElement,
      status: sceneElements.status,
      tags: sceneElements.tags,
      elementShowing: sceneElements.elementShowing,
      showInfo: sceneElements.showInfo,
      url: sceneElements.url,
      urlText: sceneElements.urlText,
      label: sceneElements.label,
      privateNotes: sceneElements.privateNotes,
      statBlocks: sceneElements.statBlocks,
    })
    .from(sceneElements)
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idStoryScene, idSourceScene),
        idSceneElements === null
          ? undefined
          : inArray(sceneElements.idSceneElement, idSceneElements),
        eq(elements.idStory, idStory),
      ),
    )
    .orderBy(sceneElements.idSceneElement);
}

/**
 * Copies links of one scene into another of the same story, as
 * sa_copySceneElements describes. `idSceneElements` null copies every link.
 * Answers the new links' ids in the source links' order. Checks nothing
 * about who is asking: the caller has.
 */
export async function copySceneLinks(
  tx: Tx,
  args: {
    idStory: number;
    idTargetScene: number;
    idSourceScene: number;
    idSceneElements: number[] | null;
    userId: string;
  },
): Promise<number[]> {
  const { idStory, idTargetScene, idSourceScene, idSceneElements, userId } = args;
  const links = await copyableLinks(idStory, idSourceScene, idSceneElements, tx);
  if (links.length === 0) return [];

  const sceneTags = async (idStoryScene: number) => {
    const [row] = await tx
      .select({ tags: storyScenes.tags })
      .from(storyScenes)
      .where(eq(storyScenes.idStoryScene, idStoryScene));
    return row.tags;
  };
  const [sourceTags, targetTags] = await Promise.all([
    sceneTags(idSourceScene),
    sceneTags(idTargetScene),
  ]);

  // Which new link stands for which old one, for the links' pictures. One
  // insert per link, as the duplicate does: an element may be named more
  // than once, so the element cannot say which copy is which.
  const made = new Map<number, number>();
  for (const { idSceneElement, tags, ...link } of links) {
    const [row] = await tx
      .insert(sceneElements)
      .values({
        ...link,
        idStoryScene: idTargetScene,
        tags: copiedTags(tags, sourceTags, targetTags),
        showImage: false,
        idCreatedByUser: userId,
        idUpdatedByUser: userId,
      })
      .returning({ idSceneElement: sceneElements.idSceneElement });
    made.set(idSceneElement, row.idSceneElement);
  }

  // The links' own pictures, each use on the copy of its link with its
  // place among them kept. id_story is the trigger's to fill.
  const uses = await tx
    .select({
      idAttachment: attachmentUses.idAttachment,
      idExternal: attachmentUses.idExternal,
      sortOrder: attachmentUses.sortOrder,
      tags: attachmentUses.tags,
    })
    .from(attachmentUses)
    .where(
      and(
        eq(attachmentUses.kind, "SCENE_ELEMENT"),
        inArray(attachmentUses.idExternal, [...made.keys()]),
      ),
    );
  if (uses.length > 0) {
    await tx.insert(attachmentUses).values(
      uses.map((use) => ({
        idAttachment: use.idAttachment,
        kind: "SCENE_ELEMENT",
        idExternal: made.get(use.idExternal)!,
        sortOrder: use.sortOrder,
        tags: use.tags,
        idCreatedByUser: userId,
        idUpdatedByUser: userId,
      })),
    );
  }
  return [...made.values()];
}
