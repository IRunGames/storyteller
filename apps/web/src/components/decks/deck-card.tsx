import type { ReactNode } from "react";
import NextLink from "next/link";
import {
  Badge,
  Box,
  chakra,
  Grid,
  Heading,
  HStack,
  LinkBox,
  LinkOverlay,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Layers } from "lucide-react";
import type { DeckKind } from "@/lib/deck-schemas";
import { deckOrderSummary } from "@/lib/decks";
import type { Deck } from "./actions";
import { DeckVersion } from "./deck-version";

const KIND_LABELS: Record<DeckKind, string> = {
  STANDARD: "Standard",
  SUPPLY: "Supply",
};

function cardCount(count: number): string {
  if (count === 0) return "No cards";
  return `${count} ${count === 1 ? "card" : "cards"}`;
}

/**
 * One deck at a glance, shaped like a story's card (StoryCard): its name,
 * its kind (and, for a Supply whose spent cards go straight back, that),
 * its description, how many of its cards carry each card type, how its
 * cards are ordered and how many it has, and its version. With
 * `href` the whole card is a link there, and with `onOpen` the whole card is
 * a button that calls it; with neither, it only shows. Decks have no
 * picture, so the card is a plain tile where a story's has its cover.
 * `action` sits in the corner by the name, raised above the link that
 * covers the card so a press on it is its own and not the link's.
 */
export function DeckCard({
  deck,
  href,
  onOpen,
  action,
}: {
  deck: Deck;
  href?: string;
  onOpen?: () => void;
  action?: ReactNode;
}) {
  const opens = href !== undefined || onOpen !== undefined;
  return (
    // The tile's shape is its least size: its overflow left visible and its
    // content at least its height (minH, not h), a deck whose description
    // and card types need more room makes it taller rather than drawing one
    // over the other. Stretched both ways in its grid cell, the column gives
    // its width (not the ratio) and a row's tiles match the tallest.
    <LinkBox
      as="article"
      aria-label={deck.name}
      position="relative"
      alignSelf="stretch"
      justifySelf="stretch"
      rounded="xl"
      aspectRatio={{ base: 5 / 3, md: 4 / 3 }}
      bg="gray.700"
      color="white"
      _hover={opens ? { boxShadow: "lg" } : undefined}
      transition="box-shadow 0.15s"
    >
      <Stack minH="full" p="4" gap="2">
        {href !== undefined ? (
          <LinkOverlay asChild>
            <NextLink href={href} aria-label={`Open ${deck.name}`} />
          </LinkOverlay>
        ) : (
          onOpen && (
            // The link's overlay on a button: it covers the card the same way.
            <LinkOverlay asChild>
              <chakra.button
                type="button"
                aria-label={`Open ${deck.name}`}
                cursor="pointer"
                onClick={onOpen}
              />
            </LinkOverlay>
          )
        )}
        <HStack gap="2" align="start">
          <Box flexShrink={0} pt="1" color="whiteAlpha.800">
            <Layers size={18} aria-hidden />
          </Box>
          <Heading as="h3" size="md" fontWeight="semibold" minW="0" flex="1">
            {deck.name}
          </Heading>
          {action && (
            // The tile is dark in every theme, so the action's button is
            // dressed in white here, as a story card's doors are.
            <Box
              position="relative"
              zIndex="1"
              flexShrink={0}
              mt="-1"
              me="-1"
              css={{
                "& button": { color: "whiteAlpha.900" },
                "& button:hover": { bg: "whiteAlpha.200" },
              }}
            >
              {action}
            </Box>
          )}
        </HStack>
        <HStack gap="1" wrap="wrap">
          <Badge variant="solid" colorPalette="gray">
            {KIND_LABELS[deck.kind]}
          </Badge>
          {deck.kind === "SUPPLY" && deck.spentReturnsDirectly && (
            <Badge variant="solid" colorPalette="gray">
              Spent cards return directly
            </Badge>
          )}
        </HStack>
        <Box flex="1">
          {deck.description && (
            <Text textStyle="sm" lineClamp={3} color="whiteAlpha.900">
              {deck.description}
            </Text>
          )}
        </Box>
        {deck.cardTypeCounts.length > 0 && (
          <HStack as="ul" gap="1" wrap="wrap" aria-label="Cards by type">
            {deck.cardTypeCounts.map((type) => (
              <Box
                as="li"
                key={type.title}
                listStyleType="none"
                px="1.5"
                rounded="full"
                bg="whiteAlpha.200"
                textStyle="xs"
              >
                <Text as="span" fontWeight="bold">
                  {type.count}
                </Text>{" "}
                {type.title}
              </Box>
            ))}
          </HStack>
        )}
        <DeckVersion deck={deck} textStyle="xs" color="whiteAlpha.800" />
        <HStack justify="space-between" gap="2" textStyle="xs">
          <Text color="whiteAlpha.800" minW="0" truncate>
            {deckOrderSummary(deck.order)}
          </Text>
          <Text fontWeight="semibold" flexShrink={0}>
            {cardCount(deck.cardCount)}
          </Text>
        </HStack>
      </Stack>
    </LinkBox>
  );
}

/**
 * Decks as cards, in columns like the Stories page's (StoryCardGrid) so decks
 * and stories read alike wherever they are listed, but at most 18rem wide
 * rather than 20rem: auto-fill counts columns at their widest, and at 20rem
 * a story page's Decks section (about 38rem) holds one column, so its decks
 * stood one under another instead of two by two. `hrefFor` says where each
 * card goes, or `onOpen` what pressing one does; left out, the cards only
 * show. `actionFor` gives a card its corner action (DeckCard).
 */
export function DeckCardGrid({
  decks,
  hrefFor,
  onOpen,
  actionFor,
}: {
  decks: Deck[];
  hrefFor?: (deck: Deck) => string;
  onOpen?: (deck: Deck) => void;
  actionFor?: (deck: Deck) => ReactNode;
}) {
  return (
    <Grid
      templateColumns={{
        base: "1fr",
        md: "repeat(2, minmax(0, 1fr))",
        lg: "repeat(auto-fill, minmax(16rem, 18rem))",
      }}
      gap="4"
    >
      {decks.map((deck) => (
        <DeckCard
          key={deck.idDeck}
          deck={deck}
          href={hrefFor?.(deck)}
          onOpen={onOpen && (() => onOpen(deck))}
          action={actionFor?.(deck)}
        />
      ))}
    </Grid>
  );
}
