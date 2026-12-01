"use client";

import { Card } from "@chakra-ui/react";
import {
  sa_setSystemStatBlockDefinition,
  type AdminSystemDetail,
} from "@/app/(app)/(nav)/admin/systems/actions";
import { StatBlockDefinitionEditor } from "@/components/stat-blocks/stat-block-definition-editor";

/**
 * The system's stat block definition in the shared editor, saved over the
 * system, in a card of its own under the Details card; the editor's own
 * heading names it. Its way back is beside the system's name (SystemHeading),
 * so the editor draws none beside Save.
 */
export function SystemStatBlockEditor({ system }: { system: AdminSystemDetail }) {
  return (
    <Card.Root>
      <Card.Body>
        <StatBlockDefinitionEditor
          definition={system.definition}
          intro="The stat block every element run in this system can carry: its groups, and the stats in each."
          save={(definition) => sa_setSystemStatBlockDefinition(system.idSystem, definition)}
        />
      </Card.Body>
    </Card.Root>
  );
}
