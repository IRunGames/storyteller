"use client";

import { useState } from "react";
import { Button, HStack, Stack, Tag, Text } from "@chakra-ui/react";
import { X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { trackOrder } from "@/lib/hands";
import { GroupedCards, type LayoutProps } from "./layout-props";

/**
 * The cards that are on, as chips, over every card in the hand behind Show
 * all. Whoever may change the hand turns each card on or off on its own
 * (onSelect); a reader sees the chips and may still open Show all.
 */
export function CurrentLayout({
  onSelect,
  ...layout
}: LayoutProps & {
  onSelect?: (idCard: number, selected: boolean) => Promise<void>;
}) {
  const order = trackOrder(layout.groups);
  const active = order.filter((card) => card.isSelected);
  const [open, setOpen] = useState(active.length === 0);
  const [busy, setBusy] = useState(false);

  async function toggle(idCard: number, selected: boolean) {
    if (!onSelect) return;
    setBusy(true);
    try {
      await onSelect(idCard, selected);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="4">
      {order.length === 0 && (
        <Text color="fg.muted">No selectable cards in this hand.</Text>
      )}
      {active.length > 0 && (
        <HStack gap="2" wrap="wrap">
          {active.map((card) => (
            <Tag.Root key={card.idCard} size="lg">
              <Tag.Label>{card.title}</Tag.Label>
              {onSelect && (
                <IconButtonWithTooltip
                  label={`Turn off ${card.title}`}
                  portalled={false}
                  size="2xs"
                  disabled={busy}
                  onClick={() => void toggle(card.idCard, false)}
                >
                  <X />
                </IconButtonWithTooltip>
              )}
            </Tag.Root>
          ))}
        </HStack>
      )}
      <HStack>
        <Button
          size="xs"
          variant="outline"
          onClick={() => setOpen((now) => !now)}
        >
          {open ? "Hide all" : "Show all"}
        </Button>
      </HStack>
      {open && (
        <GroupedCards
          {...layout}
          flow="wrap"
          renderCard={(card, deck) =>
            layout.renderCard(
              card,
              deck,
              onSelect && card.isSelectable && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void toggle(card.idCard, !card.isSelected)}
                >
                  {card.isSelected ? "Turn off" : "Turn on"}
                </Button>
              ),
            )
          }
        />
      )}
    </Stack>
  );
}
