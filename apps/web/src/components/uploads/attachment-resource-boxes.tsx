"use client";

import { useId, useState } from "react";
import { chakra, Checkbox, Stack, Text, Wrap } from "@chakra-ui/react";

/** Whether a file is one of its story's resources, and whether the players see it. */
export type ResourceState = { storyResource: boolean; sharedWithPlayers: boolean };

type Props = {
  /** What the attachment is called on its card, to name the boxes per row. */
  label: string;
  storyResource: boolean;
  sharedWithPlayers: boolean;
  /**
   * The field's own optimistic handler (sa_setAttachmentResource behind it),
   * resolving false when the change was refused and put back, which this
   * says under the boxes.
   */
  onChange: (resource: ResourceState) => Promise<boolean>;
};

/**
 * A card's two boxes for the story's resources menu: Story resource lists
 * the file there, and Players see it lists it on the players' menus too.
 * Only a resource is shared, so the second box waits on the first, and
 * clearing the first clears both. A PDF arrives with the first ticked and
 * the second not, so nothing reaches the players until the storyteller says.
 * Each box's name carries the file's, as the card's buttons do.
 */
export function AttachmentResourceBoxes({
  label,
  storyResource,
  sharedWithPlayers,
  onChange,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  // Ids of each box's own. The card sits inside the attachments field's
  // Field.Root, and a checkbox in a field takes the field's label and input
  // ids, so without these both boxes would be named by the first one's label.
  const id = useId();
  const idsOf = (box: string) => ({
    root: `${id}${box}`,
    hiddenInput: `${id}${box}-input`,
    control: `${id}${box}-control`,
    label: `${id}${box}-label`,
  });

  async function change(next: ResourceState) {
    setError(null);
    if (!(await onChange(next))) setError("That could not be saved. Please try again.");
  }

  return (
    <Stack gap="1" px="2" pb="2">
      <Wrap gap="3">
        <Checkbox.Root
          ids={idsOf("resource")}
          size="sm"
          checked={storyResource}
          onCheckedChange={(details) =>
            void change({
              storyResource: details.checked === true,
              sharedWithPlayers: details.checked === true && sharedWithPlayers,
            })
          }
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>
            Story resource<chakra.span srOnly>, {label}</chakra.span>
          </Checkbox.Label>
        </Checkbox.Root>
        <Checkbox.Root
          ids={idsOf("shared")}
          size="sm"
          checked={storyResource && sharedWithPlayers}
          disabled={!storyResource}
          onCheckedChange={(details) =>
            void change({ storyResource, sharedWithPlayers: details.checked === true })
          }
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>
            Players see it<chakra.span srOnly>, {label}</chakra.span>
          </Checkbox.Label>
        </Checkbox.Root>
      </Wrap>
      {error && (
        <Text role="alert" fontSize="xs" color="fg.error">
          {error}
        </Text>
      )}
    </Stack>
  );
}
