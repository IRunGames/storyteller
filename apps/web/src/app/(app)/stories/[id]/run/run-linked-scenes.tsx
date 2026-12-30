"use client";

import { useState } from "react";
import { Button, CloseButton, Dialog, HStack, Portal, Text } from "@chakra-ui/react";
import type { RunPlaySpace, RunScene } from "@/lib/run";
import { SCENE_LOCKED_STATUS, type StatusOption } from "@/lib/status";
import { sa_transitionRunScene } from "@/components/run/actions";
import { LinkedScenesMenu } from "@/components/scene-links/linked-scenes-menu";
import { toaster } from "@/components/ui/toaster";

type Props = {
  idStory: number;
  /** The scene the table is on. */
  scene: RunScene;
  /** The story_scenes workflow, for each scene's status as a word. */
  statusOptions: StatusOption[];
  /** The play space for the scene the table has just moved to. */
  onLoaded: (space: RunPlaySpace) => void;
};

/**
 * The Linked scenes dropdown on the run page, beside the title of the scene
 * the table is on, drawn only when that scene has links (LinkedScenesMenu).
 * Choosing a scene asks first, in a dialog that names both: confirming
 * marks the scene on the table complete, which locks it, and puts the table
 * on the chosen one (sa_transitionRunScene), where a pending scene becomes
 * active and a complete one is shown as it is, locked. When the scene on
 * the table is complete already, the dialog says only that the table moves.
 * A refusal is a toast and the dialog stays, so the storyteller can cancel
 * or try again.
 *
 * It sits beside the run page because only that page moves a table; the
 * scene builder gives the same dropdown a choice that opens the scene.
 */
export function RunLinkedScenes({ idStory, scene, statusOptions, onLoaded }: Props) {
  // The scene the dialog is asking about; null keeps it closed.
  const [target, setTarget] = useState<RunScene | null>(null);
  const [isMoving, setMoving] = useState(false);
  const isComplete = scene.status === SCENE_LOCKED_STATUS;

  async function move(to: RunScene) {
    setMoving(true);
    try {
      const result = await sa_transitionRunScene(idStory, scene.idStoryScene, to.idStoryScene);
      if (result.ok) {
        setTarget(null);
        onLoaded(result.space);
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The table could not be moved. Try again.", type: "error" });
    } finally {
      setMoving(false);
    }
  }

  return (
    <>
      <LinkedScenesMenu
        idStory={idStory}
        scene={scene}
        statusOptions={statusOptions}
        onChoose={setTarget}
      />
      <Dialog.Root
        open={target !== null}
        onOpenChange={(details) => {
          if (!details.open && !isMoving) setTarget(null);
        }}
        size="md"
        role="alertdialog"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>Move to {target?.title}?</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Text>
                  {isComplete
                    ? `The table moves from ${scene.title} to ${target?.title}.`
                    : `${scene.title} is marked complete, which locks it: nothing can be added to it or taken out of it. The table then moves to ${target?.title}.`}
                </Text>
              </Dialog.Body>
              <Dialog.Footer>
                <HStack justify="space-between" w="full">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isMoving}
                    onClick={() => setTarget(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    loading={isMoving}
                    onClick={() => {
                      if (target) void move(target);
                    }}
                  >
                    {isComplete ? "Move the table" : "Complete and move"}
                  </Button>
                </HStack>
              </Dialog.Footer>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" />
              </Dialog.CloseTrigger>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}
