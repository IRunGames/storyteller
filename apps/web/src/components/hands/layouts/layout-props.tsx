import type { ReactNode } from "react";
import { Box, Flex, Heading, Stack, Text } from "@chakra-ui/react";
import type { HandCard } from "../actions";
import { groupCards } from "@/lib/decks";
import { otherGroups, type HandDeck } from "@/lib/hands";

export type LayoutProps = {
  /** The hand's cards by deck, the home deck's group first. */
  groups: { deck: HandDeck; cards: HandCard[] }[];
  /** `extra` is drawn inside the card's group, under its own buttons. */
  renderCard: (card: HandCard, deck: HandDeck, extra?: ReactNode) => ReactNode;
  /** The hand's home deck; a group from any other deck is headed by its name. */
  homeDeck?: number | null;
};

/**
 * Each group's cards in the flow a layout asks for, under the deck's name
 * unless it is the home deck's (whose group needs no heading). A deck with
 * groupings shows its cards under its group headings ("Cleric › Level 1"),
 * in the deck's order, as the deck editor and Pick do; every layout that
 * lists cards draws them through here, so each gets the headings.
 */
export function GroupedCards({
  groups,
  renderCard,
  homeDeck = null,
  flow,
}: LayoutProps & { flow: "wrap" | "row" | "column" }) {
  return (
    <Stack gap="4">
      {groups.map(({ deck, cards }) => (
        <Stack key={deck.idDeck} gap="2">
          {deck.idDeck !== homeDeck && (
            <Heading as="h4" size="sm">
              {deck.name}
            </Heading>
          )}
          {deck.order.groupBy.length > 0 ? (
            groupCards(cards, deck.order).map((group) => (
              <Stack key={group.key} gap="1.5" role="group" aria-label={group.heading}>
                <Heading as="h5" size="xs" color="fg.muted">
                  {group.heading}
                </Heading>
                <CardsFlow cards={group.cards} deck={deck} renderCard={renderCard} flow={flow} />
              </Stack>
            ))
          ) : (
            <CardsFlow cards={cards} deck={deck} renderCard={renderCard} flow={flow} />
          )}
        </Stack>
      ))}
    </Stack>
  );
}

/** Cards in the flow a layout asks for: wrapped, one row that scrolls, or a column. */
function CardsFlow({
  cards,
  deck,
  renderCard,
  flow,
}: {
  cards: HandCard[];
  deck: HandDeck;
  renderCard: LayoutProps["renderCard"];
  flow: "wrap" | "row" | "column";
}) {
  return (
    <Flex
      gap="3"
      align="flex-start"
      direction={flow === "column" ? "column" : "row"}
      wrap={flow === "wrap" ? "wrap" : "nowrap"}
      overflowX={flow === "row" ? "auto" : undefined}
      pb={flow === "row" ? "2" : undefined}
    >
      {cards.map((card) => (
        <Box key={card.idCard} flexShrink={0}>
          {renderCard(card, deck)}
        </Box>
      ))}
    </Flex>
  );
}

/**
 * "No selectable cards in this hand." where nothing can be active, then the
 * hand's cards that cannot be (a Select's and a Track's "Other cards"), which
 * keep their usual buttons.
 */
export function OtherCards({ hasSelectable, ...layout }: LayoutProps & { hasSelectable: boolean }) {
  const others = otherGroups(layout.groups);
  return (
    <>
      {!hasSelectable && <Text color="fg.muted">No selectable cards in this hand.</Text>}
      {others.length > 0 && (
        <Stack gap="2">
          <Heading as="h4" size="sm">
            Other cards
          </Heading>
          <GroupedCards {...layout} groups={others} flow="wrap" />
        </Stack>
      )}
    </>
  );
}

/** The deck of the group a card is in. */
export function deckOf(groups: LayoutProps["groups"], card: HandCard): HandDeck | undefined {
  return groups.find((group) => group.cards.includes(card))?.deck;
}
