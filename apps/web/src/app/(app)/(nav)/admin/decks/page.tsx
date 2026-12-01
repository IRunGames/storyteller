import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container, Heading, Stack, Text } from "@chakra-ui/react";
import { requireUser } from "@/lib/authorize";
import { parseRouteId } from "@/lib/route-ids";
import { USER_TYPES } from "@/lib/user-types";
import { DeckEditor } from "@/components/decks/deck-editor";
import { sa_listDecks, sa_listDesigns } from "@/components/decks/actions";
import { sa_listSystems } from "@/components/stories/actions";

export const metadata: Metadata = {
  title: "Deck designs · Storyteller",
};

// The deck designs: the application's decks, which belong to no system and
// no story. A story plays with its own copies of them, made when the story is
// made (its system's set) or from Add a deck, so a change here reaches no
// story. Administrators only, gated as the system pages are. Under each
// design, the systems whose sets hold it. ?deck=<id> (a DeckCard's link on a
// system's page) opens that design first.
export default async function DeckDesignsPage({
  searchParams,
}: {
  searchParams: Promise<{ deck?: string }>;
}) {
  const user = await requireUser();
  if (user.isAnonymous || user.idUserType > USER_TYPES.administrator)
    notFound();

  const { deck } = await searchParams;
  const initialDeckId =
    deck === undefined ? undefined : (parseRouteId(deck) ?? undefined);
  const [decks, designs, systems] = await Promise.all([
    sa_listDecks({ design: true }),
    sa_listDesigns(),
    sa_listSystems(),
  ]);
  const labels = new Map(
    systems.map((system) => [system.idSystem, system.label]),
  );
  // By design, the labels of the systems whose sets hold it, by label.
  const inSets = Object.fromEntries(
    designs
      .filter((design) => design.systemIds.length > 0)
      .map((design) => [
        design.idDeckStock,
        design.systemIds
          .flatMap((idSystem) => labels.get(idSystem) ?? [])
          .sort((a, b) => a.localeCompare(b)),
      ]),
  );

  return (
    <Container maxW="7xl" py="8">
      <Stack gap="6">
        <Stack gap="1">
          <Heading size="2xl">Deck designs</Heading>
          <Text color="fg.muted">
            The decks a story copies to play with. A change here reaches no
            story: each keeps its own copy.
          </Text>
        </Stack>
        <DeckEditor
          owner={{ design: true }}
          decks={decks}
          initialDeckId={initialDeckId}
          inSets={inSets}
        />
      </Stack>
    </Container>
  );
}
