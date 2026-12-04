import type { ReactNode } from "react";
import { Card, Stack } from "@chakra-ui/react";

type Props = {
  /** True when the page has a cover behind it: the card is then a dark panel over it. */
  onImage?: boolean;
  /**
   * The id of the card's heading when the card is one section of the page
   * (Recent sessions, Stat Block Definitions, Attachments; an element's
   * details, stat blocks, hands and pictures): the card is then the section,
   * a region named by its heading. The story's own card, the head with the
   * Players section in it, leaves it out.
   */
  headingId?: string;
  /** The space between what the card holds. */
  gap?: string;
  children: ReactNode;
};

/**
 * A card on a page of cards (a story's page, an element's edit page), so
 * where one part of the page ends and the next begins is drawn rather than
 * left to the spacing between them. Each sits in a PageCell of the page's
 * PageColumns.
 *
 * Over a cover each card is a dark panel of its own, white text on it, in
 * place of the one panel the whole page used to sit on: the cover shows
 * between the cards, and the panel is dark whatever the theme, which a
 * light theme's card colour would not be. Without a cover the card is
 * Chakra's own.
 */
export function PageCard({ onImage = false, headingId, gap = "4", children }: Props) {
  return (
    <Card.Root
      as={headingId ? "section" : "div"}
      aria-labelledby={headingId}
      bg={onImage ? "blackAlpha.700" : undefined}
      borderColor={onImage ? "whiteAlpha.200" : undefined}
      color={onImage ? "white" : undefined}
    >
      <Card.Body p={{ base: "5", md: "6" }}>
        <Stack gap={gap}>{children}</Stack>
      </Card.Body>
    </Card.Root>
  );
}
