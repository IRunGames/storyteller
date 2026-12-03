"use client";

import { useId, useRef, useState } from "react";
import { Button, chakra, Field, HStack, Input, Popover, Portal, Stack } from "@chakra-ui/react";
import { attachmentFileNameSchema } from "@/lib/attachment-schemas";
import { WithTooltip } from "@/components/buttons/with-tooltip";

// Lucide's Pencil (the app's edit icon) as the pointer over a name that
// renames: drawn white with a dark edge so it shows over the card's dark
// band and the preview's light or dark title alike, its point the hotspot.
const PENCIL_PATHS =
  '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>';
const PENCIL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="white" stroke-linecap="round" stroke-linejoin="round">' +
  `<g stroke="white" stroke-width="4">${PENCIL_PATHS}</g>` +
  `<g stroke="black" stroke-width="1.5">${PENCIL_PATHS}</g>` +
  "</svg>";
const PENCIL_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(PENCIL_SVG)}") 2 22, pointer`;

/**
 * What a place that shows an upload's name is given to rename it: the
 * stored name the input starts from (null for an upload that never had
 * one), and the handler that renames it, resolving false on a refusal.
 */
export type FileNameEdit = {
  fileName: string | null;
  onFileNameChange: (fileName: string) => Promise<boolean>;
};

type Props = {
  /** The name as the card's band shows it, which is what is pressed. */
  shown: string;
  /** The stored name the input starts from; null for an upload that never had one. */
  fileName: string | null;
  /** What the attachment is called on its card, to name the button per row. */
  label: string;
  /**
   * Resolves false when the rename was refused; the field has already put
   * the old name back, and this says so inside the popover, where the user
   * is looking.
   */
  onFileNameChange: (fileName: string) => Promise<boolean>;
  /**
   * False draws the popover and the tooltip where the name is rather than at
   * the end of the page: inside the full-size preview, a modal dialog that
   * makes everything outside itself inert.
   */
  portalled?: boolean;
};

/**
 * An uploaded file's name, on its card's band or across the top of its
 * full-size preview, made a button that opens a popover to rename it, with a
 * pencil for the pointer over it: the name in an input, Cancel at the start and Save
 * at the end, as the app's other asking popovers have them. Enter saves
 * and Escape cancels. The input opens with the name before its extension
 * selected, so typing replaces the name and keeps the ".png".
 *
 * It holds no rows itself; the field does, and onFileNameChange is its own
 * optimistic handler rather than a server action.
 */
export function AttachmentFileNamePopover({
  shown,
  fileName,
  label,
  onFileNameChange,
  portalled = true,
}: Props) {
  const triggerId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);

  function openChange(next: boolean) {
    setOpen(next);
    if (next) setDraft(fileName ?? "");
    setError(null);
  }

  async function save() {
    if (isBusy) return;
    const parsed = attachmentFileNameSchema.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "That name could not be saved.");
      return;
    }
    if (parsed.data === fileName) {
      setOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await onFileNameChange(parsed.data);
    setBusy(false);
    if (saved) setOpen(false);
    else setError("The name could not be saved. Please try again.");
  }

  return (
    // Not lazyMount, as AttachmentTagsPopover says: a lazily mounted popover
    // opens as an unnamed dialog.
    <Popover.Root
      open={open}
      onOpenChange={(details) => openChange(details.open)}
      ids={{ trigger: triggerId }}
      positioning={{ placement: "bottom-start" }}
      initialFocusEl={() => inputRef.current}
    >
      {/* No tooltip while the popover is open: in the preview it has no
          room above the name and would sit over the popover's top. */}
      <WithTooltip
        tooltip="Rename"
        popoverTrigger={triggerId}
        portalled={portalled}
        disabled={open}
      >
        {/* The text it sits in, made a button: the same size, weight, colour
            and truncation, with a dotted underline on hover so it reads as
            something to press, as the run page's session title does. */}
        <chakra.button
          type="button"
          minW="0"
          maxW="full"
          truncate
          textAlign="start"
          color="inherit"
          fontSize="inherit"
          fontWeight="inherit"
          cursor={PENCIL_CURSOR}
          rounded="sm"
          aria-label={`Rename ${label}`}
          _hover={{ textDecoration: "underline", textDecorationStyle: "dotted" }}
          _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
        >
          {shown}
        </chakra.button>
      </WithTooltip>
      <Portal disabled={!portalled}>
        <Popover.Positioner>
          <Popover.Content w="xs">
            <Popover.Arrow />
            <Popover.Header fontWeight="semibold">
              <Popover.Title>Rename file</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Stack gap="3">
                <Field.Root invalid={!!error}>
                  <Field.Label>File name</Field.Label>
                  <Input
                    ref={inputRef}
                    size="sm"
                    autoComplete="off"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onFocus={(event) => {
                      const input = event.currentTarget;
                      const dot = input.value.lastIndexOf(".");
                      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
                    }}
                    onKeyDown={(event) => {
                      // Not a form: the card may sit inside one (an edit
                      // page's), and a submit would bubble to it through the
                      // portal.
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void save();
                      }
                    }}
                  />
                  <Field.ErrorText>{error}</Field.ErrorText>
                </Field.Root>
                <HStack justify="space-between" gap="2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    loading={isBusy}
                    loadingText="Saving"
                    onClick={() => void save()}
                  >
                    Save
                  </Button>
                </HStack>
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
