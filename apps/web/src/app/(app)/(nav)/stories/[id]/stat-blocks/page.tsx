import { Container, Heading, Stack } from "@chakra-ui/react";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/require-session";
import { parseRouteId } from "@/lib/route-ids";
import { hasStats } from "@/lib/stat-blocks";
import { sa_getStory } from "@/components/stories/actions";
import { sa_getStoryStatBlockDefinition } from "@/app/(app)/(nav)/stories/[id]/actions";
import { StoryStatBlockEditor } from "./story-stat-block-editor";

// The story's own copy of its system's stat block definition, in the
// Systems page's editor, behind Edit stat block on the story's page.
// requireSession() here rather than trusting the group layout; see
// lib/require-session.ts for why. Only the storyteller edits it, so anyone
// else lands on the not-found page. A story with no copy yet starts one here
// from nothing when its system's has no stats (Make New Stat Blocks), the
// copy made when it is saved; otherwise it goes back to its page, where Make
// Local Copy to Edit makes one from what it says it copies.
export default async function StoryStatBlockPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();

  const { id } = await params;
  const idStory = parseRouteId(id);
  if (idStory === null) notFound();

  const [story, statBlock] = await Promise.all([
    sa_getStory(idStory),
    sa_getStoryStatBlockDefinition(idStory),
  ]);
  if (!story || !statBlock?.isStoryteller) notFound();
  if (!statBlock.system) redirect(`/stories/${idStory}`);
  const definition =
    statBlock.copy ?? (hasStats(statBlock.system.definition) ? null : { groups: [] });
  if (!definition) redirect(`/stories/${idStory}`);

  return (
    // As wide as the Systems page's editor, for the same nine fields a row.
    <Container maxW="7xl" py="8">
      <Stack gap="8">
        <Heading size="2xl">{story.title}</Heading>
        <StoryStatBlockEditor
          idStory={idStory}
          systemLabel={statBlock.system.label}
          definition={definition}
        />
      </Stack>
    </Container>
  );
}
