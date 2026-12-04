import { notFound } from "next/navigation";
import { requireSession } from "@/lib/require-session";
import { parseRouteId } from "@/lib/route-ids";
import { ElementForm } from "@/components/prep/element-form";
import { HandsSection } from "@/components/hands/hands-section";
import { HolderPictures } from "@/components/uploads/holder-pictures";
import { PageCell, PageColumns } from "@/components/page-cards/page-columns";
import {
  sa_getElementForEdit,
  sa_listStatBlockSystems,
  type StatBlockSystems,
} from "@/components/prep/actions";
import type { ElementValues } from "@/lib/element-schemas";

// An annotated picture's players' copy is rendered after the annotator's
// save has answered, in this page's function, for up to the render's claim
// (RENDER_CLAIM_SECONDS in lib/annotations.ts; lib/players-copy-time.test.ts
// holds the two together).
export const maxDuration = 60;

// An element's edit form, behind the pencil on its card. requireSession()
// here rather than trusting the group layout; see lib/require-session.ts for
// why. sa_getElementForEdit answers null for an element the caller does not
// own as for one that does not exist, so both land on the not-found page.
export default async function EditElementPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();

  const { id } = await params;
  const idElement = parseRouteId(id);
  if (idElement === null) notFound();

  const element = await sa_getElementForEdit(idElement);
  if (!element) notFound();
  const statBlockSystems = await sa_listStatBlockSystems(element.idStory);

  return (
    <ElementCards
      idStory={element.idStory}
      idElement={idElement}
      values={element.values}
      statBlockSystems={statBlockSystems}
    />
  );
}

/**
 * The page's cards, floating as the story's page's do (PageColumns), in this
 * order: the element's details and its stat blocks, the form's two cards
 * (ElementForm); its hands (HandsSection), made, drawn into and picked into
 * from here as well as at the table; and its pictures (HolderPictures), its
 * cover set apart, each uploaded one with its annotation controls. The hands
 * and the pictures take effect at once rather than on Save. Each card is a
 * CollapsibleCard, folding to its title. No hooks, so it renders on the
 * server.
 */
function ElementCards({
  idStory,
  idElement,
  values,
  statBlockSystems,
}: {
  idStory: number;
  idElement: number;
  values: ElementValues;
  statBlockSystems: StatBlockSystems;
}) {
  return (
    <PageColumns>
      <ElementForm
        idStory={idStory}
        element={{ idElement, values }}
        statBlockSystems={statBlockSystems}
      />
      <PageCell>
        <HandsSection
          idStory={idStory}
          owner={{ idElement }}
          heading="Hands"
          headingLevel={2}
          card
        />
      </PageCell>
      <PageCell>
        <HolderPictures
          idStory={idStory}
          holder={{ kind: "ELEMENT", idExternal: idElement }}
          card
          canAnnotate
        />
      </PageCell>
    </PageColumns>
  );
}
