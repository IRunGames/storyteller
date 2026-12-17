"use client";

import { useState } from "react";
import { Button, Checkbox, CloseButton, Dialog, HStack, Portal, Text } from "@chakra-ui/react";
import type { RunPlaySpace } from "@/lib/run";
import { sa_loadRunScene, sa_startIntroScene, type IntroState } from "@/components/run/actions";
import { toaster } from "@/components/ui/toaster";

type Props = {
  idStory: number;
  /** What the menu found; null keeps the dialog closed. */
  state: IntroState | null;
  /** The scene the table is on, to tell "already on it" from "switch to it". */
  idCurrentScene: number | null;
  onClose: () => void;
  onLoaded: (space: RunPlaySpace) => void;
  /**
   * The copy body's Start found the session already has an introduction
   * (one made since the menu looked): the menu turns the dialog to it.
   */
  onExisting: (idStoryScene: number) => void;
};

/**
 * What the scene menu's Intro mode asks when it cannot simply start an
 * introduction. One of two bodies: the session already has an introduction,
 * with a button to put the table on it unless the table is already there; or
 * the previous session had one with elements, and a checkbox, ticked at
 * first, chooses whether the new introduction starts with copies of them.
 * A Start that finds an introduction made since the menu looked turns the
 * dialog to the first body, for that one (onExisting).
 * It sits beside the run page because only that page uses it.
 */
export function RunIntroDialog({
  idStory,
  state,
  idCurrentScene,
  onClose,
  onLoaded,
  onExisting,
}: Props) {
  return (
    <Dialog.Root
      open={state !== null}
      onOpenChange={(details) => {
        if (!details.open) onClose();
      }}
      size="md"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Introduction</Dialog.Title>
            </Dialog.Header>
            {/* Only drawn while open, so each opening starts with the box ticked. */}
            {state !== null &&
              (state.existing !== null ? (
                <ExistingBody
                  idStory={idStory}
                  idExisting={state.existing.idStoryScene}
                  idCurrentScene={idCurrentScene}
                  onClose={onClose}
                  onLoaded={onLoaded}
                />
              ) : (
                <CopyBody
                  idStory={idStory}
                  elementCount={state.previous?.elementCount ?? 0}
                  onClose={onClose}
                  onLoaded={onLoaded}
                  onExisting={onExisting}
                />
              ))}
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

type BodyProps = Pick<Props, "idStory" | "onClose" | "onLoaded">;

function ExistingBody({
  idStory,
  idExisting,
  idCurrentScene,
  onClose,
  onLoaded,
}: BodyProps & { idExisting: number; idCurrentScene: number | null }) {
  const [isSwitching, setSwitching] = useState(false);
  const isOnIt = idCurrentScene === idExisting;

  async function switchToIt() {
    setSwitching(true);
    try {
      const result = await sa_loadRunScene(idStory, idExisting);
      if (result.ok) {
        onLoaded(result.space);
        onClose();
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The scene could not be loaded. Try again.", type: "error" });
    } finally {
      setSwitching(false);
    }
  }

  return (
    <>
      <Dialog.Body>
        <Text>
          {isOnIt
            ? "This session already has an introduction, and the table is on it."
            : "This session already has an introduction."}
        </Text>
      </Dialog.Body>
      <Dialog.Footer>
        <HStack justify="space-between" w="full">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!isOnIt && (
            <Button type="button" loading={isSwitching} onClick={() => void switchToIt()}>
              Switch to it
            </Button>
          )}
        </HStack>
      </Dialog.Footer>
    </>
  );
}

function CopyBody({
  idStory,
  elementCount,
  onClose,
  onLoaded,
  onExisting,
}: BodyProps & Pick<Props, "onExisting"> & { elementCount: number }) {
  const [copyPrevious, setCopyPrevious] = useState(true);
  const [isStarting, setStarting] = useState(false);

  async function start() {
    setStarting(true);
    try {
      const result = await sa_startIntroScene(idStory, { copyPrevious });
      if (result.ok) {
        onLoaded(result.space);
        onClose();
      } else if ("existing" in result) {
        onExisting(result.existing);
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The introduction could not be started. Try again.", type: "error" });
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <Dialog.Body>
        <Checkbox.Root
          checked={copyPrevious}
          onCheckedChange={(details) => setCopyPrevious(details.checked === true)}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>
            Copy the {elementCount} {elementCount === 1 ? "element" : "elements"} from the last
            session&apos;s introduction
          </Checkbox.Label>
        </Checkbox.Root>
      </Dialog.Body>
      <Dialog.Footer>
        <HStack justify="space-between" w="full">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" loading={isStarting} onClick={() => void start()}>
            Start
          </Button>
        </HStack>
      </Dialog.Footer>
    </>
  );
}
