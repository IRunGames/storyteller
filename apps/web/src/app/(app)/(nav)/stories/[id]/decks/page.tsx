import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container, Heading, Stack } from "@chakra-ui/react";
import { requireSession } from "@/lib/require-session";
import { parseRouteId } from "@/lib/route-ids";
import { systemLabel } from "@/lib/stories";
import { sa_getStory, sa_getStoryForEdit } from "@/components/stories/actions";
import { DeckEditor } from "@/components/decks/deck-editor";
import { sa_listDecks, sa_listDesigns } from "@/components/decks/actions";

export const metadata: Metadata = {
  title: "Decks · Storyteller",
};

// The story's decks: its own, every one of them, copies of designs or made
// from nothing, with their piles. Add a deck offers a blank deck or a copy of
// any design, the story's system's set first, so the page reads the story's
// system as well (sa_getStoryForEdit, the storyteller's own read of the
// story). requireSession() here rather than trusting the group layout; see
// lib/require-session.ts. Only the storyteller sees the page
// (sa_getStoryForEdit answers null for anyone else), so anyone else lands on
// the not-found page. ?deck=<id> opens that deck first.
export default async function StoryDecksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ deck?: string }>;
}) {
  await requireSession();

  const { id } = await params;
  const idStory = parseRouteId(id);
  if (idStory === null) notFound();
  const { deck } = await searchParams;
  const initialDeckId =
    deck === undefined ? undefined : (parseRouteId(deck) ?? undefined);

  const [story, values, decks, designs] = await Promise.all([
    sa_getStory(idStory),
    sa_getStoryForEdit(idStory),
    sa_listDecks({ idStory }),
    sa_listDesigns(),
  ]);
  if (!story || !story.isOwner || !values) notFound();

  return (
    <Container maxW="7xl" py="8">
      <Stack gap="6">
        <Heading size="2xl">{story.title}</Heading>
        <DeckEditor
          owner={{ idStory }}
          decks={decks}
          initialDeckId={initialDeckId}
          addDeck={{
            idSystem: values.idSystem,
            systemLabel: systemLabel(story),
            designs,
          }}
        />
      </Stack>
    </Container>
  );
}
