"use client";

import { useEffect, useState } from "react";
import { Button, HStack, Text } from "@chakra-ui/react";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import type { DeckPiles } from "./actions";
import { sa_getDeckPiles, sa_resetDeck, sa_shuffleDiscardIn } from "./actions";

type Props = {
  idStory: number;
  idDeck: number;
  /** Whether Reset deck is here: off where the page has it by the deck's name (DeckSheet). */
  reset?: boolean;
  /** Raised to have the piles read again: once the deck was reset from outside (DeckSheet). */
  refresh?: number;
  /** Called after a shuffle or reset has gone through. */
  onChanged?: () => void;
};

/**
 * The piles of one deck in one story: what is left in the deck, in hands and
 * in the discard pile, with the two ways to put cards back. Loaded when it
 * mounts, so the caller keys it by deck and version, and again when `refresh`
 * is raised, showing the last piles until the new ones come; a shuffle or
 * reset shows the piles the server answers with. Shuffle is a toast; a
 * refusal stays inline.
 */
export function DeckPilesBar({ idStory, idDeck, reset = true, refresh = 0, onChanged }: Props) {
  const [piles, setPiles] = useState<DeckPiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    sa_getDeckPiles(idStory, idDeck)
      .then((loaded) => {
        if (current) setPiles(loaded);
      })
      .catch(() => {
        if (current) setError("The piles could not be loaded. Try again.");
      });
    return () => {
      current = false;
    };
    // refresh is not read inside: raising it is what asks for the read.
  }, [idStory, idDeck, refresh]);

  async function shuffle() {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_shuffleDiscardIn(idStory, idDeck);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPiles(result.piles);
      toaster.create({ title: "Discard pile shuffled in.", type: "success" });
      onChanged?.();
    } catch {
      setError("The discard pile could not be shuffled in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!piles) return <FormError message={error} size="sm" />;

  return (
    <>
      <HStack gap="4" wrap="wrap" aria-label="Piles">
        <Text>In deck: {piles.inDeck ?? "unlimited"}</Text>
        <Text>In hands: {piles.inHands}</Text>
        <Text>Discard pile: {piles.discard}</Text>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={piles.discard === 0 || isBusy}
          onClick={() => void shuffle()}
        >
          Shuffle discard in
        </Button>
        {reset && (
          <DeckResetButton
            idStory={idStory}
            idDeck={idDeck}
            onReset={(next) => {
              setPiles(next);
              onChanged?.();
            }}
          />
        )}
      </HStack>
      <FormError message={error} size="sm" />
    </>
  );
}

/**
 * Reset deck: every card of one story's deck back in the deck, asked first
 * in a popover. In the piles' line, or by the deck's name in its sheet
 * (DeckSheet), which reads the piles again once it has gone through.
 */
export function DeckResetButton({
  idStory,
  idDeck,
  portalled,
  onReset,
}: {
  idStory: number;
  idDeck: number;
  /** False inside a modal sheet or dialog (DeleteButton). */
  portalled?: boolean;
  /** Called once the deck is reset, with the piles the server answers with. */
  onReset: (piles: DeckPiles) => void;
}) {
  return (
    <DeleteButton
      trigger="button"
      icon={null}
      thing="this deck"
      label="Reset deck"
      verb="Reset"
      confirmText="Reset"
      done="Deck reset."
      failed="The deck could not be reset. Try again."
      portalled={portalled}
      onDelete={async () => {
        const result = await sa_resetDeck(idStory, idDeck);
        if (result.ok) {
          onReset(result.piles);
          return { ok: true };
        }
        return result;
      }}
    >
      Every card of this deck goes back, from every hand in this story too, except hands in
      completed scenes.
    </DeleteButton>
  );
}
