"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  createListCollection,
  HStack,
  Popover,
  Portal,
  Select,
  Spinner,
  Stack,
  Text,
} from "@chakra-ui/react";
import { CopyPlus } from "lucide-react";
import { COPY_SCENES_PAGE_SIZE, type CopySourceScene } from "@/lib/copy-scene-elements";
import { playStacks } from "@/lib/scene-elements";
import { statusLabel } from "@/lib/status";
import {
  sa_copySceneElements,
  sa_listCopySourceScenes,
  sa_listSceneLinks,
  type SceneLinks,
} from "@/components/scene-elements/actions";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { useSceneItemsContext } from "@/components/table-shell/scene-items-context";
import { toaster } from "@/components/ui/toaster";

type Props = {
  idStory: number;
  /** The scene the table is on, which the copies go into. */
  idStoryScene: number;
};

/**
 * The button beside the scene's title in the play space, on the run page
 * and the scene builder, and the popover it opens: copy elements from
 * another scene of the story into this one. A scene is chosen, its elements
 * are ticked on a checklist grouped by that scene's stacks, and OK copies
 * them (sa_copySceneElements), each into the stack of the same name here or
 * the last stack when there is none; the new pills are put in play at once.
 *
 * The table leaves it out for a complete scene, which takes nothing in.
 * Its form is drawn only while the popover is open and belongs to the scene
 * it was opened on, so each opening starts with nothing chosen, and a table
 * moved to another scene does not keep a list made for the one before.
 */
export function CopySceneElementsPopover({ idStory, idStoryScene }: Props) {
  const triggerId = useId();
  const [open, setOpen] = useState(false);

  return (
    // Not lazyMount: zag only links the dialog to its Popover.Title when the
    // title is there as the machine starts, as RunNewElementPopover notes.
    <Popover.Root
      ids={{ trigger: triggerId }}
      open={open}
      onOpenChange={(details) => setOpen(details.open)}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        <IconButtonWithTooltip
          label="Copy elements from another scene"
          popoverTrigger={triggerId}
          flexShrink="0"
        >
          <CopyPlus />
        </IconButtonWithTooltip>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="sm">
            <Popover.Arrow />
            <Popover.Header>
              <Popover.Title fontWeight="semibold">Copy elements from another scene</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              {open && (
                <CopyForm
                  key={idStoryScene}
                  idStory={idStory}
                  idStoryScene={idStoryScene}
                  onClose={() => setOpen(false)}
                />
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/**
 * The popover's body: the scene select, the checklist of the chosen scene's
 * elements, and Cancel and OK.
 *
 * The select lists the story's other scenes, the most recently touched
 * first, COPY_SCENES_PAGE_SIZE at a time: Chakra's Select has no way of its
 * own to ask for more, so the last thing in its list is an empty element
 * that an IntersectionObserver watches, and the next page is read when that
 * scrolls into view, until a page comes back short.
 */
function CopyForm({ idStory, idStoryScene, onClose }: Props & { onClose: () => void }) {
  const { put } = useSceneItemsContext();
  const [scenes, setScenes] = useState<CopySourceScene[]>([]);
  // Whether the last page read was a full one, so there may be another.
  const [more, setMore] = useState(true);
  const [chosen, setChosen] = useState<number | null>(null);
  // The chosen scene's stacks and elements; null while none is chosen or
  // they are being read.
  const [links, setLinks] = useState<SceneLinks | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  // The first page, as the popover opens. Dropped if the form has gone by
  // the time it comes back.
  useEffect(() => {
    let live = true;
    sa_listCopySourceScenes(idStory, idStoryScene, 0)
      .then((page) => {
        if (!live) return;
        setScenes(page);
        setMore(page.length === COPY_SCENES_PAGE_SIZE);
      })
      .catch(() => {
        if (!live) return;
        setMore(false);
        setError("The scenes could not be read. Try again.");
      });
    return () => {
      live = false;
    };
  }, [idStory, idStoryScene]);

  // A later page, when the end of the list is reached. One is read at a
  // time: the observer can report the end again before the page it asked
  // for has come back.
  const reading = useRef(false);
  async function readMore(offset: number) {
    if (reading.current) return;
    reading.current = true;
    try {
      const page = await sa_listCopySourceScenes(idStory, idStoryScene, offset);
      // A scene touched between two reads moves up the order and can come
      // back on the next page; it is listed once.
      setScenes((current) => [
        ...current,
        ...page.filter((row) => !current.some((had) => had.idStoryScene === row.idStoryScene)),
      ]);
      setMore(page.length === COPY_SCENES_PAGE_SIZE);
    } catch {
      setMore(false);
      setError("The scenes could not be read. Try again.");
    } finally {
      reading.current = false;
    }
  }

  // The end of the select's list. Watched afresh after each page: an
  // observer reports only a change, so one left in place would say nothing
  // when a page was too short to push the end out of view.
  const [listEnd, setListEnd] = useState<HTMLDivElement | null>(null);
  const offset = scenes.length;
  useEffect(() => {
    if (!listEnd || !more || offset === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void readMore(offset);
      },
      { root: listEnd.parentElement },
    );
    observer.observe(listEnd);
    return () => observer.disconnect();
    // readMore is new on every render and reads nothing that changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listEnd, more, offset]);

  const collection = useMemo(
    () =>
      createListCollection({
        items: scenes,
        itemToValue: (row) => String(row.idStoryScene),
        itemToString: (row) => row.title,
      }),
    [scenes],
  );

  // The scene last chosen, so a slow answer for one chosen before it is
  // dropped rather than drawn under the wrong scene.
  const asked = useRef<number | null>(null);
  async function chooseScene(id: number) {
    asked.current = id;
    setChosen(id);
    setLinks(null);
    setTicked(new Set());
    setError(null);
    try {
      const read = await sa_listSceneLinks(idStory, id);
      if (asked.current !== id) return;
      if (read === null) setError("That scene could not be read. Choose another.");
      setLinks(read);
    } catch {
      if (asked.current === id) setError("That scene could not be read. Try again.");
    }
  }

  // One group per stack of the scene copied from that has anything in it,
  // as that scene's table draws them.
  const groups = useMemo(
    () =>
      links === null
        ? []
        : playStacks(links.tags, links.items)
            .map((stack) => ({
              title: stack.title,
              items: stack.items.flatMap((item) =>
                item.idSceneElement == null ? [] : [{ id: item.idSceneElement, label: item.label }],
              ),
            }))
            .filter((group) => group.items.length > 0),
    [links],
  );

  function tick(ids: number[], on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function copy() {
    if (chosen === null || ticked.size === 0) return;
    setCopying(true);
    setError(null);
    try {
      const result = await sa_copySceneElements(idStory, idStoryScene, chosen, [...ticked]);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      for (const item of result.items) put(item);
      const copied = result.items.length;
      toaster.create({
        title: copied === 1 ? "1 element copied." : `${copied} elements copied.`,
        type: "success",
      });
      onClose();
    } catch {
      setError("The elements could not be copied. Try again.");
    } finally {
      setCopying(false);
    }
  }

  return (
    <Stack gap="4">
      <Select.Root
        collection={collection}
        size="sm"
        value={chosen === null ? [] : [String(chosen)]}
        onValueChange={(details) => {
          const id = Number(details.value[0]);
          if (Number.isInteger(id) && id !== chosen) void chooseScene(id);
        }}
        // Under the trigger at its width, inside the popover: a list in a
        // portal of its own would be outside the popover, and choosing from
        // it would count as a press outside and close the popover.
        positioning={{ sameWidth: true }}
      >
        <Select.HiddenSelect />
        <Select.Label>Scene</Select.Label>
        <Select.Control>
          <Select.Trigger>
            <Select.ValueText placeholder="Choose a scene" />
          </Select.Trigger>
          <Select.IndicatorGroup>
            <Select.Indicator />
          </Select.IndicatorGroup>
        </Select.Control>
        <Select.Positioner>
          {/* Short enough that ten scenes do not fit, so the end of the list
              is scrolled to rather than in view from the start. */}
          <Select.Content maxH="15rem" overflowY="auto">
            {scenes.map((row) => (
              <Select.Item key={row.idStoryScene} item={row}>
                <HStack justify="space-between" gap="4" w="full" minW="0">
                  <Select.ItemText truncate>{row.title}</Select.ItemText>
                  <Text textStyle="xs" color="fg.muted" flexShrink="0">
                    {statusLabel(row.status)}
                  </Text>
                </HStack>
              </Select.Item>
            ))}
            {scenes.length === 0 && !more && (
              <Text px="2" py="1.5" fontSize="sm" color="fg.muted">
                This story has no other scenes.
              </Text>
            )}
            {more && (
              <Box ref={setListEnd} py="1" textAlign="center" aria-hidden>
                <Spinner size="xs" />
              </Box>
            )}
          </Select.Content>
        </Select.Positioner>
      </Select.Root>

      {chosen !== null && links === null && error === null && <Spinner size="sm" />}
      {links !== null && groups.length === 0 && (
        <Text fontSize="sm" color="fg.muted">
          That scene has no elements.
        </Text>
      )}
      {groups.length > 0 && (
        <Stack gap="3" maxH="40vh" overflowY="auto">
          {groups.map((group) => {
            const ids = group.items.map((item) => item.id);
            const on = ids.filter((id) => ticked.has(id)).length;
            return (
              <Stack key={group.title} gap="1.5" role="group" aria-label={group.title}>
                {/* The stack's name ticks or clears everything under it. */}
                <Checkbox.Root
                  size="sm"
                  checked={on === ids.length ? true : on > 0 ? "indeterminate" : false}
                  onCheckedChange={(details) => tick(ids, details.checked === true)}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label fontWeight="semibold">{group.title}</Checkbox.Label>
                </Checkbox.Root>
                <Stack gap="1.5" ps="6">
                  {group.items.map((item) => (
                    <Checkbox.Root
                      key={item.id}
                      size="sm"
                      checked={ticked.has(item.id)}
                      onCheckedChange={(details) => tick([item.id], details.checked === true)}
                    >
                      <Checkbox.HiddenInput />
                      <Checkbox.Control />
                      <Checkbox.Label>{item.label}</Checkbox.Label>
                    </Checkbox.Root>
                  ))}
                </Stack>
              </Stack>
            );
          })}
        </Stack>
      )}

      <FormError message={error} />
      <HStack justify="flex-end" gap="2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={ticked.size === 0}
          loading={copying}
          onClick={() => void copy()}
        >
          OK
        </Button>
      </HStack>
    </Stack>
  );
}
