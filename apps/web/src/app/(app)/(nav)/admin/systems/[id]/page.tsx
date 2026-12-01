import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container, Stack } from "@chakra-ui/react";
import { SystemDecksCard } from "./system-decks-card";
import { SystemDetailsForm } from "./system-details-form";
import { SystemHeading } from "./system-heading";
import { SystemStatBlockEditor } from "./system-stat-block-editor";
import { requireUser } from "@/lib/authorize";
import { parseRouteId } from "@/lib/route-ids";
import { USER_TYPES } from "@/lib/user-types";
import { sa_getAdminSystem } from "@/app/(app)/(nav)/admin/systems/actions";
import { sa_listSystemSet } from "@/components/decks/system-set-actions";

export const metadata: Metadata = {
  title: "System · Storyteller",
};

// One system: its own fields in a card, its set of deck designs in a card of
// their own (SystemDecksCard, where designs are added to the set and taken
// out, each leading to Admin → Decks to be edited), and its stat block
// definition in a third. The gate is the Systems page's; a system that
// is not there lands on the not-found page as anyone short of an
// administrator does.
export default async function SystemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user.isAnonymous || user.idUserType > USER_TYPES.administrator) notFound();

  const { id } = await params;
  const idSystem = parseRouteId(id);
  if (idSystem === null) notFound();
  const system = await sa_getAdminSystem(idSystem);
  if (!system) notFound();
  const decks = await sa_listSystemSet(idSystem);

  return (
    // Wider than the other pages: a stat's row holds up to nine fields, and
    // every one that fits on a line is one less wrap to read across.
    <Container maxW="7xl" py="8">
      <Stack gap="8">
        <SystemHeading label={system.label} />
        <SystemDetailsForm system={system} />
        <SystemDecksCard idSystem={idSystem} decks={decks} />
        <SystemStatBlockEditor system={system} />
      </Stack>
    </Container>
  );
}
