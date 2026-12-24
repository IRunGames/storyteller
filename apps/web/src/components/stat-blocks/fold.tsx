"use client";

import { Fragment, type ReactNode } from "react";
import { Badge, chakra, Collapsible, HStack, Text } from "@chakra-ui/react";
import { ChevronDown, ChevronRight } from "lucide-react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the fold says of itself on its line: what it holds, and how many (FoldCounts). */
  summary: ReactNode;
  /** What the fold holds, mounted only while open: the blocks load as they mount. */
  children: ReactNode;
};

/**
 * A folded part of the element panel: Chakra's Collapsible, with a line of
 * its own for the trigger (a chevron, right while closed and down while
 * open, and the summary). The element panel folds its stat blocks
 * (ElementStatBlocks, folded) and its hands (ElementHands) behind one
 * each, so the panel opens short and what they hold is drawn when wanted,
 * and its description and private notes behind one each that starts open
 * (TextFold).
 * The content mounts on opening and goes with closing, since each block
 * view and hand loads as it mounts.
 */
export function Fold({ open, onOpenChange, summary, children }: Props) {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      lazyMount
      unmountOnExit
      display="flex"
      flexDirection="column"
      gap="2"
    >
      <Collapsible.Trigger asChild>
        <chakra.button
          type="button"
          display="inline-flex"
          alignItems="center"
          gap="1"
          alignSelf="flex-start"
          cursor="pointer"
          rounded="sm"
          fontSize="xs"
          fontWeight="semibold"
          color="fg.muted"
          _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
        >
          <chakra.span display="inline-flex" aria-hidden>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </chakra.span>
          <Text as="span">{summary}</Text>
        </chakra.button>
      </Collapsible.Trigger>
      <Collapsible.Content>{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * A fold's summary: what it holds, then a badge counting each part of it
 * ("Scene: 1", "Story: 2"), a part with none left out, so the line reads
 * "Stat blocks Scene: 1 Story: 2".
 */
export function FoldCounts({
  title,
  counts,
}: {
  title: string;
  counts: { label: string; count: number }[];
}) {
  return (
    <HStack as="span" gap="1.5" wrap="wrap">
      <Text as="span">{title}</Text>
      {/* A space before each count, which the flex row draws as nothing, so
          the line is read with its words apart and not run together. */}
      {counts
        .filter((part) => part.count > 0)
        .map((part, index) => (
          <Fragment key={index}>
            {" "}
            <Badge size="sm" variant="subtle">{`${part.label}: ${part.count}`}</Badge>
          </Fragment>
        ))}
    </HStack>
  );
}
