"use client";

import type { ReactNode } from "react";
import { Button, Popover, Portal, Stack } from "@chakra-ui/react";
import { ChevronDown } from "lucide-react";
import { NavDrawerContext } from "@/components/nav/nav-drawer-context";

type Props = {
  /** The button's word, and the panel's name: "Panels", "Run". */
  label: string;
  /**
   * The children are header buttons that know how to draw as named rows
   * (PlayPanelToggle, through NavDrawerContext), so they are listed that
   * way, one under another. Otherwise they are drawn as they are.
   */
  rows?: boolean;
  children: ReactNode;
};

// A row pressed here leaves the panel open: several panels are often
// switched in one go, and the button closes it.
const STAYS_OPEN = { close: () => {} };

/**
 * A part of a table's header folded behind one button, for a window too
 * narrow to lay it out in the header: the button carries a word and a
 * chevron, and opens a panel holding what was folded away.
 *
 * The panel's content is made the first time it opens and then kept, shut
 * or open, so whatever in it holds state of its own (a title being
 * renamed, a status just changed) is as it was left when it opens again.
 */
export function HeaderFold({ label, rows = false, children }: Props) {
  return (
    <Popover.Root lazyMount positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <Button variant="outline" size="sm" flexShrink="0">
          {label}
          <ChevronDown />
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content aria-label={label} w="auto" minW="3xs" maxW="calc(100vw - 1rem)">
            <Popover.Body p="3">
              {rows ? (
                <NavDrawerContext.Provider value={STAYS_OPEN}>
                  <Stack gap="1">{children}</Stack>
                </NavDrawerContext.Provider>
              ) : (
                children
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
