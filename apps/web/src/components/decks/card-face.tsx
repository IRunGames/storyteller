import { Badge, Box, HStack, Stack, Text } from "@chakra-ui/react";
import type { DeckCardData } from "./actions";

const BADGES = { SPENDABLE: "Spendable", TAPPABLE: "Tappable" } as const;

/**
 * A card as it looks to whoever holds it, worked out from what it carries
 * rather than from a mode: its picture (the cover, else the face image
 * address) when it has one, with the title, card type, text and tags that it
 * also has; the text face alone when it has no picture. Spendable and
 * Tappable cards wear a badge since they behave differently in a hand; a
 * Static card has nothing to say there, so gets none. Used by the deck
 * editor's table and by every later list of cards.
 */
export function CardFace({
  card,
  size = "md",
}: {
  card: DeckCardData;
  size?: "sm" | "md";
}) {
  const picture = card.coverUrl ?? card.faceImageUrl;
  const width = size === "sm" ? "28" : "44";
  const badge = card.kind === "STATIC" ? null : BADGES[card.kind];

  return (
    <Stack
      gap="1"
      w={width}
      p="2"
      borderWidth="1px"
      rounded="md"
      bg="bg.subtle"
      fontSize={size === "sm" ? "xs" : "sm"}
      whiteSpace="normal"
      overflowWrap="anywhere"
    >
      {picture && (
        // A plain img: the address is whatever the author gave, not a host
        // next/image has been told about.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={picture}
          alt={card.title}
          style={{
            width: "100%",
            aspectRatio: "5 / 7",
            objectFit: "cover",
            borderRadius: 4,
          }}
        />
      )}
      <HStack gap="1" align="start" justify="space-between" wrap="wrap">
        <Text fontWeight="semibold" minW="0">
          {card.title}
        </Text>
        {badge && (
          <Badge size="xs" flexShrink={0}>
            {badge}
          </Badge>
        )}
      </HStack>
      {card.cardTypeTitle && (
        <Text textStyle="xs" color="fg.muted">
          {card.cardTypeTitle}
        </Text>
      )}
      {card.description && (
        <Text lineClamp={size === "sm" ? 3 : undefined}>
          {card.description}
        </Text>
      )}
      {card.tags.length > 0 && (
        <HStack gap="1" wrap="wrap">
          {card.tags.map((tag) => (
            <Box
              key={tag}
              as="span"
              px="1.5"
              rounded="full"
              bg="bg.muted"
              textStyle="xs"
            >
              {tag}
            </Box>
          ))}
        </HStack>
      )}
    </Stack>
  );
}
