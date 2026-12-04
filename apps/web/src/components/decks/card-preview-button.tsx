"use client";

import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { Box, Grid, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { ChartNoAxesColumn, Eye, Link as LinkIcon } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { PROPERTY_PREFIX, type GroupField } from "@/lib/deck-schemas";
import { fieldLabel } from "@/lib/decks";
import type { DeckCardData } from "./actions";
import { CardFace } from "./card-face";

/**
 * A card's Preview button in the deck editor's table, whose Text column has
 * the card's text alone: its face as a hand shows it (CardFace), in a
 * popover beside the button, which the stats button on its corner turns
 * over to its properties (FlipCard). Each opening starts on the face.
 *
 * The card mounts only while the popover is open, so a long deck's rows
 * carry no faces, nor their pictures, until one is asked for. The popover
 * itself stays mounted (no lazyMount): the content is named after its
 * Popover.Title only when the title is there as it opens. Opening focuses
 * the popover itself rather than its first button, which would otherwise
 * open wearing a focus ring and its tooltip; Tab reaches the button. Tooltip
 * and popover share one trigger id (docs/standards.md).
 *
 * `icon` is the button's (the eye unless another is given: Pick's info
 * button). `compact` makes it the height of a line of small text, for a
 * list of titles that should read as tightly with it as without it (a Grid
 * hand's titles). Not `portalled`, the popover and the tooltip are drawn in place,
 * for a dialog that hides everything outside itself, and the popover is
 * placed against the window so the dialog's scrolling body does not cut it.
 */
export function CardPreviewButton({
  card,
  icon = <Eye />,
  portalled = true,
  compact = false,
}: {
  card: DeckCardData;
  icon?: ReactNode;
  portalled?: boolean;
  compact?: boolean;
}) {
  const triggerId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => {
        setOpen(details.open);
        if (!details.open) setFlipped(false);
      }}
      initialFocusEl={() => contentRef.current}
      positioning={{ placement: "left", strategy: portalled ? "absolute" : "fixed" }}
      ids={{ trigger: triggerId }}
    >
      <IconButtonWithTooltip
        label={`Preview ${card.title}`}
        popoverTrigger={triggerId}
        portalled={portalled}
        {...(compact ? { size: "2xs", h: "5", minW: "5" } : {})}
      >
        {icon}
      </IconButtonWithTooltip>
      <Portal disabled={!portalled}>
        <Popover.Positioner>
          <Popover.Content ref={contentRef} w="auto">
            <Popover.Arrow />
            <Popover.Body>
              <Popover.Title srOnly>{card.title}</Popover.Title>
              {open && (
                <FlipCard card={card} flipped={flipped} onFlip={() => setFlipped((was) => !was)} />
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/**
 * The card with two sides: its face, and on the back its properties
 * (PropertyList) under its title, in a box drawn as the face is, as wide as
 * its names and values need between the face's width and 20rem. Each side
 * keeps its own size: the side showing is in the flow and sizes the card, and the side
 * turned away lies over it out of the flow, inert and hidden from assistive
 * technology. The button that turns it sits on the card's top-right corner,
 * outside the turning card, so it stays put; the turn is instant for anyone
 * who asks for reduced motion.
 */
function FlipCard({
  card,
  flipped,
  onFlip,
}: {
  card: DeckCardData;
  flipped: boolean;
  onFlip: () => void;
}) {
  return (
    <Box position="relative" css={{ perspective: "60rem" }}>
      <Box
        position="relative"
        transform={flipped ? "rotateY(180deg)" : "none"}
        transition="transform 0.4s"
        _motionReduce={{ transition: "none" }}
        css={{ transformStyle: "preserve-3d" }}
      >
        <Box
          position={flipped ? "absolute" : "relative"}
          top="0"
          left="0"
          css={{ backfaceVisibility: "hidden" }}
          inert={flipped}
          aria-hidden={flipped || undefined}
        >
          <CardFace card={card} />
        </Box>
        <Box
          as="section"
          aria-label="Properties"
          position={flipped ? "relative" : "absolute"}
          top="0"
          left="0"
          minW="44"
          maxW="80"
          p="2"
          borderWidth="1px"
          rounded="md"
          bg="bg.subtle"
          fontSize="sm"
          transform="rotateY(180deg)"
          css={{ backfaceVisibility: "hidden" }}
          inert={!flipped}
          aria-hidden={!flipped || undefined}
        >
          <Stack gap="2">
            {/* Clear of the button on the corner, as the face's title is. */}
            <Text fontWeight="semibold" pe="5">
              {card.title}
            </Text>
            <PropertyList properties={card.properties} />
          </Stack>
        </Box>
      </Box>
      <IconButtonWithTooltip
        label={flipped ? "Show face" : "Show properties"}
        onClick={onFlip}
        outlined
        bg="bg.panel"
        position="absolute"
        top="-3"
        right="-3"
      >
        <ChartNoAxesColumn />
      </IconButtonWithTooltip>
    </Box>
  );
}

/** A web address, which the back shows as a link icon rather than as text. */
function isLink(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A card's properties as a list of names and values, sorted by name. A name
 * reads as the deck form's fields do ("source_link" is "Source link"); a
 * value as PropertyValue shows it.
 */
function PropertyList({ properties }: { properties: Record<string, unknown> }) {
  const entries = Object.entries(properties)
    .map(([key, value]) => ({
      label: fieldLabel(`${PROPERTY_PREFIX}${key}` as GroupField),
      value,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (entries.length === 0) return <Text color="fg.muted">No properties.</Text>;
  return (
    <Grid
      as="dl"
      templateColumns="auto minmax(0, 1fr)"
      columnGap="2"
      rowGap="1"
      alignItems="center"
      m="0"
    >
      {entries.map(({ label, value }) => (
        <Fragment key={label}>
          <Text as="dt" color="fg.muted">
            {label}
          </Text>
          <Box as="dd" m="0" overflowWrap="break-word">
            <PropertyValue label={label} value={value} />
          </Box>
        </Fragment>
      ))}
    </Grid>
  );
}

/**
 * One property's value: a web address as a link icon that opens it in a new
 * window, its tooltip the address; Yes or No for true or false; None for
 * nothing; a list's items one after another; an object's properties as a
 * list of their own; anything else as its text.
 */
function PropertyValue({ label, value }: { label: string; value: unknown }): ReactNode {
  if (isLink(value)) {
    return (
      <IconButtonWithTooltip label={`Open ${label}`} tooltip={value} asChild>
        <a href={value} target="_blank" rel="noopener noreferrer">
          <LinkIcon />
        </a>
      </IconButtonWithTooltip>
    );
  }
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value.map((item, index) => (
      <Fragment key={index}>
        {index > 0 && ", "}
        <PropertyValue label={label} value={item} />
      </Fragment>
    ));
  }
  if (typeof value === "object") {
    return <PropertyList properties={value as Record<string, unknown>} />;
  }
  return String(value);
}
