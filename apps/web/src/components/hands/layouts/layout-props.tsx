import type { ReactNode } from "react";
import { Box, Flex, Heading, Stack } from "@chakra-ui/react";
import type { HandCard } from "@/db/hands";
import type { HandDeck } from "@/lib/hands";

export type LayoutProps = {
  /** The hand's cards by deck, the home deck's group first. */
  groups: { deck: HandDeck; cards: HandCard[] }[];
  renderCard: (card: HandCard, deck: HandDeck) => ReactNode;
  /** The hand's home deck; a group from any other deck is headed by its name. */
  homeDeck?: number | null;
};

/**
 * Each group's cards in the flow a layout asks for, under the deck's name
 * unless it is the home deck's (whose group needs no heading).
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
        </Stack>
      ))}
    </Stack>
  );
}
