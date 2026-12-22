"use client";

import { Box, Portal, Text, Tooltip } from "@chakra-ui/react";
import {
  elementIdOf,
  SCENE_ELEMENT_DISABLED,
  SCENE_ELEMENT_TAPPED,
  type SceneItem,
} from "@/lib/scene-elements";
import type { CardSize } from "@/lib/element-view";
import { ScenePictureControls } from "@/components/annotations/scene-picture-controls";
import { OverflowTooltip } from "@/components/popovers/overflow-tooltip";
import { HealthDrop } from "@/components/table-shell/health-drop";
import { PillPicturePreview } from "@/components/table-shell/pill-picture-preview";
import { PlayCardFrame } from "@/components/table-shell/play-card-frame";
import { PlayInfoPopover } from "@/components/table-shell/play-info-popover";
import {
  PlayDisabledMark,
  PlayLinkButton,
  PlayTappedMark,
  readPlayPillPictures,
  usePlayUntap,
} from "./play-pill";
import { PlayUntapButton } from "./play-untap-button";
import { PlayAudioControls, usePlayAudioTrack } from "./play-audio-controls";

type Props = {
  idStory: number;
  /** The scene the table is on, which the card's link belongs to. */
  idStoryScene: number;
  item: SceneItem;
  /** How large the card is drawn: the storyteller's size, or the player's own. */
  size: CardSize;
  /** The players' notes on the element have been saved from its info popover. */
  onNotesChange: (idElement: number, notes: string | null) => void;
  /** The link's status has been changed from the card, or put back after a refusal. */
  onStatusChange: (idSceneElement: number, status: string) => void;
  /** A look at the scene: a tapped card has its marker alone, and the notes are read, not written. */
  readOnly?: boolean;
  /** The info popover ends with the element's History, as on a scene's preview. */
  withHistory?: boolean;
  /** The story's storyteller looking at a scene's preview: the picture's preview offers its annotation controls. */
  canAnnotate?: boolean;
  /** The storyteller has put the card's own picture up: the card is drawn expanded while it is. */
  pinned?: boolean;
};

/**
 * One element in the players' play space as a card, portrait or on its side
 * as its picture is: the players'
 * pill (PlayPill) drawn another way, on the face the storyteller's card has
 * (PlayCardFrame). The picture fills the card and opens full size when
 * pressed; the name the storyteller chose to show is inlaid at the upper
 * right; and what the pill has to press is in the lower left. A card
 * whose picture the storyteller puts up is drawn at twice its width while
 * it is up, and any card expands from the button in its upper right
 * (PlayCardFrame).
 *
 * What the players are given is the same as on the pill, and for the same
 * reasons: the title under the name, the link, the info button and the
 * element's other pictures all go with the storyteller's show_info, and the
 * name is drawn the same whichever field it is. A tapped or switched-off
 * card steps back as the pill does, with the same markers, and a tapped one
 * says so on hover. An Audio element the table is sounding has the pill's
 * controls under its name (PlayAudioControls).
 */
export function PlayCard({
  idStory,
  idStoryScene,
  item,
  size,
  onNotesChange,
  onStatusChange,
  readOnly = false,
  withHistory = false,
  canAnnotate = false,
  pinned = false,
}: Props) {
  const isDisabled = item.sceneStatus === SCENE_ELEMENT_DISABLED;
  const isTapped = item.sceneStatus === SCENE_ELEMENT_TAPPED;
  const showInfo = item.showInfo === true;
  const untap = usePlayUntap(idStory, idStoryScene, item, onStatusChange);
  const hasButtons = isDisabled || isTapped || showInfo;
  const track = usePlayAudioTrack(item);

  const card = (
    <Box display="inline-block" maxW="full">
      <PlayCardFrame
        label={item.label}
        size={size}
        status={item.sceneStatus}
        pinned={pinned}
        dimmed={isDisabled || isTapped}
        italic={isDisabled}
        pictureUrl={item.imageUrl}
        picture={
          item.imageUrl ? (
            <PillPicturePreview
              url={item.imageUrl}
              label={item.label}
              fogCovered={item.fogCovered === true}
              fogActive={item.fogActive === true}
              fit="cover"
              // The element's other pictures go with its info: while the
              // storyteller keeps that back, the card's picture is all.
              readPictures={
                showInfo && item.idSceneElement != null
                  ? () => readPlayPillPictures(idStory, item.idSceneElement!)
                  : undefined
              }
              actions={
                canAnnotate && item.idSceneElement != null ? (
                  <ScenePictureControls
                    idStory={idStory}
                    idSceneElement={item.idSceneElement}
                    label={item.label}
                    portalled={false}
                  />
                ) : undefined
              }
            />
          ) : undefined
        }
        title={
          <Text fontWeight="medium" maxW="full" truncate>
            {item.label}
          </Text>
        }
        subtitle={
          showInfo && item.detail ? (
            <OverflowTooltip fontSize="xs" color="fg.muted">
              {item.detail}
            </OverflowTooltip>
          ) : undefined
        }
        // An Audio element's controls under its name, as the storyteller's
        // card has them: a small card keeps its volume behind a button, for
        // want of height.
        audio={
          track ? (
            <PlayAudioControls track={track} size={size === "SMALL" ? "compact" : "card"} />
          ) : undefined
        }
        // How full the health indicator is, as the pill shows it: the
        // color alone, never the numbers, and whether or not the info is shown.
        health={item.health !== undefined ? <HealthDrop level={item.health} /> : undefined}
        buttons={
          hasButtons ? (
            <>
              {isDisabled && (
                <Box px="1.5" display="inline-flex">
                  <PlayDisabledMark />
                </Box>
              )}
              {isTapped &&
                (showInfo && !readOnly ? (
                  <PlayUntapButton label={item.label} onConfirm={untap} />
                ) : (
                  <Box px="1.5" display="inline-flex">
                    <PlayTappedMark />
                  </Box>
                ))}
              {showInfo && item.link && <PlayLinkButton label={item.label} link={item.link} />}
              {showInfo && (
                <PlayInfoPopover
                  label={item.label}
                  title={item.detail}
                  info={item.info}
                  idStory={idStory}
                  idElement={elementIdOf(item)}
                  notes={item.notes ?? null}
                  onNotesChange={onNotesChange}
                  readOnly={readOnly}
                  history={withHistory ? { idStoryScene } : null}
                />
              )}
            </>
          ) : undefined
        }
      />
    </Box>
  );

  // Tapped: the dimming and the marker are easy to miss, so the whole card
  // says so on hover, as the pill does.
  if (!isTapped) return card;
  return (
    <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
      <Tooltip.Trigger asChild>{card}</Tooltip.Trigger>
      <Portal>
        <Tooltip.Positioner>
          <Tooltip.Content>Tapped</Tooltip.Content>
        </Tooltip.Positioner>
      </Portal>
    </Tooltip.Root>
  );
}
