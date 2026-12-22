"use client";

import { Button, Field, HStack, Input, InputGroup, useClipboard } from "@chakra-ui/react";
import { Check, Copy, Recycle } from "lucide-react";
import { useController, type Control } from "react-hook-form";
import type { z } from "zod";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { newJoinCode } from "@/lib/join";
import type { storySchema, StoryValues } from "@/lib/story-schemas";

type Props = {
  control: Control<z.input<typeof storySchema>, unknown, StoryValues>;
  /** The code as saved, "" for none, so the field can say what saving would change. */
  savedCode: string;
};

/**
 * Edit story's join code: the end of the story's /join/<code> link, which
 * seats anyone who follows it (app/(public)/join). The storyteller sees it,
 * copies the whole link, makes a fresh code with the recycle button, or
 * types their own. The link is built on this page's origin, as the run
 * page's JoinLinkButton builds it, so it points at wherever the app is.
 * It is one more field of the form, saved with Save changes, so a fresh
 * code pressed by mistake is undone by Cancel and the link already handed
 * out keeps working until the save. The helper text says when the code in
 * the field is not the one players can use yet, since the copy button
 * copies the link with the code that is shown.
 *
 * Any refusal of the code, the form's own check or the server's
 * JOIN_CODE_TAKEN when another story has it, is shown under the field with
 * a button that puts a fresh code in its place; changing the field clears
 * the refusal, as react-hook-form checks it again on change once the form
 * has been submitted.
 *
 * The copy and recycle buttons sit inside the input's end, so the input
 * makes room for two rather than InputGroup's one.
 */
export function JoinCodeField({ control, savedCode }: Props) {
  const { field, fieldState } = useController({ control, name: "joinCode" });
  const code = field.value ?? "";
  // Only copied, never rendered, so the server's empty origin cannot
  // differ from the browser's in the markup.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const clipboard = useClipboard({ value: `${origin}/join/${code.trim()}` });
  const changed = code.trim() !== savedCode;

  function makeNew() {
    field.onChange(newJoinCode());
  }

  const helper = !changed
    ? savedCode
      ? `Anyone with the link /join/${savedCode} can take a seat at your table.`
      : "None yet: one is made the first time you hand out the join link at the table."
    : code.trim()
      ? "The new code works once you save, and the old link stops working then."
      : "Saved empty, the old link stops working, and a new code is made the next time you hand out the join link at the table.";

  return (
    <Field.Root invalid={!!fieldState.error}>
      <Field.Label>Join code</Field.Label>
      <InputGroup
        endElementProps={{ pe: "1" }}
        endElement={
          <HStack gap="0">
            {code && (
              <IconButtonWithTooltip
                label={clipboard.copied ? "Copied" : "Copy the join link"}
                onClick={clipboard.copy}
              >
                {clipboard.copied ? <Check /> : <Copy />}
              </IconButtonWithTooltip>
            )}
            <IconButtonWithTooltip label="Make a new code" onClick={makeNew}>
              <Recycle />
            </IconButtonWithTooltip>
          </HStack>
        }
      >
        <Input
          {...field}
          value={code}
          autoComplete="off"
          spellCheck={false}
          fontFamily="mono"
          pe="20"
        />
      </InputGroup>
      {fieldState.error ? (
        <HStack wrap="wrap" gap="3">
          <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>
          <Button type="button" variant="outline" size="2xs" mt="1.5" onClick={makeNew}>
            Generate a new code
          </Button>
        </HStack>
      ) : (
        <Field.HelperText>{helper}</Field.HelperText>
      )}
    </Field.Root>
  );
}
