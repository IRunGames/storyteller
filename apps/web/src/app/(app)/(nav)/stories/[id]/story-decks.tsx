"use client";

import { useId, useState } from "react";
import NextLink from "next/link";
import { Button, Heading, HStack, Text } from "@chakra-ui/react";
import { Layers, Plus } from "lucide-react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { sa_cardsOut, sa_deleteDeck, sa_listDecks, type Deck } from "@/components/decks/actions";
import { AddDeckDialog } from "@/components/decks/add-deck-dialog";
import { DeckCardGrid } from "@/components/decks/deck-card";
import { DeleteWithWarning } from "@/components/decks/delete-with-warning";
import type { StorySystemDecks } from "@/components/stories/actions";
import { StoryPageCard } from "./story-page-card";

type Props = {
  idStory: number;
  /** The story's decks, by name. */
  decks: Deck[];
  /** The story's system's set of designs; null when it could not be read. */
  systemDecks: StorySystemDecks | null;
  /** True when the page has a cover behind it (StoryPageCard). */
  onImage: boolean;
  /** The secondary text's colour, which differs on a cover (StoryPanel). */
  mutedColor: string;
};

/**
 * The story page's Decks section, for its storyteller, drawn as a system's
 * page draws its set (SystemDecksCard): the story's decks as tiles (DeckCard,
 * which breaks a deck's cards down by card type), each opening that deck on
 * the story's Decks page, where its cards and piles are kept, with Delete in
 * its corner. Add deck copies a design of the story's system's set
 * (AddDeckDialog, the system's set alone); it says why it cannot when the
 * story has no system or the system's set is empty. Manage decks is the
 * Decks page itself, which also makes a blank deck or copies any design.
 * The decks are held here, so one added or deleted shows at once; after an
 * add they are read again, in their order by name.
 */
export function StoryDecks({ idStory, decks: initial, systemDecks, onImage, mutedColor }: Props) {
  const headingId = useId();
  const [decks, setDecks] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = { idStory };
  const systemLabel = systemDecks?.systemLabel ?? null;
  const designs = systemDecks?.designs.map((entry) => entry.design) ?? [];
  const canAdd = designs.length > 0;
  const whyNot =
    systemLabel === null ? "This story has no system." : `${systemLabel} comes with no decks.`;

  async function added() {
    setError(null);
    try {
      setDecks(await sa_listDecks(owner));
    } catch {
      setError("The decks could not be read again. Reload the page.");
    }
  }

  return (
    <StoryPageCard onImage={onImage} headingId={headingId}>
      <HStack justify="space-between" gap="4" wrap="wrap">
        <Heading id={headingId} size="xl">
          Decks
        </Heading>
        <HStack gap="2" wrap="wrap">
          <Button asChild variant="outline" size="sm">
            <NextLink href={`/stories/${idStory}/decks`}>
              <Layers /> Manage decks
            </NextLink>
          </Button>
          {/* aria-disabled rather than disabled, so the tooltip saying why
              still opens; the press is refused here, since aria-disabled
              stops nothing by itself. */}
          <WithTooltip tooltip={whyNot} disabled={canAdd}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={!canAdd || undefined}
              onClick={() => {
                if (canAdd) setAdding(true);
              }}
            >
              <Plus /> Add deck
            </Button>
          </WithTooltip>
        </HStack>
      </HStack>
      <FormError message={error} size="sm" />
      {decks.length === 0 ? (
        <Text textStyle="sm" color={mutedColor}>
          No decks yet.
        </Text>
      ) : (
        <DeckCardGrid
          decks={decks}
          hrefFor={(deck) => `/stories/${idStory}/decks?deck=${deck.idDeck}`}
          actionFor={(deck) => (
            <DeleteWithWarning
              noun="deck"
              thing={deck.name}
              label={`Delete ${deck.name}`}
              size="2xs"
              countOut={() => sa_cardsOut(owner, deck.idDeck)}
              onDelete={() => sa_deleteDeck(owner, deck.idDeck)}
              onDeleted={() => setDecks((all) => all.filter((one) => one.idDeck !== deck.idDeck))}
            >
              {deck.name} and all of its cards will be deleted. This cannot be undone.
            </DeleteWithWarning>
          )}
        />
      )}
      {adding && (
        <AddDeckDialog
          idStory={idStory}
          idSystem={null}
          systemLabel={systemLabel}
          designs={designs}
          systemOnly
          onAdded={() => void added()}
          onClose={() => setAdding(false)}
        />
      )}
    </StoryPageCard>
  );
}
