"use client";

import { useRef } from "react";
import { Box, chakra, Heading, Popover, Portal } from "@chakra-ui/react";
import { ChevronDown, Dices, X } from "lucide-react";
import { elementIdOf } from "@/lib/scene-elements";
import type { CardSize } from "@/lib/element-view";
import { OverflowTooltip } from "@/components/popovers/overflow-tooltip";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { ElementStatBlocks } from "@/components/stat-blocks/stat-block-view";
import { HealthDrop } from "@/components/table-shell/health-drop";
import { PlayCardFrame } from "@/components/table-shell/play-card-frame";
import { RunElementImagePopover } from "./run-element-image-popover";
import { RunElementPanel } from "./run-element-panel";
import { FogMark } from "./run-fog-mark";
import { RunInfoToggle } from "./run-info-toggle";
import { RunPictureCount } from "./run-picture-count";
import { RunPictureTack } from "./run-picture-tack";
import { RunPillName } from "./run-pill-name";
import { RunPillPreview } from "./run-pill-preview";
import { RunAudioControls } from "./run-audio-controls";
import { RunSceneStatusMenu } from "./run-scene-status-menu";
import { useRunPlayPill, withPicture, type RunPlayPillProps } from "./use-run-play-pill";

type Props = RunPlayPillProps & {
  /** How large the card is drawn, the scene's own (story_scenes.card_size). */
  size: CardSize;
};

/**
 * One item of the storyteller's play space as a card, portrait or on its
 * side as its picture is (PlayCardFrame): the pill
 * (RunPlayPill) drawn another way, with everything the pill offers and the
 * same behaviour, since both take it from useRunPlayPill. The element's
 * picture fills the card and opens full size when pressed; its tack, its
 * picture count and its fog mark sit at the upper left, under the name;
 * the name, a dropdown of the fields it can show, is inlaid at the upper
 * right with the title under it, on a bar across the top of the card,
 * the health drop in that bar's upper left corner; an Audio element's
 * controls under the title on the same bar (RunAudioControls), the volume
 * and Play for players in place but on a small card, which keeps them
 * behind its volume button as a pill does, for want of height; the card
 * keeps its cover. The info toggle, the status
 * menu, the die and the chevron are in the lower left. An element with no picture
 * has the + that gives it one among the buttons. While the card's picture is
 * up for the players from its tack the card is drawn at twice its width, as
 * the players' card is, and any card expands from the button in its upper
 * right (PlayCardFrame).
 *
 * The one difference from the pill is where the element panel and the stat
 * blocks open. A pill opens them underneath itself; a card is too
 * narrow to hold them, so they open in a popover beside the card, which
 * stays open until the chevron or the die is pressed again, its ✕ is, or
 * Escape: a press elsewhere on the table does not close it, as it does not
 * close a pill's panel, so a half-written form is not lost to a stray
 * click.
 */
export function RunPlayCard(props: Props) {
  const pill = useRunPlayPill(props);
  const { idStory, idStoryScene, item, stackTag, sceneStacks, locked = false, size } = props;
  const { replace } = pill;
  const { status, linked, live, isHidden, isDisabled, isTapped, showInfo, open, toggle, rolls } =
    pill;
  const { up, toggleImage, pickStatus, toggleInfo, highlighted } = pill;
  const card = useRef<HTMLDivElement>(null);
  const panelTitle = open === "stats" ? `Stat blocks for ${item.label}` : `About ${item.label}`;

  return (
    <Popover.Root
      open={open !== null}
      onOpenChange={(details) => {
        if (!details.open) pill.close();
      }}
      closeOnInteractOutside={false}
      positioning={{
        placement: "right-start",
        getAnchorRect: () => card.current?.getBoundingClientRect() ?? null,
      }}
    >
      <Box ref={card} display="inline-block" maxW="full">
        <PlayCardFrame
          label={item.label}
          size={size}
          status={status}
          hidden={isHidden}
          pictureUp={up !== null}
          // Only the card's own picture, from its tack: another of the
          // element's, from the preview's pin, is not what the card shows.
          pinned={up !== null && up.idAttachment === null}
          dimmed={isTapped || isDisabled}
          italic={isDisabled}
          pictureUrl={item.imageUrl}
          picture={
            item.imageUrl ? (
              <RunPillPreview
                idStory={idStory}
                item={item}
                live={live}
                up={up}
                canPin={pill.canPin}
                onTogglePinned={pill.togglePinned}
                fit="cover"
              />
            ) : undefined
          }
          corner={
            item.imageUrl ? (
              <>
                {item.annotated && <FogMark />}
                {item.pictureCounts && (
                  <RunPictureCount count={item.pictureCounts.scene + item.pictureCounts.element} />
                )}
                {live && pill.canPin && (
                  <RunPictureTack
                    label={item.label}
                    pictureUp={up !== null}
                    onToggle={toggleImage}
                  />
                )}
              </>
            ) : undefined
          }
          title={
            <RunPillName
              item={item}
              live={live}
              isDisabled={isDisabled}
              highlighted={highlighted}
              onPick={pill.pickShowing}
            />
          }
          subtitle={
            item.detail ? (
              <OverflowTooltip
                fontSize="xs"
                color={isDisabled || isHidden ? "fg.subtle" : "fg.muted"}
              >
                {item.detail}
              </OverflowTooltip>
            ) : undefined
          }
          // An Audio element's controls, under its name; its cover stays.
          audio={
            item.audio !== undefined ? (
              <RunAudioControls item={item} size={size === "SMALL" ? "compact" : "card"} />
            ) : undefined
          }
          health={item.health !== undefined ? <HealthDrop level={item.health} /> : undefined}
          buttons={
            linked ? (
              <>
                {linked && (
                  <RunInfoToggle showInfo={showInfo} onToggle={live ? toggleInfo : undefined} />
                )}
                {live && status !== undefined && (
                  <RunSceneStatusMenu label={item.label} status={status} onChange={pickStatus} />
                )}
                {live && !item.imageUrl && (
                  <RunElementImagePopover
                    idStory={idStory}
                    idStoryScene={idStoryScene}
                    idElement={elementIdOf(item)}
                    label={item.label}
                    onPicked={(imageUrl, picture) =>
                      replace(
                        picture
                          ? withPicture({ ...item, imageUrl }, picture)
                          : { ...item, imageUrl },
                      )
                    }
                  />
                )}
                {linked && rolls && (
                  <IconButtonWithTooltip
                    label={`Stat blocks for ${item.label}`}
                    expanded={open === "stats"}
                    onClick={() => toggle("stats")}
                  >
                    <Dices />
                  </IconButtonWithTooltip>
                )}
                {linked && (
                  <IconButtonWithTooltip
                    label={`About ${item.label}`}
                    expanded={open === "about"}
                    onClick={() => toggle("about")}
                  >
                    <chakra.span
                      display="inline-flex"
                      transition="transform 0.15s"
                      transform={open === "about" ? "rotate(180deg)" : undefined}
                    >
                      <ChevronDown />
                    </chakra.span>
                  </IconButtonWithTooltip>
                )}
              </>
            ) : undefined
          }
        />
      </Box>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="md" maxW="90vw" maxH="80vh" overflowY="auto">
            <Popover.Header display="flex" alignItems="center" justifyContent="space-between">
              <Popover.Title fontWeight="semibold">{panelTitle}</Popover.Title>
              <Popover.CloseTrigger asChild>
                <IconButtonWithTooltip label="Close" portalled={false}>
                  <X />
                </IconButtonWithTooltip>
              </Popover.CloseTrigger>
            </Popover.Header>
            <Popover.Body>
              {/* Mounted only while open, so each opening loads afresh, as
                  under a pill. */}
              {linked && rolls && open === "stats" && (
                <ElementStatBlocks
                  holder={{ idStory, idSceneElement: item.idSceneElement! }}
                  canEdit={!locked}
                  // A roll is said in the chat as the players know the
                  // element; an invisible element's stays with the storyteller.
                  rollAs={{ title: item.label, quiet: isHidden }}
                />
              )}
              {linked && open === "about" && (
                <RunElementPanel
                  idStory={idStory}
                  idStoryScene={idStoryScene}
                  idElement={elementIdOf(item)}
                  idSceneElement={item.idSceneElement ?? null}
                  label={item.label}
                  locked={locked}
                  canEdit={!locked}
                  heading={(text) => (
                    <Heading as="h3" size="sm">
                      {text}
                    </Heading>
                  )}
                  stackTag={stackTag}
                  sceneStacks={sceneStacks}
                />
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
