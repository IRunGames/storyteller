"use client";

import { useState } from "react";
import {
  Box,
  Button,
  Heading,
  NativeSelect,
  Stack,
  Text,
} from "@chakra-ui/react";
import type { HandCard } from "../actions";
import { deckOf, GroupedCards, type LayoutProps } from "./layout-props";

/**
 * Equipment: one row per slot, in the hand's order, holding its card in full
 * or reading Empty; then the cards in no slot, or in one the hand no longer
 * has, under Not equipped. Whoever may change the hand equips and unequips
 * (onSlot); a reader only looks.
 */
export function CharacterLayout({
  slots,
  onSlot,
  ...layout
}: LayoutProps & {
  slots: string[];
  onSlot?: (idCard: number, slot: string | null) => Promise<void>;
}) {
  const cards = layout.groups.flatMap((group) => group.cards);
  const inSlot = (slot: string) => cards.find((card) => card.slot === slot);
  const loose = layout.groups
    .map((group) => ({
      ...group,
      cards: group.cards.filter(
        (card) => card.slot === null || !slots.includes(card.slot),
      ),
    }))
    .filter((group) => group.cards.length > 0);

  return (
    <Stack gap="4">
      {slots.map((slot) => {
        const card = inSlot(slot);
        const deck = card ? deckOf(layout.groups, card) : undefined;
        return (
          <Stack key={slot} gap="1" role="group" aria-label={slot}>
            <Text fontWeight="semibold">{slot}</Text>
            {card && deck ? (
              layout.renderCard(
                card,
                deck,
                onSlot && <Unequip card={card} onSlot={onSlot} />,
              )
            ) : (
              <Box
                borderWidth="1px"
                borderStyle="dashed"
                rounded="md"
                p="4"
                color="fg.muted"
              >
                Empty
              </Box>
            )}
          </Stack>
        );
      })}
      {loose.length > 0 && (
        <Stack gap="2">
          <Heading as="h4" size="sm">
            Not equipped
          </Heading>
          <GroupedCardsWithEquip
            {...layout}
            groups={loose}
            slots={slots}
            onSlot={onSlot}
          />
        </Stack>
      )}
    </Stack>
  );
}

function Unequip({
  card,
  onSlot,
}: {
  card: HandCard;
  onSlot: (idCard: number, slot: string | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs"
      variant="outline"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onSlot(card.idCard, null);
        } finally {
          setBusy(false);
        }
      }}
    >
      Unequip
    </Button>
  );
}

function GroupedCardsWithEquip({
  slots,
  onSlot,
  ...layout
}: LayoutProps & {
  slots: string[];
  onSlot?: (idCard: number, slot: string | null) => Promise<void>;
}) {
  return (
    <GroupedCards
      {...layout}
      flow="wrap"
      renderCard={(card, deck) =>
        layout.renderCard(
          card,
          deck,
          onSlot && <EquipIn card={card} slots={slots} onSlot={onSlot} />,
        )
      }
    />
  );
}

function EquipIn({
  card,
  slots,
  onSlot,
}: {
  card: HandCard;
  slots: string[];
  onSlot: (idCard: number, slot: string | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <NativeSelect.Root size="sm" disabled={busy}>
      <NativeSelect.Field
        aria-label="Equip in…"
        value=""
        onChange={async (event) => {
          const slot = event.target.value;
          if (slot === "") return;
          setBusy(true);
          try {
            await onSlot(card.idCard, slot);
          } finally {
            setBusy(false);
          }
        }}
      >
        <option value="">Equip in…</option>
        {slots.map((slot) => (
          <option key={slot} value={slot}>
            {slot}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}
