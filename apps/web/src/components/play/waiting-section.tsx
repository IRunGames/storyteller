"use client";

import { useId, useState, type ReactNode } from "react";
import { Box, Heading, HStack, IconButton, Portal, Stack, Tooltip } from "@chakra-ui/react";
import { ChevronDown, ChevronUp } from "lucide-react";

type Props = {
  /** The section's heading, which also names its region: "Sessions so far". */
  title: string;
  /** What the chevron shows and hides, as its name and tooltip say it: "sessions so far". */
  what: string;
  /** Called as the section is unfolded, for one that reads its list again then. */
  onOpen?: () => void;
  children: ReactNode;
};

/**
 * One of the waiting room's sections of things to look through meanwhile
 * (the sessions so far, the story's resources): a heading with a chevron
 * beside it that folds the section away, to leave more of the picture. A
 * section starts open.
 */
export function WaitingSection({ title, what, onOpen, children }: Props) {
  const headingId = useId();
  const contentId = useId();
  const [open, setOpen] = useState(true);

  function toggle() {
    if (!open) onOpen?.();
    setOpen(!open);
  }

  return (
    <Stack as="section" aria-labelledby={headingId} gap="3">
      <HStack gap="2" align="center">
        <Heading id={headingId} as="h2" size="md">
          {title}
        </Heading>
        <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
          <Tooltip.Trigger asChild>
            {/* A disclosure, as the story page's Attachments chevron
                is: aria-expanded and aria-controls, a name that stays
                the same either way, and the chevron pointing the way
                the list will move. */}
            <IconButton
              aria-label={`Show ${what}`}
              aria-expanded={open}
              aria-controls={contentId}
              variant="ghost"
              size="sm"
              rounded="full"
              onClick={toggle}
            >
              {open ? <ChevronUp /> : <ChevronDown />}
            </IconButton>
          </Tooltip.Trigger>
          <Portal>
            <Tooltip.Positioner>
              <Tooltip.Content>{open ? `Hide ${what}` : `Show ${what}`}</Tooltip.Content>
            </Tooltip.Positioner>
          </Portal>
        </Tooltip.Root>
      </HStack>
      {/* Hidden rather than unmounted, so folding a section away and back
          keeps what it holds: the pages of sessions already loaded, a
          resource playing. */}
      <Box id={contentId} hidden={!open}>
        {children}
      </Box>
    </Stack>
  );
}
