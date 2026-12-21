"use client";

import { usePathname } from "next/navigation";
import { HStack } from "@chakra-ui/react";
import { BrandMark } from "./brand-mark";
import { NavActions } from "./nav-actions";
import { NavDrawer } from "./nav-drawer";
import { NAV_ITEMS, isActive } from "./nav-items";
import { NavLink } from "./nav-link";
import { NavSubMenu } from "./nav-sub-menu";

// The signed-in app's menu bar. The table at /stories/[id]/play has its own
// header and does not mount this; every page under (app)/(nav)/ does.
export function AppHeader() {
  const pathname = usePathname();

  return (
    // Sticky rather than fixed so it keeps its place in the flow and the page
    // needs no top padding to clear it. zIndex "sticky" (1100) sits above
    // in-page content such as the cards' floating buttons (zIndex 1) and
    // below every portalled layer (popover, tooltip, modal), so a menu opened
    // from the header still draws over it.
    <HStack
      as="header"
      position="sticky"
      top="0"
      // Held at the left, and no wider than the window, on a page that
      // scrolls the window sideways; anywhere else the layout is the
      // window's width and neither changes anything.
      left="0"
      w="100vw"
      maxW="full"
      zIndex="sticky"
      h="16"
      px={{ base: "4", md: "10" }}
      justify="space-between"
      flexShrink="0"
      bg="nav.bg"
      color="nav.fg"
      borderBottomWidth="1px"
      borderColor="nav.border"
    >
      <HStack gap="9">
        {/* The hamburger, below md, outside the app's name; gap 1 so the two
            read as one group. */}
        <HStack gap="1">
          <NavDrawer pathname={pathname} foldBelow="md" />
          <BrandMark active={isActive(pathname, "/home")} />
        </HStack>
        <HStack as="nav" aria-label="Primary" gap="2" hideBelow="md">
          {NAV_ITEMS.map((item) => (
            // A section with sub-pages keeps its pill as the link and grows a
            // chevron that opens them; gap 0 so the two read as one control.
            <HStack key={item.href} gap="0">
              <NavLink href={item.href} active={isActive(pathname, item.href)}>
                {item.label}
              </NavLink>
              {item.children && <NavSubMenu item={item} pathname={pathname} />}
            </HStack>
          ))}
        </HStack>
      </HStack>

      <NavActions />
    </HStack>
  );
}
