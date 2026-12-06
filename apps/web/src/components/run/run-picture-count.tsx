"use client";

import { chakra } from "@chakra-ui/react";

/**
 * How many pictures a pill's element has, in the lower left corner of its
 * picture, there only when there is more than one: the link's for the scene
 * and the element's own, which the pill's full-size preview moves between.
 * Over the picture, so it takes the cards' dark band as the fog mark in the
 * other corner does; it passes presses through to the picture under it.
 */
export function RunPictureCount({ count }: { count: number }) {
  if (count < 2) return null;
  return (
    <chakra.span
      data-testid="pill-picture-count"
      aria-label={`${count} pictures`}
      role="img"
      position="absolute"
      insetStart="0.5"
      bottom="0.5"
      minW="4"
      h="4"
      px="1"
      rounded="full"
      bg="blackAlpha.700"
      color="white"
      fontSize="2xs"
      fontWeight="semibold"
      lineHeight="4"
      textAlign="center"
      pointerEvents="none"
    >
      {count}
    </chakra.span>
  );
}
