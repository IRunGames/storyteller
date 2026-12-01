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
  /** Called after a shuffle or reset has gone through. */
  onChanged?: () => void;
};

/**
 * The piles of one deck in one story: what is left in the deck, in hands and
 * in the discard pile, with the two ways to put cards back. Loaded when it
 * mounts, so the caller keys it by deck and version; a shuffle or reset shows the piles the
 * server answers with. Shuffle is a toast; a refusal stays inline.
 */
export function DeckPilesBar({ idStory, idDeck, onChanged }: Props) {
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
  }, [idStory, idDeck]);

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
        <DeleteButton
          trigger="button"
          icon={null}
          thing="this deck"
          label="Reset deck"
          verb="Reset"
          confirmText="Reset"
          done="Deck reset."
          failed="The deck could not be reset. Try again."
          onDelete={async () => {
            const result = await sa_resetDeck(idStory, idDeck);
            if (result.ok) {
              setPiles(result.piles);
              onChanged?.();
              return { ok: true };
            }
            return result;
          }}
        >
          Every card of this deck goes back, from every hand in this story too,
          except hands in completed scenes.
        </DeleteButton>
      </HStack>
      <FormError message={error} size="sm" />
    </>
  );
}
