import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@chakra-ui/react";
import { requireUser } from "@/lib/authorize";
import { USER_TYPES } from "@/lib/user-types";
import { DesignEditor } from "../design-editor";

export const metadata: Metadata = {
  title: "New deck design · Storyteller",
};

// New deck, from the Deck designs table: an empty design's page, its details
// card to fill in. The first save makes the design and goes to its own page,
// where its card types and cards are added. The gate is the Deck designs
// page's; sa_saveDeck checks again.
export default async function NewDeckDesignPage() {
  const user = await requireUser();
  if (user.isAnonymous || user.idUserType > USER_TYPES.administrator) notFound();

  return (
    <Container maxW="7xl" py="8">
      <DesignEditor deck={null} inSets={[]} />
    </Container>
  );
}
