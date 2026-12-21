"use client";

import { usePathname } from "next/navigation";
import { NavFeedbackPopover } from "@/components/feedback/nav-feedback-popover";
import { NavAdminMenu } from "./nav-admin-menu";
// Notifications are not built yet, so the bell is left out for now rather
// than drawn disabled; nav-notifications-bell.tsx stays for when they are.
// import { NavNotificationsBell } from "./nav-notifications-bell";
import { NavThemeMenu } from "./nav-theme-menu";

// The buttons that belong to the user rather than the page: feedback, theme
// and the administrators' wrench. A fragment, so the header's right-hand
// group and the drawer each lay them out in their own row, with the account
// button (NavAccountMenu) after them.
//
// Who sees each is the button's own business (NavAdminMenu is for
// administrators alone), so the header and the drawer show the same ones.
export function NavToolButtons() {
  const pathname = usePathname();

  return (
    <>
      <NavFeedbackPopover pathname={pathname} />
      <NavThemeMenu />
      <NavAdminMenu />
    </>
  );
}
