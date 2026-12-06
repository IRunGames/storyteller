"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  Button,
  Card,
  CloseButton,
  Container,
  Drawer,
  Heading,
  HStack,
  IconButton,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Info, RefreshCw } from "lucide-react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import type { DeckOwner } from "@/lib/deck-schemas";
import { propertyKeys } from "@/lib/decks";
import type { Deck } from "./actions";
import { DeckCards } from "./deck-cards";
import { DeckForm } from "./deck-form";
import { DeckResetButton } from "./deck-piles";
import { DeckSourceLine, DeckVersion, designMoved } from "./deck-version";
import { UpdateDeckDialog } from "./update-deck-dialog";

type Props = {
  /** Whose deck it is: the designs', or one story's. */
  owner: DeckOwner;
  /** The deck as the list behind has it, which names the sheet until it is read; null for a new design. */
  deck: Deck | null;
  /** Whether the Deck Details card starts open: from Admin → Decks it does, from a story page it does not. */
  detailsOpen: boolean;
  /** A design's: the labels of the systems whose sets hold it, in the info icon's tooltip by its name. */
  inSets?: string[];
  /** Drawn at the end of the name's line, given the deck as last read: the deck's Delete. */
  actions?: (deck: Deck) => ReactNode;
  /** Each reading or save of the deck, so the list behind follows its name, cards and version. */
  onChanged: (deck: Deck) => void;
  onClose: () => void;
};

/**
 * One deck, a design or a story's copy, opened from Admin → Decks or a story
 * page: a sheet that slides in over the whole page from the right. Its top
 * line has the deck's name, an info icon whose tooltip says where a story's
 * copy came from or which systems' sets hold a design, and its version; at
 * the line's end, a story's copy's Update (once its design has moved on) and
 * Reset deck, then `actions`. Under that, its details in a card that folds
 * (DeckForm as a card: its settings beside its card types and hand
 * templates), and its cards in a card under that (DeckCards), with a story's
 * deck's piles and description above them. The deck is read again once its
 * details or card types are saved, it is reset or updated, which its
 * version, card order, cards and piles follow, and each reading goes to the
 * list behind (`onChanged`). A new design
 * has no cards until its details are saved, and the sheet stays open on it
 * once they are. A deck that cannot be changed has no details card. Mounted
 * when opened and unmounted when closed, so each opening reads the deck
 * afresh.
 */
export function DeckSheet({
  owner: given,
  deck: initial,
  detailsOpen,
  inSets = [],
  actions,
  onChanged,
  onClose,
}: Props) {
  const idStory = "idStory" in given ? given.idStory : null;
  // The owner as a value that changes only with the story, for the reads
  // under it: a parent may build the owner afresh on every render.
  const owner = useMemo<DeckOwner>(
    () => (idStory === null ? { design: true } : { idStory }),
    [idStory],
  );
  const [deck, setDeck] = useState(initial);
  // The keys the deck's cards' properties have, which its groupings and sort field are offered from.
  const [keys, setKeys] = useState<string[]>([]);
  // Raised to have the cards read again (DeckCards).
  const [refresh, setRefresh] = useState(0);
  const [updating, setUpdating] = useState(false);
  const isDesign = idStory === null;
  const source = deck?.source ?? null;

  function saved(next: Deck) {
    onChanged(next);
    // A new design's cards are read as they are first shown.
    if (deck) setRefresh((n) => n + 1);
    setDeck(next);
  }

  return (
    <Drawer.Root
      open
      onOpenChange={(details) => !details.open && onClose()}
      size="full"
      placement="end"
    >
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content>
            <Drawer.Header>
              <Container maxW="7xl" px="0">
                <HStack justify="space-between" align="center" wrap="wrap" gap="4" pe="10">
                  {/* The info icon and the version on the name's line, after
                      it: the title would otherwise take the line's spare
                      width (its recipe's flex 1) and push them to the end. */}
                  <HStack gap="2" align="center" wrap="wrap">
                    <Drawer.Title textStyle="2xl" flex="initial">
                      {deck?.name ?? "New deck"}
                    </Drawer.Title>
                    {(source || inSets.length > 0) && (
                      <WithTooltip
                        portalled={false}
                        tooltip={
                          <Stack gap="0">
                            {source && <DeckSourceLine source={source} />}
                            {inSets.map((label) => (
                              <Text key={label}>In {label}&apos;s set</Text>
                            ))}
                          </Stack>
                        }
                      >
                        <IconButton
                          type="button"
                          aria-label="About this deck"
                          size="xs"
                          variant="ghost"
                          rounded="full"
                        >
                          <Info />
                        </IconButton>
                      </WithTooltip>
                    )}
                    {deck && <DeckVersion deck={deck} textStyle="sm" color="fg.muted" />}
                  </HStack>
                  {deck && (
                    <HStack gap="2" wrap="wrap">
                      {/* Update once the design has moved past the copy; a
                          deleted design has nothing to offer. */}
                      {source && designMoved(source) && (
                        <Button type="button" variant="outline" onClick={() => setUpdating(true)}>
                          <RefreshCw /> Update
                        </Button>
                      )}
                      {idStory !== null && (
                        <DeckResetButton
                          idStory={idStory}
                          idDeck={deck.idDeck}
                          portalled={false}
                          onReset={() => setRefresh((n) => n + 1)}
                        />
                      )}
                      {actions?.(deck)}
                    </HStack>
                  )}
                </HStack>
              </Container>
            </Drawer.Header>
            <Drawer.Body>
              <Container maxW="7xl" px="0">
                <Stack gap="6" pb="8">
                  {(deck?.canEdit ?? true) && (
                    <DeckForm
                      variant="card"
                      defaultOpen={detailsOpen}
                      owner={owner}
                      deck={deck ?? undefined}
                      propertyKeys={keys}
                      onSaved={saved}
                      onCardTypesChanged={() => setRefresh((n) => n + 1)}
                    />
                  )}
                  <Card.Root>
                    <Card.Header>
                      <Heading size="md">Cards</Heading>
                    </Card.Header>
                    <Card.Body>
                      {deck ? (
                        <DeckCards
                          owner={owner}
                          idDeck={deck.idDeck}
                          refresh={refresh}
                          deckLines={false}
                          description={!isDesign}
                          pilesReset={false}
                          onLoaded={(loaded) => {
                            setDeck(loaded.deck);
                            setKeys(propertyKeys(loaded.cards));
                            onChanged(loaded.deck);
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
              </Container>
            </Drawer.Body>
            {updating && deck && (
              <UpdateDeckDialog
                idDeck={deck.idDeck}
                deckName={deck.name}
                designName={source?.name ?? ""}
                onDone={(updated) => {
                  setUpdating(false);
                  // A deck it changed is read again: its cards, its version
                  // and where it came from.
                  if (updated) setRefresh((n) => n + 1);
                }}
              />
            )}
            <Drawer.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Drawer.CloseTrigger>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}
