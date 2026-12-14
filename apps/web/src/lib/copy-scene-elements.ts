// Copying elements from another scene into the one the table is on: what the
// popover beside the scene's title and its actions
// (components/scene-elements/actions.ts) share.

/** How many scenes the popover's scene select reads at a time, as it is scrolled. */
export const COPY_SCENES_PAGE_SIZE = 10;

/**
 * The most links one copy takes. Far more than a scene holds; it is there so
 * a request cannot name an unbounded list of ids.
 */
export const COPY_ELEMENTS_MAX = 200;

/** A scene the elements can be copied from, as the popover's select lists it. */
export type CopySourceScene = {
  idStoryScene: number;
  title: string;
  /** As the database has it, a story_scenes workflow key. */
  status: string;
};

/**
 * The tags a copied link carries in the scene it is copied into: the stack
 * of the same name as the one it stands in where that scene has one, and
 * otherwise the scene's last stack. One tag, as every link made at the table
 * carries, so the copy stands in one stack.
 *
 * The stacks a link stands in are those of its tags its own scene carries,
 * and the scene's first stack when it carries none of them, which is where
 * the tables draw it (playStacks) and so where the checklist showed it: a
 * link ticked under Elements goes to Elements. Filed under several, it
 * takes the first the other scene has. A scene with no stacks has only its
 * Default, which a link with no tags is drawn in.
 */
export function copiedTags(
  linkTags: string[],
  sourceTags: string[],
  targetTags: string[],
): string[] {
  if (targetTags.length === 0) return [];
  const filed = linkTags.filter((tag) => sourceTags.includes(tag));
  const stacks = filed.length > 0 ? filed : sourceTags.slice(0, 1);
  const same = stacks.find((tag) => targetTags.includes(tag));
  return [same ?? targetTags[targetTags.length - 1]];
}
