"use client";

import { useState } from "react";
import NextLink from "next/link";
import { Button, Card, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { CircleMinus, Layers, Plus } from "lucide-react";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import type { Deck } from "@/components/decks/actions";
import { DeckCardGrid } from "@/components/decks/deck-card";
import {
  sa_listSystemSet,
  sa_removeFromSystemSet,
} from "@/components/decks/system-set-actions";
import { AddDesignDialog } from "./add-design-dialog";

/**
 * The system's set of deck designs on its page: a new story of the system
 * gets a copy of each. Each design is a DeckCard (which breaks its cards
 * down by card type) that opens it in Admin → Decks, where designs are
 * edited, with Remove from set in its corner. Add design puts another in.
 * The set is held here, so a design added or taken out shows at once; after
 * an add it is read again, in the set's own order.
 */
export function SystemDecksCard({
  idSystem,
  decks: initial,
}: {
  idSystem: number;
  decks: Deck[];
}) {
  const [decks, setDecks] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function added() {
    setError(null);
    try {
      setDecks(await sa_listSystemSet(idSystem));
    } catch {
      setError("The set could not be read again. Reload the page.");
    }
  }

  return (
    <Card.Root>
      <Card.Header>
        <HStack justify="space-between" gap="4" wrap="wrap">
          <Stack gap="1">
            <Heading size="md">Decks</Heading>
            <Text textStyle="sm" color="fg.muted">
              A new story of this system gets a copy of each design in its set.
            </Text>
          </Stack>
          <HStack gap="2" wrap="wrap">
            <Button asChild variant="outline" size="sm">
              <NextLink href="/admin/decks">
                <Layers /> Deck designs
              </NextLink>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAdding(true)}
            >
              <Plus /> Add design
            </Button>
          </HStack>
        </HStack>
      </Card.Header>
      <Card.Body>
        <Stack gap="3">
          <FormError message={error} size="sm" />
          {decks.length === 0 ? (
            <Text textStyle="sm" color="fg.muted">
              No designs in this system&apos;s set yet.
            </Text>
          ) : (
            <DeckCardGrid
              decks={decks}
              hrefFor={(deck) => `/admin/decks?deck=${deck.idDeck}`}
              actionFor={(deck) => (
                // Silent once done: the card leaving is what shows it.
                <DeleteButton
                  thing={`${deck.name} from the set`}
                  label="Remove from set"
                  icon={<CircleMinus />}
                  verb="Remove"
                  size="2xs"
                  done={null}
                  failed={`${deck.name} could not be taken out of the set. Try again.`}
                  onDelete={() => sa_removeFromSystemSet(idSystem, deck.idDeck)}
                  onDeleted={() =>
                    setDecks((all) =>
                      all.filter((one) => one.idDeck !== deck.idDeck),
                    )
                  }
                >
                  New stories of this system will no longer get a copy. Stories
                  that copied it keep their copies.
                </DeleteButton>
              )}
            />
          )}
        </Stack>
      </Card.Body>
      {adding && (
        <AddDesignDialog
          idSystem={idSystem}
          inSet={decks.map((deck) => deck.idDeck)}
          onAdded={() => void added()}
          onClose={() => setAdding(false)}
        />
      )}
    </Card.Root>
  );
}
