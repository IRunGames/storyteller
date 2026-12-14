"use client";

import type { ReactNode } from "react";
import { Box, HStack, Stack } from "@chakra-ui/react";
import { CARD_ASPECT, CARD_WIDTHS, type CardSize } from "@/lib/element-view";
import { glass } from "@/theme";

type Props = {
  /** What the element is called, which names the card. */
  label: string;
  size: CardSize;
  /** The element's picture, filling the card; nothing for an element without one. */
  picture?: ReactNode;
  /** At the picture's upper left, under the name: the storyteller's tack, picture count and fog mark. */
  corner?: ReactNode;
  /** The name, inlaid in the upper right. */
  title: ReactNode;
  /** Under the name: the element's title line. */
  subtitle?: ReactNode;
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
  /** Tapped or switched off: the card steps back, its picture fainter and its text a shade dimmer. */
  dimmed?: boolean;
  /** Switched off in the scene: the text in italics. */
  italic?: boolean;
};

/**
 * The face of a portrait card, the alternative to a pill in a play space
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
 * card (CARD_ASPECT). The buttons wrap onto a second row where a small card
 * has not the width for them.
 */
export function PlayCardFrame({
  label,
  size,
  picture,
  corner,
  title,
  subtitle,
  health,
  buttons,
  status,
  hidden = false,
  pictureUp = false,
  dimmed = false,
  italic = false,
}: Props) {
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
      w={CARD_WIDTHS[size]}
      maxW="full"
      aspectRatio={CARD_ASPECT}
      borderWidth={hidden ? "2px" : "1px"}
      borderColor={hidden ? "run.hidden" : undefined}
      boxShadow={glow}
      rounded="xl"
      bg="bg.panel/85"
      backdropFilter="blur(6px)"
      data-scene-status={status}
      data-picture-up={pictureUp}
      data-card-size={size}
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
          fontSize={size === "SMALL" ? "xs" : "sm"}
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
          {subtitle}
        </Stack>
        {corner && (
          <Box position="relative" alignSelf="flex-start" ms="1.5" boxSize="8" pointerEvents="auto">
            {corner}
          </Box>
        )}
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
