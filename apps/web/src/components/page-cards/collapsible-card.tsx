"use client";

import { useId, useState, type ReactNode } from "react";
import { Card, chakra, Collapsible, Heading, HStack, Stack } from "@chakra-ui/react";
import { ChevronDown, ChevronRight, FoldHorizontal, UnfoldHorizontal } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { PageCard } from "./page-card";
import { usePageCell } from "./page-columns";

type TitleSize = "2xl" | "xl" | "md" | "xs";

/** The chevron beside a title of each size, so it reads as part of the words. */
const CHEVRON_SIZES: Record<TitleSize, number> = { "2xl": 24, xl: 22, md: 18, xs: 14 };

type Props = {
  /** The card's heading words, which open and close it. */
  title: ReactNode;
  /**
   * How it is drawn: "page" a card of a page of cards (PageCard), a region
   * named by its title; "inner" a small card inside another, such as a stat
   * block in the stat blocks card; "plain" no card at all, a section inside
   * a card that folds the same way, such as the stat blocks to add.
   */
  variant?: "page" | "inner" | "plain";
  /** The heading's element; h2 for a page's card, h4 otherwise. */
  headingAs?: "h2" | "h3" | "h4" | "h5";
  /** The heading's size; md for a page's card, xs otherwise. */
  titleSize?: TitleSize;
  /** The heading's colour, the chevron's with it, where it is not the text's own. */
  titleColor?: string;
  /**
   * What sits right after the heading, outside its toggle and shown folded
   * or open: a badge about the whole section, such as a story's stat block's
   * LOCAL or SYSTEM.
   */
  beside?: ReactNode;
  /** A page's card over a cover: a dark panel of its own (PageCard). */
  onImage?: boolean;
  /**
   * The buttons at the far end of the title line: shown only while open,
   * since what they add or open would land out of sight.
   */
  actions?: ReactNode;
  /**
   * Kept open while true, whatever was pressed: a card whose fields have an
   * error to show, so the error is never folded out of sight.
   */
  holdOpen?: boolean;
  /** The space between the title line and the body, and between what the body holds. */
  gap?: string;
  "data-testid"?: string;
  /** The body: what folds away. Mounted while folded, so a form keeps and posts its fields. */
  children: ReactNode;
};

/**
 * The standard card that opens and closes: a title line (a chevron and the
 * heading's words, which are the toggle, anything that sits beside them,
 * then any actions at the far end)
 * over a body that folds away under it. Open to begin with. Chakra's
 * Collapsible underneath: the toggle is a button inside the heading, so the
 * heading still names the card and the button is named by the same words,
 * with aria-expanded; the chevron points right while folded and down while
 * open. Folded, a card is its title line alone.
 *
 * A page's card in a cell of a page of cards (PageCell) also expands to the
 * page's whole width and contracts back to its column, from a button at the
 * far end of its title line, folded or open. It is offered only where the
 * page has more than one column (from xl).
 */
export function CollapsibleCard({
  title,
  variant = "page",
  headingAs = variant === "page" ? "h2" : "h4",
  titleSize = variant === "page" ? "md" : "xs",
  titleColor,
  beside,
  onImage = false,
  actions,
  holdOpen = false,
  gap = "4",
  "data-testid": testId,
  children,
}: Props) {
  const headingId = useId();
  const [open, setOpen] = useState(true);
  const shown = open || holdOpen;
  const cell = usePageCell();
  const widen =
    variant === "page" && cell?.canExpand ? (
      <IconButtonWithTooltip
        label={cell.expanded ? "Contract to a column" : "Expand to the page's width"}
        display={{ base: "none", xl: "inline-flex" }}
        color={onImage ? "whiteAlpha.900" : undefined}
        _hover={onImage ? { bg: "whiteAlpha.200" } : undefined}
        onClick={() => cell.setExpanded(!cell.expanded)}
      >
        {cell.expanded ? <FoldHorizontal /> : <UnfoldHorizontal />}
      </IconButtonWithTooltip>
    ) : null;

  const heading = (
    <Heading as={headingAs} size={titleSize} color={titleColor} id={headingId}>
      <Collapsible.Trigger asChild>
        <chakra.button
          type="button"
          display="inline-flex"
          alignItems="center"
          gap="2"
          cursor="pointer"
          rounded="sm"
          textAlign="start"
          _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
        >
          <chakra.span display="inline-flex" aria-hidden>
            {shown ? (
              <ChevronDown size={CHEVRON_SIZES[titleSize]} />
            ) : (
              <ChevronRight size={CHEVRON_SIZES[titleSize]} />
            )}
          </chakra.span>
          {title}
        </chakra.button>
      </Collapsible.Trigger>
    </Heading>
  );
  // The line wraps when the actions do not fit beside the title, rather
  // than squeezing the words, and the actions keep to the far end.
  const titleLine = (
    <HStack justify="space-between" align="center" gap="3" wrap="wrap">
      {beside ? (
        <HStack gap="2" align="center" wrap="wrap">
          {heading}
          {beside}
        </HStack>
      ) : (
        heading
      )}
      {(shown && actions) || widen ? (
        <HStack gap="1" ms="auto">
          {shown && actions}
          {widen}
        </HStack>
      ) : null}
    </HStack>
  );

  // A collapsible clips what it holds, so the content's box reaches a little
  // past the body and is padded back by as much: a field's focus ring at the
  // body's edge is not cut.
  const body = (
    <Collapsible.Content m="-1" p="1">
      <Stack gap={gap}>{children}</Stack>
    </Collapsible.Content>
  );

  return (
    <Collapsible.Root
      open={shown}
      onOpenChange={(details) => setOpen(details.open)}
      data-testid={testId}
    >
      {variant === "page" && (
        <PageCard onImage={onImage} headingId={headingId} gap={gap}>
          {titleLine}
          {body}
        </PageCard>
      )}
      {variant === "inner" && (
        // The header keeps the space between it and the body, which the
        // body would otherwise have on top, so a folded card keeps it under
        // its title.
        <Card.Root size="sm">
          <Card.Header pb="var(--card-padding)">{titleLine}</Card.Header>
          <Collapsible.Content>
            <Card.Body pt="0">
              <Stack gap={gap}>{children}</Stack>
            </Card.Body>
          </Collapsible.Content>
        </Card.Root>
      )}
      {variant === "plain" && (
        <Stack gap={gap}>
          {titleLine}
          {body}
        </Stack>
      )}
    </Collapsible.Root>
  );
}
