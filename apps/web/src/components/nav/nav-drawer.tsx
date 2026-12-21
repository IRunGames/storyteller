"use client";

import { useState, type ReactNode } from "react";
import {
  Box,
  CloseButton,
  Drawer,
  HStack,
  IconButton,
  Portal,
  Separator,
  Stack,
} from "@chakra-ui/react";
import { ADMIN_ITEMS, NAV_ITEMS, isActive } from "./nav-items";
import { AdminOnly } from "./nav-admin-menu";
import type { NavFold } from "./nav-actions";
import { NavDrawerContext } from "./nav-drawer-context";
import { NavLink } from "./nav-link";
import { NavAccountMenu } from "./nav-account-menu";
import { NavToolButtons } from "./nav-user-buttons";
import { Menu as MenuIcon } from "lucide-react";

type Props = {
  pathname: string;
  /** Where the page's own buttons fold into the drawer (see PlayHeader). */
  foldBelow: NavFold;
  /** The page's own buttons, listed first, with their names (see PlayHeader). */
  menu?: ReactNode;
};

// Below md the inline links are hidden and this hamburger takes their
// place, at the left of its header, before the app's name.
//
// The drawer starts, below foldBelow, with the page's own buttons if it
// has any (the tables' panel toggles), drawn with their names through
// NavDrawerContext, and a separator. Then feedback, theme, the
// administrators' wrench and the account button, which leave the header
// wherever the hamburger shows (NavActions); then another separator before
// the links.
//
// Mounted only while open: the user's buttons are a second copy of the
// header's, each with its own state and requests, which should not run
// behind a closed drawer.
export function NavDrawer({ pathname, foldBelow, menu }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(e) => setOpen(e.open)}
      placement="start"
      lazyMount
      unmountOnExit
    >
      <Drawer.Trigger asChild>
        <IconButton
          aria-label="Open menu"
          variant="ghost"
          boxSize="11"
          rounded="10px"
          color="nav.icon"
          hideFrom="md"
        >
          <MenuIcon />
        </IconButton>
      </Drawer.Trigger>
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content bg="nav.bg" color="nav.fg">
            <Drawer.Header>
              <Drawer.Title>Menu</Drawer.Title>
            </Drawer.Header>
            <Drawer.Body>
              {menu && (
                <Box hideFrom={foldBelow}>
                  <NavDrawerContext.Provider value={{ close: () => setOpen(false) }}>
                    <Stack gap="1">{menu}</Stack>
                  </NavDrawerContext.Provider>
                  <Separator my="3" />
                </Box>
              )}
              <HStack gap="1" wrap="wrap">
                <NavToolButtons />
                <NavAccountMenu />
              </HStack>
              <Separator my="3" />
              <Stack as="nav" aria-label="Primary" gap="2">
                {NAV_ITEMS.map((item) => (
                  <Stack key={item.href} gap="2">
                    <NavLink
                      href={item.href}
                      active={isActive(pathname, item.href)}
                      onNavigate={() => setOpen(false)}
                    >
                      {item.label}
                    </NavLink>
                    {/* The drawer has the room the header lacks, so a
                        section's sub-pages are listed under it, indented,
                        rather than folded into a menu. */}
                    {item.children?.map((child) => (
                      <Box key={child.href} ps="6">
                        <NavLink
                          href={child.href}
                          active={isActive(pathname, child.href)}
                          onNavigate={() => setOpen(false)}
                        >
                          {child.label}
                        </NavLink>
                      </Box>
                    ))}
                  </Stack>
                ))}
                {/* The wrench's tools, for an administrator, listed with
                    the pages they sit beside in the header. */}
                <AdminOnly>
                  {ADMIN_ITEMS.map((item) => (
                    <NavLink
                      key={item.href}
                      href={item.href}
                      active={isActive(pathname, item.href)}
                      onNavigate={() => setOpen(false)}
                    >
                      {item.label}
                    </NavLink>
                  ))}
                </AdminOnly>
              </Stack>
            </Drawer.Body>
            <Drawer.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Drawer.CloseTrigger>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}
