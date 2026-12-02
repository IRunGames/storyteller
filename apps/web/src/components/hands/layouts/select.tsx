"use client";

import { useState } from "react";
import { Badge, NativeSelect, Stack } from "@chakra-ui/react";
import { trackOrder } from "@/lib/hands";
import { deckOf, OtherCards, type LayoutProps } from "./layout-props";

/**
 * One card of the hand's selectable ones at a time, chosen from a dropdown;
 * the chosen card is the active one. Whoever may change the hand saves the
 * choice (onSelect); a reader browses their own view, starting at the active
 * card and never saved.
 */
export function SelectLayout({
  onSelect,
  ...layout
}: LayoutProps & {
  onSelect?: (idCard: number, selected: boolean) => Promise<void>;
}) {
  const order = trackOrder(layout.groups);
  const active = order.find((card) => card.isSelected) ?? null;
  const [local, setLocal] = useState<number | null>(active?.idCard ?? null);
  const [busy, setBusy] = useState(false);
  // The card just chosen, shown while it saves; the saved one once it settles.
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  const shown = onSelect
    ? pending === undefined
      ? active
      : (order.find((card) => card.idCard === pending) ?? null)
    : (order.find((card) => card.idCard === local) ?? null);
  const deck = shown ? deckOf(layout.groups, shown) : undefined;

  async function choose(value: string) {
    if (!onSelect) return setLocal(value === "" ? null : Number(value));
    const target =
      value === "" ? active : order.find((c) => c.idCard === Number(value));
    if (!target) return;
    setBusy(true);
    setPending(value === "" ? null : target.idCard);
    try {
      await onSelect(target.idCard, value !== "");
    } finally {
      setPending(undefined);
      setBusy(false);
    }
  }

  return (
    <Stack gap="4">
      {order.length > 0 && (
        <NativeSelect.Root size="sm" w="auto" maxW="full" disabled={busy}>
          <NativeSelect.Field
            aria-label="Active card"
            value={shown ? String(shown.idCard) : ""}
            onChange={(event) => void choose(event.target.value)}
          >
            <option value="">None</option>
            {order.map((card) => (
              <option key={card.idCard} value={card.idCard}>
                {card.title}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      )}
      {shown &&
        deck &&
        layout.renderCard(
          shown,
          deck,
          shown.isSelected && <Badge colorPalette="green">Active</Badge>,
        )}
      <OtherCards {...layout} hasSelectable={order.length > 0} />
    </Stack>
  );
}
