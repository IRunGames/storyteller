import { Badge, HStack, Text } from "@chakra-ui/react";
import { Info } from "lucide-react";
import { CardPreviewButton } from "@/components/decks/card-preview-button";
import { GroupedCards, type LayoutProps } from "./layout-props";

/**
 * A hand's cards wrapping, a little closer together than the other layouts
 * draw them, and each untapped card's slot its own width (HandView makes
 * them tight), so more fit to a row. With `titlesOnly`, each card is its
 * title alone, an info button before it that shows the card
 * (CardPreviewButton), a tapped one marked so, under the same deck and
 * group headings, the groups running down a column and on into the next.
 */
export function GridLayout({
  titlesOnly = false,
  ...props
}: LayoutProps & { titlesOnly?: boolean }) {
  if (titlesOnly) {
    return (
      <GroupedCards
        {...props}
        flow="columns"
        gap="0.5"
        renderCard={(card) => (
          <HStack gap="1">
            <CardPreviewButton card={card} icon={<Info />} compact />
            <Text textStyle="sm">{card.title}</Text>
            {card.isTapped && (
              <Badge size="xs" colorPalette="orange">
                Tapped
              </Badge>
            )}
          </HStack>
        )}
      />
    );
  }
  return <GroupedCards {...props} flow="wrap" gap="2" />;
}
