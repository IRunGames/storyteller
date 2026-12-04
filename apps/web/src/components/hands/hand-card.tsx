"use client";

import { useState, type ReactNode } from "react";
import { Badge, Box, Button, HStack, Stack, Text } from "@chakra-ui/react";
import { Minus, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { CardFace } from "@/components/decks/card-face";
import { FormError } from "@/components/forms/form-error";
import type { Hand, HandCard } from "./actions";
import type { HandDeck } from "@/lib/hands";
import type { RollFrom } from "@/lib/card-rolls";
import { CardRollDice } from "./card-roll-dice";
import {
  sa_discardCard,
  sa_returnCard,
  sa_setCardCounter,
  sa_setCardTapped,
  sa_spendCard,
} from "./actions";

type Result = { ok: true; hand: Hand } | { ok: false; error: string };

type Props = {
  card: HandCard;
  deck: HandDeck;
  canEdit: boolean;
  onChanged: (hand: Hand) => void;
  /** A layout's own control or badge, drawn in the group under the buttons. */
  extra?: ReactNode;
  /** Where the table rolls the card's rolls from; without it they are listed as text. */
  rollFrom?: RollFrom;
  /**
   * The card's slot is the card's own width while it is untapped, so more
   * fit to a row: a Grid hand's. A tapped card keeps the wider square.
   */
  tight?: boolean;
};

/**
 * A dealt card with the buttons its kind allows: Tap or Untap (Tappable),
 * Spend (Spendable), Discard, Return to deck, and a counter with − and + when
 * it has a Counter max. A Tapped card is drawn turned a quarter inside a
 * square slot that leaves room for it, with a Tapped badge; in a `tight`
 * hand an untapped card's slot is no wider than the card. A refusal shows
 * under the card; a success redraws from the hand the server sends back.
 */
export function HandCardView({ card, canEdit, onChanged, extra, rollFrom, tight = false }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<Result>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.ok) onChanged(result.hand);
      else setError(result.error);
    } catch {
      setError("That could not be done. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const counter = card.counter ?? 0;
  const max = card.counterMax;
  // Wide and tall enough for the card turned on its side; tight and
  // untapped, the card's own width (CardFace's 11rem) and no taller than it.
  const square = !tight || card.isTapped;

  return (
    <Stack
      gap="2"
      w={square ? "15rem" : "11rem"}
      align="center"
      role="group"
      aria-label={card.title}
    >
      <Box
        w={square ? "15rem" : "11rem"}
        minH={square ? "15rem" : undefined}
        display="flex"
        alignItems="center"
        justifyContent="center"
      >
        <Box
          data-testid={`card-${card.idCard}`}
          style={{ transform: card.isTapped ? "rotate(90deg)" : undefined }}
        >
          <CardFace card={card} />
        </Box>
      </Box>
      <HStack gap="1" wrap="wrap" justify="center">
        {card.isTapped && <Badge colorPalette="orange">Tapped</Badge>}
        {max !== null && (
          <HStack gap="1">
            {canEdit && (
              <IconButtonWithTooltip
                label={`Lower ${card.title}'s counter`}
                portalled={false}
                disabled={busy || counter <= 0}
                onClick={() => run(() => sa_setCardCounter(card.idCard, counter - 1))}
              >
                <Minus />
              </IconButtonWithTooltip>
            )}
            <Text textStyle="sm">{`${counter}/${max}`}</Text>
            {canEdit && (
              <IconButtonWithTooltip
                label={`Raise ${card.title}'s counter`}
                portalled={false}
                disabled={busy || counter >= max}
                onClick={() => run(() => sa_setCardCounter(card.idCard, counter + 1))}
              >
                <Plus />
              </IconButtonWithTooltip>
            )}
          </HStack>
        )}
      </HStack>
      {canEdit && (
        <HStack gap="1" wrap="wrap" justify="center">
          {card.kind === "TAPPABLE" && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => sa_setCardTapped(card.idCard, !card.isTapped))}
            >
              {card.isTapped ? "Untap" : "Tap"}
            </Button>
          )}
          {card.kind === "SPENDABLE" && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => sa_spendCard(card.idCard))}
            >
              Spend
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => run(() => sa_discardCard(card.idCard))}
          >
            Discard
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => run(() => sa_returnCard(card.idCard))}
          >
            Return to deck
          </Button>
        </HStack>
      )}
      <CardRollDice idCard={card.idCard} rolls={card.rolls} rollFrom={rollFrom} />
      {extra}
      <FormError message={error} size="sm" />
    </Stack>
  );
}
