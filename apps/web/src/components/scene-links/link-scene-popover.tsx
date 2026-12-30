"use client";

import { useId, useState } from "react";
import { Button, HStack, Input, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { Plus } from "lucide-react";
import type { RunScene } from "@/lib/run";
import { SEARCH_DELAY_MS } from "@/lib/search";
import type { StatusOption } from "@/lib/status";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { IntroBadge } from "@/components/storyboard/intro-badge";
import { sa_linkScenes, sa_searchLinkableScenes } from "./actions";

type Props = {
  idStory: number;
  /** The scene the link is made to. */
  scene: RunScene;
  /** The story_scenes workflow, for each scene's status as a word. */
  statusOptions: StatusOption[];
  /** A scene was linked: the scene's list as it stands now. */
  onLinked: (linked: RunScene[]) => void;
};

/**
 * Link a scene, at the head of the Linked scenes list on the scene builder:
 * a button that opens a popover with a box to type a scene's name into and,
 * under it, the story's scenes that can be linked (sa_searchLinkableScenes:
 * not complete, not this scene, not linked already), asked for a moment
 * after the last keystroke. Pressing one links it (sa_linkScenes), hands
 * the new list back and closes the popover. A refusal stays in the popover,
 * inline, so another scene can be chosen.
 *
 * The scenes are a plain list of buttons under the box rather than a
 * combobox: a combobox's list is a floating layer of its own, and this
 * already stands in a popover opened from a popover.
 */
export function LinkScenePopover({ idStory, scene, statusOptions, onLinked }: Props) {
  const triggerId = useId();
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => setOpen(details.open)}
      ids={{ trigger: triggerId }}
      positioning={{ placement: "bottom-start" }}
      // The search is only made, and only kept, while the popover is open,
      // so each opening starts from an empty box and a fresh list.
      lazyMount
      unmountOnExit
    >
      <WithTooltip tooltip="Link another scene to this one" popoverTrigger={triggerId}>
        <Button type="button" size="xs" variant="outline" alignSelf="flex-start">
          <Plus />
          Link a scene
        </Button>
      </WithTooltip>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="sm">
            <Popover.Header fontWeight="semibold">
              <Popover.Title>Link a scene to {scene.title}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <LinkSceneSearch
                idStory={idStory}
                scene={scene}
                statusOptions={statusOptions}
                onLinked={(linked) => {
                  onLinked(linked);
                  setOpen(false);
                }}
              />
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/** The popover's body, drawn only while it is open. */
function LinkSceneSearch({ idStory, scene, statusOptions, onLinked }: Props) {
  const [query, setQuery] = useState("");
  const [scenes, setScenes] = useState<RunScene[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The scene being linked, so its row alone shows the wait.
  const [linking, setLinking] = useState<number | null>(null);

  useDebouncedSearch(() => sa_searchLinkableScenes(idStory, scene.idStoryScene, query), {
    key: `${idStory}|${scene.idStoryScene}|${query}`,
    delay: SEARCH_DELAY_MS,
    typed: query,
    onResult: setScenes,
  });

  const statusLabel = (status: string) =>
    statusOptions.find((option) => option.key === status)?.label ?? status;

  async function link(target: RunScene) {
    setLinking(target.idStoryScene);
    setError(null);
    try {
      const result = await sa_linkScenes(idStory, scene.idStoryScene, target.idStoryScene);
      if (result.ok) onLinked(result.linked);
      else setError(result.error);
    } catch {
      setError("The scene could not be linked. Try again.");
    } finally {
      setLinking(null);
    }
  }

  return (
    <Stack gap="2">
      <Input
        size="sm"
        aria-label="Search scenes"
        placeholder="Search scenes"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <FormError message={error} size="sm" />
      {scenes === null ? (
        <Text textStyle="sm" color="fg.muted">
          Loading…
        </Text>
      ) : scenes.length === 0 ? (
        <Text textStyle="sm" color="fg.muted">
          No scenes to link.
        </Text>
      ) : (
        <Stack gap="0" maxH="60vh" overflowY="auto">
          {scenes.map((row) => (
            <Button
              key={row.idStoryScene}
              type="button"
              variant="ghost"
              size="sm"
              h="auto"
              py="1.5"
              justifyContent="flex-start"
              fontWeight="normal"
              loading={linking === row.idStoryScene}
              disabled={linking !== null && linking !== row.idStoryScene}
              onClick={() => void link(row)}
            >
              <SceneRowText row={row} status={statusLabel(row.status)} />
            </Button>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * A scene as the scene selectors lay one out: its title with the sitting it
 * was played in under it, and at the end the Intro mark and its status.
 * Shared by this popover's list and the Linked scenes list.
 */
export function SceneRowText({ row, status }: { row: RunScene; status: string }) {
  return (
    <HStack justify="space-between" gap="4" w="full" minW="0">
      <Stack gap="0" minW="0" align="flex-start">
        <Text truncate maxW="full">
          {row.title}
        </Text>
        {row.sessionHeading && (
          <Text textStyle="xs" color="fg.muted" truncate maxW="full">
            {row.sessionHeading}
          </Text>
        )}
      </Stack>
      <HStack gap="2" flexShrink="0">
        <IntroBadge kind={row.kind} size="xs" />
        <Text textStyle="xs" color="fg.muted">
          {status}
        </Text>
      </HStack>
    </HStack>
  );
}
