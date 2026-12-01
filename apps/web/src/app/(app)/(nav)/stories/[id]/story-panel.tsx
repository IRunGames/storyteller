"use client";

import { Children, isValidElement, useState, type ReactNode } from "react";
import { Box, Container, HStack, IconButton, Portal, Stack, Tooltip } from "@chakra-ui/react";
import { Maximize2, Minimize2 } from "lucide-react";
import { StoryPageCard } from "./story-page-card";

/**
 * One card's place in the page's columns: kept whole in one column, with the
 * gap under it. A section that draws nothing leaves its cell empty, and an
 * empty cell is not shown, so it takes no place.
 */
function PageCell({ children }: { children: ReactNode }) {
  return (
    <Box
      pb={{ base: "6", xl: "4" }}
      css={{ breakInside: "avoid", "&:empty": { display: "none" }, "&:last-child": { pb: "0" } }}
    >
      {children}
    </Box>
  );
}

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
  /** The cards after the head's, each a StoryPageCard of its own. */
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
 * likes. The column is a reading width to begin with. On an extra-large
 * screen it starts wider and the cards sit in two columns at their own
 * heights, filling the first column top to bottom before the next, the
 * browser balancing the columns' heights; from 2xl it is the whole window
 * less a narrower gutter, in three columns. The button, the storyboard
 * card's Expand and Shrink, makes every card the window's full width, edge to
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
    // The gutter is the Container's own padding. From 2xl the column is the
    // whole window less a narrower gutter, for a third column; expanded, the
    // cards are the whole window wide, one under another, with no gutter.
    <Container
      maxW={wide ? "full" : { base: "3xl", xl: "7xl", "2xl": "full" }}
      px={wide ? "0" : { base: "4", md: "6", lg: "8", "2xl": "6" }}
      py={{ base: "8", xl: "6" }}
      position="relative"
      data-wide={wide || undefined}
    >
      {/* One column; two at extra-large and three from 2xl; one again when
          expanded. Cards fill each column top to bottom before the next, at
          their own heights, and stay in the page's order for the keyboard
          and screen readers. */}
      <Box columnCount={wide ? 1 : { base: 1, xl: 2, "2xl": 3 }} columnGap="4">
        <PageCell>
          <StoryPageCard onImage={onImage} gap="8">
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
          </StoryPageCard>
        </PageCell>
        {Children.toArray(children).map((child, i) => (
          // toArray keys each section, so a section that comes or goes keeps
          // the others in their cells.
          <PageCell key={isValidElement(child) ? (child.key ?? i) : i}>{child}</PageCell>
        ))}
      </Box>
    </Container>
  );
}
