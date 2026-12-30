"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Badge, Button, HStack, Popover, Portal, Separator, Stack, Text } from "@chakra-ui/react";
import { ChevronDown } from "lucide-react";
import type { RunScene } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { SceneInfoPopover } from "@/components/prep/scene-info-popover";
import { sa_listLinkedScenes, sa_unlinkScenes } from "./actions";
import { LinkScenePopover, SceneRowText } from "./link-scene-popover";

type Props = {
  idStory: number;
  /** The scene whose links these are. */
  scene: RunScene;
  /** The story_scenes workflow, for each scene's status as a word. */
  statusOptions: StatusOption[];
  /**
   * Whether the button is drawn with nothing linked: the scene builder,
   * where links are made, always shows it; the run page shows it only for a
   * scene that has somewhere to go.
   */
  alwaysShown?: boolean;
  /** Whether Link a scene heads the list: the scene builder's alone. */
  canLink?: boolean;
  /**
   * A linked scene was pressed. The page says what that means: the scene
   * builder opens it, the run page asks and then moves the table to it.
   */
  onChoose: (target: RunScene) => void;
};

/**
 * The Linked scenes dropdown beside a scene's title, on the scene builder
 * and the run page: a button with the number of scenes linked to this one,
 * and under it the list, each scene as the scene selectors show one, with
 * an info button after it that opens the scene's panel (SceneInfoPopover)
 * and a trashcan after that that removes the link once the storyteller confirms
 * (DeleteButton). The link is removed; both scenes stay as they are. On the
 * scene builder Link a scene heads the list (LinkScenePopover).
 *
 * It reads the scene's links itself (sa_listLinkedScenes), when it is drawn
 * for a scene and again each time it opens, since a linked scene's status
 * moves elsewhere; so a page hands it nothing but the scene. Until the first
 * answer is in it draws as it would with nothing linked.
 *
 * A popover rather than a menu, so a row's confirmation can open from
 * inside it: a menu closes as focus leaves it, and would take the question
 * with it.
 */
export function LinkedScenesMenu({
  idStory,
  scene,
  statusOptions,
  alwaysShown = false,
  canLink = false,
  onChoose,
}: Props) {
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState<RunScene[]>([]);
  // What a removal answered, held until DeleteButton says the question has
  // closed: putting it on the list at once would take the row, and the
  // question with it, away mid-answer.
  const afterRemoval = useRef<RunScene[] | null>(null);
  const idStoryScene = scene.idStoryScene;

  const read = useCallback(
    (isCurrent: () => boolean = () => true) => {
      sa_listLinkedScenes(idStory, idStoryScene).then(
        (answer) => {
          if (isCurrent()) setLinked(answer);
        },
        // The list stays as it was; opening it asks again.
        () => {},
      );
    },
    [idStory, idStoryScene],
  );

  useEffect(() => {
    let current = true;
    read(() => current);
    return () => {
      current = false;
    };
  }, [read]);

  if (!alwaysShown && linked.length === 0) return null;

  const statusLabel = (status: string) =>
    statusOptions.find((option) => option.key === status)?.label ?? status;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => {
        setOpen(details.open);
        if (details.open) read();
      }}
      ids={{ trigger: triggerId }}
      positioning={{ placement: "bottom-start" }}
    >
      <WithTooltip tooltip="Scenes linked to this one" popoverTrigger={triggerId}>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          flexShrink="0"
          aria-label={`Linked scenes: ${linked.length}`}
        >
          Linked scenes
          <Badge size="xs" variant={linked.length === 0 ? "outline" : "solid"}>
            {linked.length}
          </Badge>
          <ChevronDown />
        </Button>
      </WithTooltip>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="sm">
            <Popover.Header fontWeight="semibold">
              <Popover.Title>Linked scenes</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Stack gap="2">
                {canLink && (
                  <>
                    <LinkScenePopover
                      idStory={idStory}
                      scene={scene}
                      statusOptions={statusOptions}
                      onLinked={setLinked}
                    />
                    <Separator />
                  </>
                )}
                {linked.length === 0 ? (
                  <Text textStyle="sm" color="fg.muted">
                    No linked scenes yet.
                  </Text>
                ) : (
                  <Stack gap="0" maxH="60vh" overflowY="auto">
                    {linked.map((row) => (
                      // The trashcan stands beside the scene's button, not
                      // inside it, so pressing it is not choosing the scene.
                      <HStack key={row.idStoryScene} gap="1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          h="auto"
                          py="1.5"
                          flex="1"
                          minW="0"
                          justifyContent="flex-start"
                          fontWeight="normal"
                          onClick={() => {
                            setOpen(false);
                            onChoose(row);
                          }}
                        >
                          <SceneRowText row={row} status={statusLabel(row.status)} />
                        </Button>
                        {/* The scene's own panel, as its card on the Prep
                            Work board opens it, for reading a linked scene
                            without going to it. Its status pill moves the
                            scene, so the row is told and shows the same. */}
                        <SceneInfoPopover
                          idStory={idStory}
                          idStoryScene={row.idStoryScene}
                          statusOptions={statusOptions}
                          canEdit
                          onStatusChanged={(status) =>
                            setLinked((current) =>
                              current.map((scene) =>
                                scene.idStoryScene === row.idStoryScene
                                  ? { ...scene, status }
                                  : scene,
                              ),
                            )
                          }
                        />
                        <DeleteButton
                          thing={row.title}
                          label={`Remove the link to ${row.title}`}
                          verb="Remove"
                          confirmText="Remove link"
                          onDelete={async () => {
                            const result = await sa_unlinkScenes(
                              idStory,
                              idStoryScene,
                              row.idStoryScene,
                            );
                            if (!result.ok) return result;
                            afterRemoval.current = result.linked;
                            return { ok: true };
                          }}
                          onDeleted={() => {
                            if (afterRemoval.current) setLinked(afterRemoval.current);
                            afterRemoval.current = null;
                          }}
                          done={`${row.title} is no longer linked to ${scene.title}.`}
                          failed="The link could not be removed. Try again."
                        >
                          {row.title} will no longer be linked to {scene.title}. Both scenes stay as
                          they are, and can be linked again.
                        </DeleteButton>
                      </HStack>
                    ))}
                  </Stack>
                )}
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
