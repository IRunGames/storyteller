"use client";

import { useState } from "react";
import { Switch } from "@chakra-ui/react";
import type { RunScene } from "@/lib/run";
import { SCENE_KIND_INTRO } from "@/lib/scenes";
import { sa_setSceneIntro } from "@/components/run/actions";
import { toaster } from "@/components/ui/toaster";
import { WithTooltip } from "@/components/buttons/with-tooltip";

type Props = {
  idStory: number;
  /** The scene the page is on. */
  scene: RunScene;
  /** The scene is complete, so it takes no change. */
  locked: boolean;
  /** The scene as it now is: an introduction, or a standard scene again. */
  onChange: (scene: RunScene) => void;
};

/**
 * The Intro switch at the top of the live-edit page's scene panel, the one
 * behind the scene's title (SceneTextPopover's options): on makes
 * the scene an introduction, off a standard scene again (sa_setSceneIntro),
 * what the run table's Scene menu does with Make this an intro scene. It
 * changes at once and goes back if the action refuses, which it does for a
 * scene whose session already has an introduction; the reason is a toast.
 */
export function SceneIntroSwitch({ idStory, scene, locked, onChange }: Props) {
  const [isBusy, setBusy] = useState(false);
  const isIntro = scene.kind === SCENE_KIND_INTRO;

  async function set(intro: boolean) {
    setBusy(true);
    try {
      const result = await sa_setSceneIntro(idStory, scene.idStoryScene, intro);
      if (result.ok && result.space.scene) onChange(result.space.scene);
      else if (!result.ok) toaster.create({ title: result.error, type: "error" });
    } catch {
      toaster.create({ title: "The scene could not be changed. Try again.", type: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <WithTooltip
      tooltip={
        isIntro
          ? "An intro scene: it shows a recap of the previous session"
          : "Make this an intro scene"
      }
    >
      <Switch.Root
        checked={isIntro}
        onCheckedChange={(details) => void set(details.checked)}
        disabled={locked || isBusy}
        size="sm"
        flexShrink="0"
      >
        <Switch.HiddenInput role="switch" />
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <Switch.Label>Intro</Switch.Label>
      </Switch.Root>
    </WithTooltip>
  );
}
