"use client";

import { useState } from "react";
import { sa_setSceneElementView } from "@/components/run/actions";
import { toaster } from "@/components/ui/toaster";
import {
  DEFAULT_ELEMENT_VIEW,
  type CardSize,
  type ElementView,
  type SceneElementView,
} from "@/lib/element-view";

/**
 * How the scene's elements are drawn, pills or cards of a size, as the
 * storyteller's tables hold it: shown at once when the switch is pressed,
 * written on the scene (sa_setSceneElementView) so the scene opens the same
 * way everywhere and the players are shown it, and put back with a word if
 * the write is refused. `load` takes the scene's own when the table reads a
 * space afresh.
 */
export function useElementView(
  idStory: number,
  idStoryScene: number | null,
  initial: ElementView | undefined,
): {
  elementView: ElementView;
  load: (next: ElementView | undefined) => void;
  set: (view: SceneElementView, size: CardSize) => Promise<void>;
} {
  const [elementView, setElementView] = useState<ElementView>(initial ?? DEFAULT_ELEMENT_VIEW);

  async function set(view: SceneElementView, size: CardSize) {
    const before = elementView;
    setElementView({ view, size });
    // With no scene at the table there is nothing to write it on; the view
    // is then this page's alone.
    if (idStoryScene === null) return;
    try {
      const result = await sa_setSceneElementView(idStory, idStoryScene, { view, size });
      if (result.ok) {
        setElementView(result.elementView);
      } else {
        setElementView(before);
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      setElementView(before);
      toaster.create({ title: "That could not be changed. Try again.", type: "error" });
    }
  }

  return {
    elementView,
    load: (next) => setElementView(next ?? DEFAULT_ELEMENT_VIEW),
    set,
  };
}
