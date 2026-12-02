"use client";

import { useState } from "react";
import { Button, Stack, Text } from "@chakra-ui/react";
import { Dices } from "lucide-react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import { rollFormula, type CardRoll, type RollFrom } from "@/lib/card-rolls";
import { rollText } from "@/lib/roll";
import { sa_rollCard } from "./roll-actions";

type Props = {
  idCard: number;
  rolls: CardRoll[];
  /** Where the table rolls from; without it the rolls are listed as text. */
  rollFrom?: RollFrom;
};

/**
 * A dealt card's rolls: a die per roll where the table can roll them, else a
 * line each. A roll the chat did not get (the copy is invisible, or no
 * session is being played) is toasted, as a stat's die is; a refusal shows
 * under the dice.
 */
export function CardRollDice({ idCard, rolls, rollFrom }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (rolls.length === 0) return null;

  if (!rollFrom) {
    return (
      <Stack gap="0" align="center">
        {rolls.map((roll, index) => (
          <Text key={index} textStyle="xs" color="fg.muted">
            {`${roll.label}: ${rollFormula(roll)}`}
          </Text>
        ))}
      </Stack>
    );
  }

  async function press(index: number, from: RollFrom) {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_rollCard(idCard, index, from);
      if (!result.ok) setError(result.error);
      else if (!result.posted) {
        toaster.create({
          title: rollText(result.roll),
          description: result.roll.detail,
          type: "info",
        });
      }
    } catch {
      setError("The roll could not be made. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="1" align="center">
      {rolls.map((roll, index) => (
        <WithTooltip key={index} tooltip={`Rolls ${rollFormula(roll)}`}>
          <Button
            size="xs"
            variant="ghost"
            aria-label={`Roll ${roll.label}`}
            disabled={busy}
            onClick={() => press(index, rollFrom)}
          >
            <Dices />
            {roll.label}
          </Button>
        </WithTooltip>
      ))}
      <FormError message={error} size="sm" />
    </Stack>
  );
}
