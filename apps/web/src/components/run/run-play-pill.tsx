"use client";

import { Box, chakra, Heading, HStack, Stack } from "@chakra-ui/react";
import { ChevronDown, Dices } from "lucide-react";
import { elementIdOf } from "@/lib/scene-elements";
import { OverflowTooltip } from "@/components/popovers/overflow-tooltip";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { RunElementImagePopover } from "./run-element-image-popover";
import { RunElementPanel } from "./run-element-panel";
import { ElementStatBlocks } from "@/components/stat-blocks/stat-block-view";
import { RunInfoToggle } from "./run-info-toggle";
import { RunPictureTack } from "./run-picture-tack";
import { FogMark } from "./run-fog-mark";
import { RunPictureCount } from "./run-picture-count";
import { RunSceneStatusMenu } from "./run-scene-status-menu";
import { HealthDrop } from "@/components/table-shell/health-drop";
import { glass } from "@/theme";
import { RunPillName } from "./run-pill-name";
import { RunPillPreview } from "./run-pill-preview";
import { RunAudioControls } from "./run-audio-controls";
import { useRunPlayPill, withPicture, type RunPlayPillProps } from "./use-run-play-pill";

/**
 * One item in a stack of the play space. An element linked to the scene
 * leads with its info toggle (whether the players see its description) and
 * its status menu (RunSceneStatusMenu), its name is a dropdown of the fields
 * it can show, and a chevron at its end opens the element panel
 * (RunElementPanel) in place under it; a die before the chevron, on an
 * element whose link carries a stat block, opens the blocks alone
 * (ElementStatBlocks) instead, one or the other at a time. Its thumbnail carries a tack
 * (RunPictureTack) that puts the picture up full size on the players' table
 * and takes it down, a pulse over the story's topic rather than anything
 * written, with the theme's second highlight glowing round the thumbnail
 * while it is up; and, with more than one picture between the link and the
 * element, how many (RunPictureCount), which its full-size preview moves
 * between, with a pin that puts whichever it shows up. It shows its scene
 * status: hidden
 * from the players (INVISIBLE) with the theme's highlight round it as a
 * border and a glow, tapped (TAPPED) a shade dimmer, switched off (DISABLED)
 * in grey italics; the menu's icon says which either way. It has no ✕:
 * taking an element out of the scene is the panel's − beside In this scene.
 * An Audio element has its controls on a line under its name
 * (RunAudioControls), the volume and Play for players behind the volume
 * button. Anything the page alone holds is just its name and, for an Audio
 * element, its controls. Every change to the item goes to the table's play
 * space (useSceneItemsContext), which owns it.
 */
export function RunPlayPill(props: RunPlayPillProps) {
  const pill = useRunPlayPill(props);
  const { idStory, idStoryScene, item, stackTag, sceneStacks, locked = false } = props;
  const { replace } = pill;
  const { status, linked, live, isHidden, isDisabled, isTapped, showInfo, open, toggle, rolls } =
    pill;
  const { up, toggleImage, pickStatus, toggleInfo, highlighted } = pill;

  return (
    <Stack
      gap="0"
      borderWidth={isHidden ? "2px" : "1px"}
      borderColor={isHidden ? "run.hidden" : undefined}
      boxShadow={isHidden ? "0 0 10px 1px var(--chakra-colors-run-hidden)" : undefined}
      rounded="2xl"
      css={glass}
      data-scene-status={status}
    >
      <HStack gap="2" p="2" ps={linked ? "1" : "3"}>
        {/* The toggle and the status lead, left of the name: what the
            players see of the element is the first thing the storyteller
            reads on the pill. Pulled in towards the name: the buttons' own
            padding already spaces them, so the row's gap on top of that
            read as a hole. */}
        {linked && (
          <HStack gap="0" flexShrink="0" me="-1.5">
            <RunInfoToggle showInfo={showInfo} onToggle={live ? toggleInfo : undefined} />
            {live && status !== undefined && (
              <RunSceneStatusMenu label={item.label} status={status} onChange={pickStatus} />
            )}
          </HStack>
        )}
        {item.imageUrl ? (
          // Pressed, the picture opens full size, with the element's other
          // pictures to move to (PillPicturePreview); its tags are the
          // attachment's, not the element's, so the preview leaves them out,
          // and offers the picture's annotation controls in their place. The
          // fog mark says it is annotated, and
          // a note over the picture says when the players see none of it.
          // The frame round it carries the glow and the tack: the tack sits
          // past the corner, which the picture's own overflow clip would cut
          // off.
          <Box
            position="relative"
            flexShrink="0"
            boxSize="14"
            rounded="sm"
            boxShadow={up ? "0 0 10px 2px var(--chakra-colors-run-picture-up)" : undefined}
            data-picture-up={up !== null}
          >
            <Box boxSize="14" rounded="sm" overflow="hidden">
              <RunPillPreview
                idStory={idStory}
                item={item}
                live={live}
                up={up}
                canPin={pill.canPin}
                onTogglePinned={pill.togglePinned}
              />
            </Box>
            {item.annotated && <FogMark />}
            {item.pictureCounts && (
              <RunPictureCount count={item.pictureCounts.scene + item.pictureCounts.element} />
            )}
            {live && pill.canPin && (
              <RunPictureTack label={item.label} pictureUp={up !== null} onToggle={toggleImage} />
            )}
          </Box>
        ) : (
          // In the picture's place, beside the status: a + to give the
          // element one from the story's or the scene's attachments.
          live && (
            <Box flexShrink="0" me="-1.5">
              <RunElementImagePopover
                idStory={idStory}
                idStoryScene={idStoryScene}
                idElement={elementIdOf(item)}
                label={item.label}
                onPicked={(imageUrl, picture) =>
                  replace(
                    picture ? withPicture({ ...item, imageUrl }, picture) : { ...item, imageUrl },
                  )
                }
              />
            </Box>
          )
        )}
        {/* How full the health indicator is, just before the name and
            outside its dropdown, so pressing it opens nothing. */}
        {item.health !== undefined && <HealthDrop level={item.health} />}
        <Stack
          gap="0"
          flex="1"
          minW="0"
          fontStyle={isDisabled ? "italic" : undefined}
          // Hidden from the players, or tapped: the text a shade dimmer, the
          // border and glow round the pill saying which.
          color={isDisabled ? "fg.subtle" : isHidden || isTapped ? "fg.muted" : undefined}
        >
          <RunPillName
            item={item}
            live={live}
            isDisabled={isDisabled}
            highlighted={highlighted}
            onPick={pill.pickShowing}
          />
          {/* The title, with the whole of it as a tooltip when it is cut off. */}
          {item.detail && (
            <OverflowTooltip
              fontSize="sm"
              color={isDisabled || isHidden ? "fg.subtle" : "fg.muted"}
            >
              {item.detail}
            </OverflowTooltip>
          )}
        </Stack>
        {/* The die opens the stat blocks alone under the pill. */}
        {linked && rolls && (
          <IconButtonWithTooltip
            label={`Stat blocks for ${item.label}`}
            expanded={open === "stats"}
            onClick={() => toggle("stats")}
          >
            <Dices />
          </IconButtonWithTooltip>
        )}
        {/* The chevron at the end opens the panel under the pill, and turns
            over while it is open. */}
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
      </HStack>
      {/* An Audio element's controls, on a line of their own under its
          name: the bar needs the pill's whole width, which the name's
          column, between the picture and the buttons, does not have. */}
      {item.audio !== undefined && (
        <Box px="2" pb="2">
          <RunAudioControls item={item} size="pill" />
        </Box>
      )}
      {/* Mounted only while open, so each opening loads the blocks afresh.
          A region named as the die is, so it is found by what opened it. */}
      {linked && rolls && open === "stats" && (
        <Box
          role="region"
          aria-label={`Stat blocks for ${item.label}`}
          borderTopWidth="1px"
          px="3"
          pt="2"
          pb="3"
        >
          <ElementStatBlocks
            holder={{ idStory, idSceneElement: item.idSceneElement! }}
            canEdit={!locked}
            // A roll is said in the chat as the players know the element;
            // an invisible element's stays with the storyteller.
            rollAs={{ title: item.label, quiet: isHidden }}
          />
        </Box>
      )}
      {/* Mounted only while open, so each opening loads the element afresh.
          A region named as the chevron is, so it is found by what opened it. */}
      {linked && open === "about" && (
        <Box
          role="region"
          aria-label={`About ${item.label}`}
          borderTopWidth="1px"
          px="3"
          pt="2"
          pb="3"
        >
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
        </Box>
      )}
    </Stack>
  );
}
