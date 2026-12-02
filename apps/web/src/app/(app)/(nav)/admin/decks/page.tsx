import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Container } from "@chakra-ui/react";
import { requireUser } from "@/lib/authorize";
import { parseRouteId } from "@/lib/route-ids";
import { USER_TYPES } from "@/lib/user-types";
import { sa_listDecks, sa_listDesigns } from "@/components/decks/actions";
import { sa_listSystems } from "@/components/stories/actions";
import { DeckDesignsAdmin } from "./deck-designs-admin";
import { setLabels } from "./design-sets";

export const metadata: Metadata = {
  title: "Deck designs · Storyteller",
};

// The deck designs: the application's decks, which belong to no system and
// no story. A story plays with its own copies of them, made when the story is
// made (its system's set) or from Add a deck, so a change here reaches no
// story. Administrators only, gated as the system pages are. The page is the
// table of every design, each with the systems whose sets hold it; a design
// is made and edited on its own page (new/, [id]/). ?deck=<id>, the address
// a design had before it had a page of its own, goes to that page.
export default async function DeckDesignsPage({
  searchParams,
}: {
  searchParams: Promise<{ deck?: string }>;
}) {
  const user = await requireUser();
  if (user.isAnonymous || user.idUserType > USER_TYPES.administrator) notFound();

  const { deck } = await searchParams;
  const named = deck === undefined ? null : parseRouteId(deck);
  if (named !== null) redirect(`/admin/decks/${named}`);

  const [decks, designs, systems] = await Promise.all([
    sa_listDecks({ design: true }),
    sa_listDesigns(),
    sa_listSystems(),
  ]);
  const sets = setLabels(designs, systems);

  return (
    <Container maxW="7xl" py="8">
      <DeckDesignsAdmin initial={decks.map((one) => ({ ...one, sets: sets[one.idDeck] ?? [] }))} />
    </Container>
  );
}
