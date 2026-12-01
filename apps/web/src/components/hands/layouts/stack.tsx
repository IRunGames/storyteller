"use client";

import { useState } from "react";
import { Button, HStack, Stack, Text } from "@chakra-ui/react";
import { stackTop } from "@/lib/hands";
import { GroupedCards, type LayoutProps } from "./layout-props";

/**
 * A pile: closed, only the newest card and how many there are; open, every
 * card. Whoever may change the hand opens and closes it for everyone
 * (onToggle saves it); a reader without that still opens and closes their
 * own view, kept here and never saved.
 */
export function StackLayout({
  open: savedOpen,
  onToggle,
  ...layout
}: LayoutProps & { open: boolean; onToggle?: () => void }) {
  const [localOpen, setLocalOpen] = useState(savedOpen);
  const open = onToggle ? savedOpen : localOpen;
  const toggle = onToggle ?? (() => setLocalOpen((now) => !now));
  const all = layout.groups.flatMap((group) => group.cards);
  const top = stackTop(all);
  const topDeck = layout.groups.find((group) =>
    group.cards.some((card) => card.idCard === top?.idCard),
  )?.deck;

  return (
    <Stack gap="3">
      <HStack gap="3">
        <Text textStyle="sm" color="fg.muted">
          {all.length === 1 ? "1 card" : `${all.length} cards`}
        </Text>
        {all.length > 0 && (
          <Button size="xs" variant="outline" onClick={toggle}>
            {open ? "Close stack" : "Open stack"}
          </Button>
        )}
      </HStack>
      {open ? (
        <GroupedCards {...layout} flow="wrap" />
      ) : (
        top && topDeck && layout.renderCard(top, topDeck)
      )}
    </Stack>
  );
}
