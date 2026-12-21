"use client";

import { HStack } from "@chakra-ui/react";
import { NavAccountMenu } from "./nav-account-menu";
import { NavToolButtons } from "./nav-user-buttons";

/** The width below which a page's own buttons join the drawer; see NavDrawer. */
export type NavFold = "sm" | "md";

// The right-hand side of a header: feedback, theme, the administrators'
// wrench and account. The menu bar and the play screens' header
// (PlayHeader) both render this, so the two stay the same.
//
// All four are in the header only while the hamburger is not: below md,
// where it shows, they are in its drawer (NavDrawer), which each header
// puts at its left, before the app's name.
export function NavActions() {
  return (
    // 4px, not 0: the items are ghost buttons whose hover backgrounds would
    // otherwise touch.
    <HStack gap="1" hideBelow="md">
      <NavToolButtons />
      <NavAccountMenu />
    </HStack>
  );
}
