"use client";

import type { ReactNode } from "react";
import { Badge, HStack, Portal, Stack, Text, Tooltip } from "@chakra-ui/react";
import type { Attachment } from "@/lib/attachments";
import type { SceneLink } from "@/lib/run";
import type { SceneItem } from "@/lib/scene-elements";
import type { StatusOption } from "@/lib/status";
import { sa_setSceneElementShowInfo } from "@/components/scene-elements/actions";
import { toaster } from "@/components/ui/toaster";
import { StatusPill } from "@/components/status/status-pill";
import { LocalDate } from "@/components/dates/local-date";
import { DetailSection, linkCell, TextFold } from "./run-element-detail";
import { partBadgeProps, tagList } from "./run-detail-parts";
import { RunInfoToggle } from "./run-info-toggle";
import {
  coverOf,
  covered,
  fogActiveOf,
  isPicture,
  RunPictures,
  RunPicturesButton,
  shown,
  useRunPictures,
} from "./run-pictures";
import { RunSceneStacksMenu } from "./run-scene-stacks-menu";

type Props = {
  idStory: number;
  idStoryScene: number;
  /** What the element is called, to name the dialog and the buttons. */
  name: string;
  link: SceneLink;
  /** The scene is complete: everything is shown and nothing can be pressed. */
  locked: boolean;
  /** The scene_elements workflow, for the status pill. */
  sceneOptions: StatusOption[];
  /**
   * The scene's stacks, in order, which the stacks menu on the heading's
   * line offers. Left out where the holder does not know them; the tags are
   * then only shown.
   */
  sceneStacks?: string[];
  /** The stack of the pill the panel was opened from, which a move leaves; null from the library. */
  stackTag: string | null;
  /** The element's status in the scene has been moved from here. */
  onStatusChange: (status: string) => void;
  /** The info toggle has been pressed, or put back after a refusal. */
  onShowInfoChange: (showInfo: boolean) => void;
  /** The stacks menu has moved the element to another stack, as the pill now is. */
  onMoved: (item: SceneItem) => void;
  /**
   * The link's picture for this scene, as read on opening: its address, or
   * null for none, whether it is annotated, and whether that address is a
   * players' copy covered in fog, and whether it has fog on it anywhere.
   */
  onImageLoaded: (
    url: string | null,
    annotated: boolean,
    fogCovered: boolean,
    fogActive: boolean,
  ) => void;
  /**
   * The link's picture for this scene has been changed from here, or
   * annotated or no longer: its address, or null for none, whether it is
   * annotated, whether that address is a players' copy covered in fog, and
   * whether it has fog on it anywhere.
   */
  onImageChange: (
    url: string | null,
    annotated: boolean,
    fogCovered: boolean,
    fogActive: boolean,
  ) => void;
  /** How many pictures the link has for this scene, as read on opening and on each change. */
  onPictureCountChange?: (count: number) => void;
  /** At the foot of the card: an Audio element's Play for players switch. */
  audio?: ReactNode;
};

/**
 * The element panel's scene part, at the top of the panel as a card on a
 * faint tint of its own: how the element stands in this scene, then its
 * pictures for this scene.
 *
 * Over the card, in place of a heading: a SCENE pill the width of the
 * panel (partBadgeProps), riding a little over the card's top edge, whose
 * tooltip says when the element was added, and at its end the stack the
 * element is in, as a menu that moves it to another
 * (RunSceneStacksMenu). The card's first line is the scene status pill and
 * the info toggle the pill has (RunInfoToggle), pressing the same way, and
 * at its right end a thumbnail of the link's cover for this scene, or a
 * placeholder for none, which opens the link's pictures in a popover. The
 * rows are the link's own Label and Link, each left out when empty, and
 * under them its Private notes behind a line that closes them (TextFold);
 * an Audio element's Play for players
 * switch, which the panel hands in, is at the card's foot. The link's stat
 * blocks are under the panel's Stat blocks
 * line (ElementStatBlocks, folded), beside the element's own.
 *
 * In the popover, the link's pictures (RunPictures), its cover first: the
 * element's picture for this scene alone (the cover of its link's
 * SCENE_ELEMENT uses), which its pill shows here instead of the element's
 * own picture; and under them the ways to add more.
 *
 * The link's pictures are read as this mounts (useRunPictures), for the
 * thumbnail, and again after each change of the cover in the popover. The
 * cover is reported as read and as changed, so the pill shows it.
 */
export function RunSceneSection({
  idStory,
  idStoryScene,
  name,
  link,
  locked,
  sceneOptions,
  sceneStacks,
  onStatusChange,
  onShowInfoChange,
  stackTag,
  onMoved,
  onImageLoaded,
  onImageChange,
  onPictureCountChange,
  audio,
}: Props) {
  // The link's pictures, read as this mounts; each reading reports the
  // cover, so the pill shows it, and how many there are, which it counts.
  const holder = { kind: "SCENE_ELEMENT" as const, idExternal: link.idSceneElement };
  const pictures = useRunPictures(holder, (cover, rows) => {
    onImageLoaded(shown(cover), annotatedOf(cover), covered(cover), fogActiveOf(cover));
    onPictureCountChange?.(rows.filter(isPicture).length);
  });
  const cover = coverOf(pictures.attachments ?? []);

  // The info toggle: pressed at once and back if the action refuses, as the
  // pill's is.
  async function toggleInfo() {
    const next = !link.showInfo;
    onShowInfoChange(next);
    try {
      const result = await sa_setSceneElementShowInfo(
        idStory,
        idStoryScene,
        link.idSceneElement,
        next,
      );
      if (result.ok) return;
      onShowInfoChange(link.showInfo);
      toaster.create({ title: result.error, type: "error" });
    } catch {
      onShowInfoChange(link.showInfo);
      toaster.create({ title: "That could not be changed. Try again.", type: "error" });
    }
  }

  // The stacks at the end of the SCENE pill: a menu while they can be
  // chosen; where they cannot, or the holder does not know the scene's
  // stacks, plain text.
  const stacksCell =
    !locked && sceneStacks ? (
      <RunSceneStacksMenu
        idStory={idStory}
        idStoryScene={idStoryScene}
        idSceneElement={link.idSceneElement}
        name={name}
        stacks={sceneStacks}
        tags={link.tags}
        stackTag={stackTag}
        onMoved={onMoved}
      />
    ) : (
      <Text as="span" fontSize="xs" color={link.tags.length > 0 ? "fg.muted" : "fg.subtle"}>
        {tagList(link.tags) ?? "No stacks"}
      </Text>
    );

  // The thumbnail that opens the link's pictures.
  const picturesCell = (
    <RunPicturesButton
      label="Pictures in this scene"
      url={shown(cover)}
      fogCovered={covered(cover)}
      coverTestId="scene-pictures-cover"
    >
      <RunPictures
        idStory={idStory}
        idStoryScene={idStoryScene}
        holder={holder}
        name={name}
        locked={locked}
        onCoverChange={(row) => {
          onImageChange(shown(row), annotatedOf(row), covered(row), fogActiveOf(row));
          // The thumbnail follows.
          pictures.reload();
        }}
        onCountChange={onPictureCountChange}
      />
    </RunPicturesButton>
  );

  // In the form's order.
  const rows: [string, ReactNode][] = [
    ["Label", link.label],
    ["Link", linkCell(link)],
  ];

  // SCENE, riding over the card's top edge; when the element was added is
  // its tooltip, and it can be focused so the keyboard reaches that too.
  const badge = (
    <Badge
      {...partBadgeProps}
      tabIndex={link.createdAt ? 0 : undefined}
      data-testid="element-panel-scene"
    >
      SCENE
    </Badge>
  );
  const where = link.createdAt ? (
    <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
      <Tooltip.Trigger asChild>{badge}</Tooltip.Trigger>
      <Portal>
        <Tooltip.Positioner>
          <Tooltip.Content>
            Added <LocalDate value={new Date(link.createdAt)} withTime />
          </Tooltip.Content>
        </Tooltip.Positioner>
      </Portal>
    </Tooltip.Root>
  ) : (
    badge
  );

  return (
    <Stack gap="0" data-testid="scene-card">
      {/* The pill's negative margin pulls the card up under it; the stacks
          menu at its end stays on the pill's line. */}
      <HStack gap="2" align="center">
        {where}
        {stacksCell}
      </HStack>
      {/* A card on a faint tint and nothing more, so the scene's part stands
          apart from the element's rows under it; its top padded for what
          rides over its edge. */}
      <Stack gap="4" bg="bg.subtle" rounded="md" px="3" pb="3" pt="5">
        <HStack justify="space-between" gap="2">
          <HStack gap="2" wrap="wrap">
            <StatusPill
              table="scene_elements"
              id={link.idSceneElement}
              status={link.status}
              options={sceneOptions}
              canEdit={!locked}
              onChanged={onStatusChange}
            />
            <RunInfoToggle
              showInfo={link.showInfo}
              onToggle={locked ? undefined : () => void toggleInfo()}
            />
          </HStack>
          {picturesCell}
        </HStack>
        <DetailSection rows={rows} />
        <TextFold title="Private notes" text={link.privateNotes} />
        {audio}
      </Stack>
    </Stack>
  );
}

/** Whether the picture is annotated: the players are shown its players' copy. */
function annotatedOf(row: Attachment | null): boolean {
  return row?.drawing?.isActive === true;
}
