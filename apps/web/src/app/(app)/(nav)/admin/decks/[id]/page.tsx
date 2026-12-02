import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@chakra-ui/react";
import { requireUser } from "@/lib/authorize";
import { parseRouteId } from "@/lib/route-ids";
import { USER_TYPES } from "@/lib/user-types";
import { sa_getDeck, sa_listDesigns } from "@/components/decks/actions";
import { sa_listSystems } from "@/components/stories/actions";
import { DesignEditor } from "../design-editor";
import { setLabels } from "../design-sets";

export const metadata: Metadata = {
  title: "Deck design · Storyteller",
};

// One deck design, behind a row of the Deck designs table or a tile in a
// system's set: its details in a card at the top and its cards under them
// (DesignEditor), with the systems whose sets hold it under its name. The
// gate is the Deck designs page's; a design that is not there lands on the
// not-found page as anyone short of an administrator does.
export default async function DeckDesignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user.isAnonymous || user.idUserType > USER_TYPES.administrator) notFound();

  const { id } = await params;
  const idDeck = parseRouteId(id);
  if (idDeck === null) notFound();

  const [loaded, designs, systems] = await Promise.all([
    sa_getDeck({ design: true }, idDeck),
    sa_listDesigns(),
    sa_listSystems(),
  ]);
  if (!loaded) notFound();

  return (
    <Container maxW="7xl" py="8">
      <DesignEditor deck={loaded.deck} inSets={setLabels(designs, systems)[idDeck] ?? []} />
    </Container>
  );
}
