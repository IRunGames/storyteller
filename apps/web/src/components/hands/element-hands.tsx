"use client";

import { useState } from "react";
import { Stack } from "@chakra-ui/react";
import type { RollFrom } from "@/lib/card-rolls";
import type { HandOwner } from "@/lib/hand-schemas";
import { Fold, FoldCounts } from "@/components/stat-blocks/fold";
import { HandsSection } from "./hands-section";
import { useHandsOf } from "./use-hands";

/** One owner's hands under the line: whose, under what heading, and counted as which. */
type Section = {
  owner: HandOwner;
  heading: string;
  /** What the line calls its count: the scene's copy, or the element's own. */
  counted: "Scene" | "Story";
  canAdd: boolean;
  rollFrom: RollFrom;
};

/**
 * An element's hands at the table, under its rows in the element panel, as
 * ElementStatBlocks is its stat blocks: each owner's hands read as this
 * mounts (useHandsOf), behind a line that says Hands and counts them, the
 * scene's copy as Scene and the element's as Story (FoldCounts), the count
 * kept as hands are added or deleted. Closed to begin with, so the panel
 * opens short; opened, each owner's hands (HandsSection), drawn from the
 * lists already read, each Grid hand on its titles.
 *
 * The owner is the scene element when the panel was opened from a pill,
 * and given its element (`element`) it opens on two sections: In this
 * scene, the copy's hands, and Story, the element's, whose rolls read the
 * scene element's stats. From the library, the element's alone, under
 * Hands, even when the element happens to be in the scene.
 */
export function ElementHands({
  idStory,
  owner,
  canAdd,
  element,
}: {
  idStory: number;
  /** The scene element from a pill, the element from the library. */
  owner: HandOwner;
  /** Whether the owner may be given a hand while it has none: false for a scene element in a complete scene. */
  canAdd: boolean;
  /** From a pill, the scene element's element, whose own hands show under Story. */
  element?: { idElement: number };
}) {
  const [open, setOpen] = useState(false);
  const sections: Section[] =
    element && "idSceneElement" in owner
      ? [
          { owner, heading: "In this scene", counted: "Scene", canAdd, rollFrom: {} },
          {
            owner: { idElement: element.idElement },
            heading: "Story",
            counted: "Story",
            canAdd: true,
            rollFrom: { idSceneElement: owner.idSceneElement },
          },
        ]
      : [
          {
            owner,
            heading: "Hands",
            counted: "idSceneElement" in owner ? "Scene" : "Story",
            canAdd,
            rollFrom: {},
          },
        ];
  const handsOf = useHandsOf(sections.map((section) => section.owner));

  const summary = (
    <FoldCounts
      title="Hands"
      counts={sections.map((section) => ({
        label: section.counted,
        count: handsOf(section.owner).hands?.length ?? 0,
      }))}
    />
  );
  return (
    <Stack gap="2" data-testid="element-hands">
      <Fold open={open} onOpenChange={setOpen} summary={summary}>
        <Stack gap="3" pl="4">
          {sections.map((section) => (
            <HandsSection
              key={section.heading}
              idStory={idStory}
              owner={section.owner}
              heading={section.heading}
              headingLevel={3}
              canAdd={section.canAdd}
              rollFrom={section.rollFrom}
              startTitlesOnly
              loaded={handsOf(section.owner)}
            />
          ))}
        </Stack>
      </Fold>
    </Stack>
  );
}
