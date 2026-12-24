"use client";

import { useState, type ReactNode } from "react";
import { Box, HStack, Stack } from "@chakra-ui/react";
import { Maximize2, Minimize2 } from "lucide-react";
import { CARD_ASPECT, CARD_WIDTHS, EXPANDED_CARD_WIDTHS, type CardSize } from "@/lib/element-view";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { glass } from "@/theme";
import { usePictureOrientation } from "./use-picture-orientation";

type Props = {
  /** What the element is called, which names the card. */
  label: string;
  size: CardSize;
  /** The element's picture, filling the card; nothing for an element without one. */
  picture?: ReactNode;
  /**
   * The picture's address, read for its shape: a picture wider than tall
   * turns the card on its side (usePictureOrientation).
   */
  pictureUrl?: string | null;
  /** At the picture's upper left, under the name: the storyteller's tack, picture count and fog mark. */
  corner?: ReactNode;
  /** The name, inlaid in the upper right. */
  title: ReactNode;
  /** Under the name: the element's title line. */
  subtitle?: ReactNode;
  /** Under the title, on the same bar: an Audio element's controls. */
  audio?: ReactNode;
  /** The element's health drop, in the upper left corner, on the name's line. */
  health?: ReactNode;
  /** In the lower left: everything the pill has to press, in the pill's order. */
  buttons?: ReactNode;
  /** The link's scene status, for the tests and for a style that reads it. */
  status?: string;
  /** Hidden from the players: the theme's highlight round the card as a border and a glow. */
  hidden?: boolean;
  /** One of its pictures is up on the players' table: the second highlight glows round the card. */
  pictureUp?: boolean;
  /**
   * The card's own picture is the one up on the players' table, from its
   * tack: the card is drawn expanded for as long as it is, on the
   * storyteller's table and the players' alike.
   */
  pinned?: boolean;
  /** Tapped or switched off: the card steps back, its picture fainter and its text a shade dimmer. */
  dimmed?: boolean;
  /** Switched off in the scene: the text in italics. */
  italic?: boolean;
};

/**
 * The face of a card, the alternative to a pill in a play space
 * (lib/element-view.ts): the same on the storyteller's tables and the
 * players', which each put their own name, buttons and picture on it. The
 * element's picture fills the card, a little see-through so the scene's
 * cover is felt behind it; the name and the title under it are inlaid in
 * the upper right, on a bar across the top of the card, and the buttons
 * sit in the lower left, both on the panel
 * colour the pills use so they read over any picture. A card with no
 * picture is the panel colour alone.
 *
 * Its width is the size's and its height follows from the cut of a playing
 * card (CARD_ASPECT): portrait, or on its side once its picture has loaded
 * and is wider than tall, as wide then as it would have been tall, so the
 * picture is cropped as little as it is on a portrait card of a portrait
 * picture. It is drawn portrait until the picture has loaded, then turns;
 * a picture seen once on the page turns its cards at once after that. The
 * buttons wrap onto a second row where a small card has not the width for
 * them.
 *
 * A card is drawn expanded, at twice its width, while its own picture is up
 * for the players (pinned), in place of the full-size preview a pill's
 * picture opens there; and from the button at the picture's upper right,
 * under the name's bar, which expands or collapses this card alone, on this
 * table alone, so any number may be expanded at once. The button's choice
 * holds until the card's picture next goes up or comes down, and then the
 * storyteller's word is what is drawn.
 */
export function PlayCardFrame({
  label,
  size,
  picture,
  pictureUrl,
  corner,
  title,
  subtitle,
  audio,
  health,
  buttons,
  status,
  hidden = false,
  pictureUp = false,
  pinned = false,
  dimmed = false,
  italic = false,
}: Props) {
  // The viewer's own choice from the button, or null while they follow the
  // pin. Dropped during render when the pin changes, the way React asks for
  // state that follows a prop, so no frame shows the old size.
  const [own, setOwn] = useState<boolean | null>(null);
  const [seenPinned, setSeenPinned] = useState(pinned);
  if (seenPinned !== pinned) {
    setSeenPinned(pinned);
    setOwn(null);
  }
  const expanded = own ?? pinned;
  const landscape = usePictureOrientation(picture ? pictureUrl : null) === "landscape";
  const across = expanded ? EXPANDED_CARD_WIDTHS[size] : CARD_WIDTHS[size];
  const glow = pictureUp
    ? "0 0 10px 2px var(--chakra-colors-run-picture-up)"
    : hidden
      ? "0 0 10px 1px var(--chakra-colors-run-hidden)"
      : undefined;

  return (
    <Box
      as="article"
      aria-label={label}
      position="relative"
      w={landscape ? `calc(${across} / ${CARD_ASPECT})` : across}
      maxW="full"
      aspectRatio={landscape ? 1 / CARD_ASPECT : CARD_ASPECT}
      transition="width 0.15s"
      borderWidth={hidden ? "2px" : "1px"}
      borderColor={hidden ? "run.hidden" : undefined}
      boxShadow={glow}
      rounded="xl"
      bg="bg.panel/85"
      backdropFilter="blur(6px)"
      data-scene-status={status}
      data-picture-up={pictureUp}
      data-card-size={size}
      data-expanded={expanded}
      data-orientation={landscape ? "landscape" : "portrait"}
    >
      {/* The picture's own layer, clipped to the card's corners; the card
          itself is not clipped, so its glow and what sits on it are whole. */}
      {picture && (
        <Box
          position="absolute"
          inset="0"
          rounded="inherit"
          overflow="hidden"
          opacity={dimmed ? 0.5 : 0.92}
        >
          {picture}
        </Box>
      )}
      {/* The top of the card: the name's bar, against the card's top edge
          and across its whole width, and under it at the left what marks
          the picture, so the two never share a line and a long name has
          the whole width. The wrapper lets the pointer through to the
          picture; only what is on it takes a press. */}
      <Stack position="absolute" top="0" left="0" right="0" gap="2.5" pointerEvents="none">
        <Stack
          w="full"
          minW="0"
          gap="0"
          px="2"
          py="1"
          // The card's own top corners, and square below, where it meets
          // the picture.
          roundedTop="inherit"
          // More opaque than the glass the buttons sit on: the name has to
          // be read at a glance over whatever the picture is.
          bg="bg.panel/85"
          backdropFilter="blur(6px)"
          fontSize={size === "SMALL" && !expanded ? "xs" : "sm"}
          fontStyle={italic ? "italic" : undefined}
          color={italic ? "fg.subtle" : dimmed || hidden ? "fg.muted" : undefined}
          textAlign="end"
          alignItems="flex-end"
          pointerEvents="auto"
        >
          {/* The name's line: the health drop in the bar's upper left
              corner, and the name against the right, cut off before it
              reaches the drop. The bar is the card's whole width, so there
              is always room for both on the one line. */}
          <HStack gap="1.5" w="full" minW="0" justify="space-between">
            <Box display="inline-flex" flexShrink="0">
              {health}
            </Box>
            <Box minW="0" display="flex" justifyContent="flex-end">
              {title}
            </Box>
          </HStack>
          {/* Held to the bar's width: on its own the line would be as wide
              as its text, and a long title would run off the card in place
              of being cut off. */}
          {subtitle && (
            <Box minW="0" maxW="full">
              {subtitle}
            </Box>
          )}
          {/* The bar's own width, read from the start: the controls are a
              row to use, not a line of the name. */}
          {audio && (
            <Box w="full" textAlign="start">
              {audio}
            </Box>
          )}
        </Stack>
        {/* Under the bar: what marks the picture at the left, and the
            card's expand button at the right. */}
        <HStack justify="space-between" align="flex-start" gap="1" px="1.5">
          {/* Without marks there is nothing here to press, so the place is
              held by a box that lets the pointer through to the picture. */}
          <Box position="relative" boxSize="8" pointerEvents={corner ? "auto" : undefined}>
            {corner}
          </Box>
          <Box display="inline-flex" rounded="full" pointerEvents="auto" css={glass}>
            <IconButtonWithTooltip
              label={expanded ? `Collapse ${label}` : `Expand ${label}`}
              onClick={() => setOwn(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </IconButtonWithTooltip>
          </Box>
        </HStack>
      </Stack>
      {buttons && (
        <HStack
          position="absolute"
          bottom="1.5"
          left="1.5"
          maxW="calc(100% - 0.75rem)"
          gap="0"
          wrap="wrap"
          p="0.5"
          rounded="2xl"
          css={glass}
        >
          {buttons}
        </HStack>
      )}
    </Box>
  );
}
