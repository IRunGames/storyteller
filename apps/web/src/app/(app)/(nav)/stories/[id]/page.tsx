import { notFound } from "next/navigation";
import { requireSession } from "@/lib/require-session";
import { parseRouteId } from "@/lib/route-ids";
import { StoryDetails } from "./story-details";
import { sa_listStatusOptions } from "@/components/status/actions";
import {
  sa_getStory,
  sa_getStorySystemDecks,
  sa_listStoryPlayers,
  sa_listStorySessions,
} from "@/components/stories/actions";
import { sa_listDecks, sa_listDesigns } from "@/components/decks/actions";
import { sa_getStoryStatBlockDefinition } from "./actions";

// An annotated picture's players' copy is rendered after the annotator's
// save has answered, in this page's function, for up to the render's claim
// (RENDER_CLAIM_SECONDS in lib/annotations.ts; lib/players-copy-time.test.ts
// holds the two together).
export const maxDuration = 60;

// One story, behind a card's title. requireSession() here rather than
// trusting the group layout; see lib/require-session.ts for why. Every action
// re-checks the user against the database before touching data.
export default async function StoryPage({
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
  // ?deck=<id>: the deck open in its sheet, which the Decks section keeps in the address.
  const { deck } = await searchParams;
  const openDeck = deck === undefined ? null : parseRouteId(deck);

  const [story, players, sessions, sessionStatusOptions, statBlock, decks, deckChoices] =
    await Promise.all([
      sa_getStory(idStory),
      sa_listStoryPlayers(idStory),
      sa_listStorySessions(idStory, 0),
      // The story_sessions workflow, so the rows here read the same as the
      // Prep Work timeline: a status pill rather than a word.
      sa_listStatusOptions("story_sessions"),
      sa_getStoryStatBlockDefinition(idStory),
      // The storyteller's alone: both answer nothing for anyone else, and the
      // Decks section is drawn only for the storyteller. Every design, which
      // its Add deck offers, is read only once the system's set says this is
      // the storyteller.
      sa_listDecks({ idStory }),
      sa_getStorySystemDecks(idStory).then(async (systemDecks) => ({
        systemDecks,
        designs: systemDecks ? await sa_listDesigns() : [],
      })),
    ]);
  if (!story) notFound();

  return (
    <StoryDetails
      story={story}
      players={players}
      sessions={sessions}
      sessionStatusOptions={sessionStatusOptions}
      statBlock={statBlock}
      decks={decks}
      systemDecks={deckChoices.systemDecks}
      designs={deckChoices.designs}
      openDeck={openDeck}
    />
  );
}
