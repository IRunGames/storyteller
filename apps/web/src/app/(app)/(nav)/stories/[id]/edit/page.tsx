import { Container, Stack } from "@chakra-ui/react";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/require-session";
import { parseRouteId } from "@/lib/route-ids";
import { StoryForm } from "@/app/(app)/(nav)/stories/story-form";
import {
  sa_getStoryForEdit,
  sa_getStorySystemDecks,
  sa_listSystems,
} from "@/components/stories/actions";
import { sa_getStoryStatBlockDefinition } from "@/app/(app)/(nav)/stories/[id]/actions";
import { SystemDecksSection } from "@/components/decks/system-decks-section";

// The story page's edit form, behind its pencil button, and under it the
// story's system's decks: each design in the system's set with the story's
// copies of it, to import another copy or update one. requireSession() here
// rather than trusting the group layout; see lib/require-session.ts for why.
// sa_getStoryForEdit answers null for a story the caller did not create as
// well as for one that does not exist, so both land on the not-found page;
// sa_getStorySystemDecks answers null for the same stories.
export default async function EditStoryPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();

  const { id } = await params;
  const idStory = parseRouteId(id);
  if (idStory === null) notFound();

  const [values, systems, statBlock, systemDecks] = await Promise.all([
    sa_getStoryForEdit(idStory),
    sa_listSystems(),
    sa_getStoryStatBlockDefinition(idStory),
    sa_getStorySystemDecks(idStory),
  ]);
  if (!values || !systemDecks) notFound();

  return (
    <Container maxW="lg" py="8">
      <Stack gap="10">
        <StoryForm
          systems={systems}
          story={{ idStory, values, hasOwnStatBlock: !!statBlock?.copy }}
        />
        <SystemDecksSection idStory={idStory} data={systemDecks} />
      </Stack>
    </Container>
  );
}
