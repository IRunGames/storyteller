"use client";

import { IconButton, Portal, Tooltip } from "@chakra-ui/react";
import { Pin, PinOff } from "lucide-react";

type Props = {
  /** What the pill calls the element, to name the button. */
  label: string;
  /** Whether this is the picture the storyteller last put up on the players' table. */
  pictureUp: boolean;
  onToggle: () => void;
  /**
   * The pin over the upper left corner of the pill's full-size preview,
   * for whichever of the element's pictures it shows: larger, placed by the
   * preview, and its tooltip drawn inside the dialog, which makes the page
   * behind it inert.
   */
  inPreview?: boolean;
};

/**
 * The tack in the upper right corner of a pill's thumbnail: puts the
 * element's picture up full size on the players' table, and takes it down
 * (the preview.open and preview.close pulses). A pin while the picture is
 * down, which puts it up; a pin struck through while it is up, which takes
 * it down. The tooltip says which way pressing it goes: "Show for players",
 * "Hide for players". The accessible name says whose
 * picture, so a table of pills tells them apart.
 *
 * Drawn over the picture, so it carries the dark band the preview's close
 * button does rather than a theme colour that might vanish into the image.
 */
export function RunPictureTack({ label, pictureUp, onToggle, inPreview = false }: Props) {
  const tooltip = pictureUp ? "Hide for players" : "Show for players";
  const name = inPreview
    ? pictureUp
      ? "Hide this picture from the players"
      : "Show this picture to the players"
    : pictureUp
      ? `Hide ${label}'s picture from the players`
      : `Show ${label}'s picture to the players`;
  const iconSize = inPreview ? 16 : 12;
  const positioner = (
    <Tooltip.Positioner>
      <Tooltip.Content>{tooltip}</Tooltip.Content>
    </Tooltip.Positioner>
  );

  return (
    <Tooltip.Root openDelay={200} positioning={{ placement: inPreview ? "bottom" : "top" }}>
      <Tooltip.Trigger asChild>
        <IconButton
          aria-label={name}
          aria-pressed={pictureUp}
          size={inPreview ? "sm" : "2xs"}
          rounded="full"
          position={inPreview ? undefined : "absolute"}
          top={inPreview ? undefined : "-1.5"}
          right={inPreview ? undefined : "-1.5"}
          bg="blackAlpha.700"
          color="white"
          _hover={{ bg: "blackAlpha.800" }}
          onClick={onToggle}
        >
          {pictureUp ? <PinOff size={iconSize} /> : <Pin size={iconSize} />}
        </IconButton>
      </Tooltip.Trigger>
      {inPreview ? positioner : <Portal>{positioner}</Portal>}
    </Tooltip.Root>
  );
}
