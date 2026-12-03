"use client";

import { useState } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { ArrowLeft } from "lucide-react";
import { DeleteButton } from "@/components/confirm/delete-button";
import { sa_deleteDeck, type Deck } from "@/components/decks/actions";
import { DeckCards } from "@/components/decks/deck-cards";
import { DeckForm } from "@/components/decks/deck-form";
import { DeckVersion } from "@/components/decks/deck-version";
import type { DeckOwner } from "@/lib/deck-schemas";
import { propertyKeys } from "@/lib/decks";

const DESIGNS: DeckOwner = { design: true };

type Props = {
  /** The design; null on New deck's page, until its first save. */
  deck: Deck | null;
  /** The labels of the systems whose sets hold it. */
  inSets: string[];
};

/**
 * One deck design's page, for its own page and New deck's: its name with
 * the way back to the table, its version and the sets it is in under the
 * name, and Delete; its details in a card (DeckForm as a card: the settings
 * beside its card types); and its cards in a card under that (DeckCards),
 * read again whenever the details or the card types are saved, which its
 * version, its card order and its cards' type titles follow. Each reading
 * of the cards brings the deck's version and the property keys its
 * groupings and sort field are offered from. A new design has no cards to show until it is saved, and
 * its first save goes to its own page, which has them.
 */
export function DesignEditor({ deck: initial, inSets }: Props) {
  const router = useRouter();
  const [deck, setDeck] = useState(initial);
  const [keys, setKeys] = useState<string[]>([]);
  // Raised to have the cards read again (DeckCards).
  const [refresh, setRefresh] = useState(0);

  function saved(next: Deck) {
    if (!deck) {
      router.replace(`/admin/decks/${next.idDeck}`);
      return;
    }
    setDeck(next);
    setRefresh((n) => n + 1);
  }

  return (
    <Stack gap="6">
      <Stack gap="2">
        <HStack justify="space-between" align="center" wrap="wrap" gap="4">
          <Heading size="2xl">{deck?.name ?? "New deck"}</Heading>
          <HStack gap="2">
            {deck && (
              <DeleteButton
                trigger="button"
                thing={deck.name}
                label="Delete deck"
                onDelete={() => sa_deleteDeck(DESIGNS, deck.idDeck)}
                onDeleted={() => router.push("/admin/decks")}
              >
                {deck.name} and all of its cards will be deleted. Stories that copied it keep their
                copies. This cannot be undone.
              </DeleteButton>
            )}
            <Button asChild variant="ghost" size="sm">
              <NextLink href="/admin/decks">
                <ArrowLeft /> Back to deck designs
              </NextLink>
            </Button>
          </HStack>
        </HStack>
        {deck && (
          <HStack wrap="wrap" gap="3">
            <DeckVersion deck={deck} textStyle="sm" color="fg.muted" />
            {inSets.map((label) => (
              <Text key={label} textStyle="sm" color="fg.muted">
                In {label}&apos;s set
              </Text>
            ))}
          </HStack>
        )}
      </Stack>

      <DeckForm
        variant="card"
        owner={DESIGNS}
        deck={deck ?? undefined}
        propertyKeys={keys}
        onSaved={saved}
        onCardTypesChanged={() => setRefresh((n) => n + 1)}
      />

      <Card.Root>
        <Card.Header>
          <Heading size="md">Cards</Heading>
        </Card.Header>
        <Card.Body>
          {deck ? (
            <DeckCards
              owner={DESIGNS}
              idDeck={deck.idDeck}
              refresh={refresh}
              deckLines={false}
              onLoaded={(loaded) => {
                setDeck(loaded.deck);
                setKeys(propertyKeys(loaded.cards));
              }}
            />
          ) : (
            <Text textStyle="sm" color="fg.muted">
              Save the deck&apos;s details to add cards.
            </Text>
          )}
        </Card.Body>
      </Card.Root>
    </Stack>
  );
}
