"use client";

import { Children, isValidElement, useState, type ReactNode } from "react";
import { Box, HStack, IconButton, Portal, Stack, Tooltip } from "@chakra-ui/react";
import { Maximize2, Minimize2 } from "lucide-react";
import { PageCard } from "@/components/page-cards/page-card";
import { PageCell, PageColumns } from "@/components/page-cards/page-columns";

type Props = {
  /** True when the page has a cover behind it: the panel then draws itself. */
  onImage: boolean;
  /** Anything for the end of the second line, across from the details; the doors moved into the title's menu. */
  doors?: ReactNode;
  /** At the end of the title's line, before the expand button: the story card's heart. */
  corner?: ReactNode;
  /** The title and what sits beside it, at the start of the first line. */
  heading: ReactNode;
  /** The lines under the title, the game system first: the second line's start. */
  details: ReactNode;
  /** The section that shares the head's card, after the details: the Players. */
  headSection?: ReactNode;
  /** The cards after the head's, each a PageCard of its own. */
  children: ReactNode;
};

/**
 * The story page's column and the cards in it. The first card is the
 * story's own: its head, then the section handed in to share it (the
 * Players); the other sections follow it, a card each. The head is two
 * lines in the flow of the page: the first has the title and what sits
 * beside it at the start and, at the end, the story card's heart with the
 * expand button to its right; the second has the details, the game system
 * first, at the start and the storyteller's doors across from them at the
 * end. Nothing floats over the text, so the title can run as long as it
 * likes. The cards float in PageColumns. The button, the storyboard card's
 * Expand and Shrink, makes every card the window's full width, edge to
 * edge, stacked in one column, for the long lists further down, the sessions
 * and the attachments, and back again; it is hidden on a phone, where the
 * cards already have the whole width. A client component of its own, so
 * StoryDetails around it can go on rendering on the server with the width the
 * only state here.
 */
export function StoryPanel({
  onImage,
  doors,
  corner,
  heading,
  details,
  headSection,
  children,
}: Props) {
  const [wide, setWide] = useState(false);
  const size = wide ? "Shrink page" : "Expand page";

  return (
    // roomy: the cards widen with the window from xl, so the Decks section's
    // decks sit side by side at a laptop's width (PageColumns).
    <PageColumns wide={wide} roomy>
      <PageCell>
        <PageCard onImage={onImage} gap="8">
          <Stack gap="2">
            <HStack justify="space-between" align="start" gap="4" wrap="wrap">
              {heading}
              <HStack gap="1" flexShrink="0" ms="auto">
                {corner}
                <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
                  <Tooltip.Trigger asChild>
                    <IconButton
                      type="button"
                      aria-label={size}
                      aria-pressed={wide}
                      variant="ghost"
                      size="sm"
                      rounded="full"
                      color={onImage ? "whiteAlpha.900" : undefined}
                      _hover={onImage ? { bg: "whiteAlpha.200" } : undefined}
                      hideBelow="md"
                      onClick={() => setWide(!wide)}
                    >
                      {wide ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                    </IconButton>
                  </Tooltip.Trigger>
                  <Portal>
                    <Tooltip.Positioner>
                      <Tooltip.Content>{size}</Tooltip.Content>
                    </Tooltip.Positioner>
                  </Portal>
                </Tooltip.Root>
              </HStack>
            </HStack>
            <HStack justify="space-between" align="start" gap="4">
              <Box flex="1" minW="0">
                {details}
              </Box>
              {doors && (
                <HStack gap="1" flexShrink="0">
                  {doors}
                </HStack>
              )}
            </HStack>
          </Stack>
          {headSection}
        </PageCard>
      </PageCell>
      {Children.toArray(children).map((child, i) => (
        // toArray keys each section, so a section that comes or goes keeps
        // the others in their cells.
        <PageCell key={isValidElement(child) ? (child.key ?? i) : i}>{child}</PageCell>
      ))}
    </PageColumns>
  );
}
