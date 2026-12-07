"use client";

import { useEffect, useId, useState } from "react";
import { Button, Heading, HStack, Text } from "@chakra-ui/react";
import { Plus } from "lucide-react";
import { FormError } from "@/components/forms/form-error";
import {
  sa_cardsOut,
  sa_deleteDeck,
  sa_listDecks,
  type Deck,
  type DesignChoice,
} from "@/components/decks/actions";
import { AddDeckDialog } from "@/components/decks/add-deck-dialog";
import { showDeckInAddress } from "@/components/decks/deck-address";
import { DeckCardGrid } from "@/components/decks/deck-card";
import { DeckSheet } from "@/components/decks/deck-sheet";
import { DeleteWithWarning } from "@/components/decks/delete-with-warning";
import type { StorySystemDecks } from "@/components/stories/actions";
import { PageCard } from "@/components/page-cards/page-card";

/** The decks as the tiles show them, by name, as the server reads them. */
const byName = (decks: Deck[]) =>
  [...decks].sort((a, b) => a.name.localeCompare(b.name) || a.idDeck - b.idDeck);

type Props = {
  idStory: number;
  /** The story's decks, by name. */
  decks: Deck[];
  /** The story's system's set of designs, which Add deck lists first; null when it could not be read. */
  systemDecks: StorySystemDecks | null;
  /** Every design, which Add deck offers. */
  designs: DesignChoice[];
  /** The deck an address's ?deck= names, opened as the page opens; null for none. */
  openDeck?: number | null;
  /** True when the page has a cover behind it (PageCard). */
  onImage: boolean;
  /** The secondary text's colour, which differs on a cover (StoryPanel). */
  mutedColor: string;
};

/**
 * The story page's Decks section, for its storyteller, and the one place a
 * story's decks are kept: the decks as tiles, drawn as a system's page draws
 * its set (SystemDecksCard; DeckCard breaks a deck's cards down by card
 * type), each opening the deck in a sheet over the page where its details,
 * cards and piles are kept (DeckSheet), its details folded until they are
 * wanted, with Delete in its corner and on the sheet's top line. Add deck
 * makes a blank deck or copies any design, the story's system's set first
 * (AddDeckDialog), and opens the new deck. The decks are held here, so one
 * added, changed or deleted shows at once; after an add they are read
 * again, in their order by name. The open deck is kept in the address
 * (?deck=<id>, showDeckInAddress), so a reload or a link opens it as the
 * page does; closing it takes the ?deck= off again.
 */
export function StoryDecks({
  idStory,
  decks: initial,
  systemDecks,
  designs,
  openDeck: named = null,
  onImage,
  mutedColor,
}: Props) {
  const headingId = useId();
  const [decks, setDecks] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<number | null>(named);
  const [error, setError] = useState<string | null>(null);
  const owner = { idStory };
  const openDeck = decks.find((deck) => deck.idDeck === openId);
  // The address follows the sheet; one that named no deck of this story loses its ?deck=.
  const shownId = openDeck?.idDeck ?? null;
  useEffect(() => showDeckInAddress(shownId), [shownId]);

  async function added(idDeck: number) {
    setError(null);
    try {
      setDecks(await sa_listDecks(owner));
      setOpenId(idDeck);
    } catch {
      setError("The decks could not be read again. Reload the page.");
    }
  }

  /** Puts a deck's new self in its tile's place, keeping the order by name. */
  function changed(deck: Deck) {
    setDecks((all) => byName([...all.filter((one) => one.idDeck !== deck.idDeck), deck]));
  }

  /** Takes a deleted deck's tile away, from its own Delete or its sheet's. */
  function removed(idDeck: number) {
    setDecks((all) => all.filter((one) => one.idDeck !== idDeck));
  }

  return (
    <PageCard onImage={onImage} headingId={headingId}>
      <HStack justify="space-between" gap="4" wrap="wrap">
        <Heading id={headingId} size="xl">
          Decks
        </Heading>
        <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
          <Plus /> Add deck
        </Button>
      </HStack>
      <FormError message={error} size="sm" />
      {decks.length === 0 ? (
        <Text textStyle="sm" color={mutedColor}>
          No decks yet.
        </Text>
      ) : (
        <DeckCardGrid
          decks={decks}
          onOpen={(deck) => setOpenId(deck.idDeck)}
          actionFor={(deck) => (
            <DeleteWithWarning
              noun="deck"
              thing={deck.name}
              label={`Delete ${deck.name}`}
              size="2xs"
              countOut={() => sa_cardsOut(owner, deck.idDeck)}
              onDelete={() => sa_deleteDeck(owner, deck.idDeck)}
              onDeleted={() => removed(deck.idDeck)}
            >
              {deck.name} and all of its cards will be deleted. This cannot be undone.
            </DeleteWithWarning>
          )}
        />
      )}
      {adding && (
        <AddDeckDialog
          idStory={idStory}
          idSystem={systemDecks?.idSystem ?? null}
          systemLabel={systemDecks?.systemLabel ?? null}
          designs={designs}
          onAdded={(idDeck) => void added(idDeck)}
          onClose={() => setAdding(false)}
        />
      )}
      {openDeck && (
        <DeckSheet
          key={openDeck.idDeck}
          owner={owner}
          deck={openDeck}
          detailsOpen={false}
          actions={(deck) => (
            <DeleteWithWarning
              trigger="button"
              noun="deck"
              thing={deck.name}
              label="Delete deck"
              portalled={false}
              countOut={() => sa_cardsOut(owner, deck.idDeck)}
              onDelete={() => sa_deleteDeck(owner, deck.idDeck)}
              onDeleted={() => {
                removed(deck.idDeck);
                setOpenId(null);
              }}
            >
              {deck.name} and all of its cards will be deleted. This cannot be undone.
            </DeleteWithWarning>
          )}
          onChanged={changed}
          onClose={() => setOpenId(null)}
        />
      )}
    </PageCard>
  );
}
