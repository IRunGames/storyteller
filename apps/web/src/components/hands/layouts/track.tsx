"use client";

import { useState } from "react";
import { Badge, HStack, Stack, Text } from "@chakra-ui/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { trackOrder, trackStep } from "@/lib/hands";
import { deckOf, OtherCards, type LayoutProps } from "./layout-props";

/**
 * The hand's selectable cards one at a time, with Previous and Next. Whoever
 * may change the hand steps the active card (onStep saves it); a reader steps
 * their own view, which starts at the active card and is never saved. Neither
 * wraps at the ends.
 */
export function TrackLayout({
  onStep,
  ...layout
}: LayoutProps & { onStep?: (delta: -1 | 1) => Promise<void> }) {
  const order = trackOrder(layout.groups);
  const active = order.find((card) => card.isSelected) ?? null;
  const [local, setLocal] = useState<number | null>(active?.idCard ?? null);
  const [busy, setBusy] = useState(false);

  // The cards as the step is worked out from: the saved ones, or, for a
  // reader, with only the card this reader is looking at marked.
  const steps = onStep
    ? order
    : order.map((card) => ({ ...card, isSelected: card.idCard === local }));
  const shown = onStep
    ? active
    : (order.find((card) => card.idCard === local) ?? null);
  const deck = shown ? deckOf(layout.groups, shown) : undefined;

  async function step(delta: -1 | 1) {
    if (!onStep) return setLocal(trackStep(steps, delta));
    setBusy(true);
    try {
      await onStep(delta);
    } finally {
      setBusy(false);
    }
  }

  const previous = trackStep(steps, -1);
  const next = trackStep(steps, 1);

  return (
    <Stack gap="4">
      {order.length > 0 && (
        <Stack gap="2" align="center" w="fit-content">
          <HStack gap="2">
            <IconButtonWithTooltip
              label="Previous card"
              portalled={false}
              disabled={busy || previous === null}
              onClick={() => void step(-1)}
            >
              <ChevronLeft />
            </IconButtonWithTooltip>
            {shown && deck ? (
              layout.renderCard(
                shown,
                deck,
                shown.isSelected && <Badge colorPalette="green">Active</Badge>,
              )
            ) : (
              <Text color="fg.muted">No active card.</Text>
            )}
            <IconButtonWithTooltip
              label="Next card"
              portalled={false}
              disabled={busy || next === null}
              onClick={() => void step(1)}
            >
              <ChevronRight />
            </IconButtonWithTooltip>
          </HStack>
          {shown && (
            <Text textStyle="sm" color="fg.muted">
              {`${order.indexOf(shown) + 1} of ${order.length}`}
            </Text>
          )}
        </Stack>
      )}
      <OtherCards {...layout} hasSelectable={order.length > 0} />
    </Stack>
  );
}
