import type { RollFrom } from "@/lib/card-rolls";
import type { HandOwner } from "@/lib/hand-schemas";

export type HandSectionSpec = {
  owner: HandOwner;
  heading: string;
  canAdd: boolean;
  /** What a roll from this section passes to read the holder's stats from. */
  rollFrom: RollFrom;
};

/**
 * The hands sections the run panel shows. Opened from a pill (it names the
 * scene element) with its link loaded: the copy's, then the element's.
 * Opened from the library, which names none, the element's alone, even when
 * the element happens to be in the scene.
 */
export function handSectionsFor({
  idSceneElement,
  linkIdSceneElement,
  idElement,
  locked,
}: {
  idSceneElement: number | null | undefined;
  linkIdSceneElement: number | null;
  idElement: number;
  locked: boolean;
}): HandSectionSpec[] {
  if (idSceneElement != null && linkIdSceneElement !== null) {
    return [
      {
        owner: { idSceneElement: linkIdSceneElement },
        heading: "In this scene",
        canAdd: !locked,
        rollFrom: {},
      },
      {
        owner: { idElement },
        heading: "Always",
        canAdd: true,
        rollFrom: { idSceneElement: linkIdSceneElement },
      },
    ];
  }
  return [
    { owner: { idElement }, heading: "Hands", canAdd: true, rollFrom: {} },
  ];
}
