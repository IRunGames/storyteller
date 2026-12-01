"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { Avatar, Menu, Portal, Tooltip, chakra } from "@chakra-ui/react";
import { CircleAlert, House, Wrench } from "lucide-react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { useSignOut } from "@/components/auth/sign-out-button";
import { useUser } from "@/components/auth/user-provider";
import { UserTypeVisibility } from "@/components/auth/user-type-visibility";
import { EnvironmentVisibility } from "@/components/environment/environment-visibility";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import { ProfileDialog, type ProfileTab } from "@/components/profile/profile-dialog";
import { toaster } from "@/components/ui/toaster";
import { builtAt, currentEnvironment, isShownIn } from "@/lib/environment";
import { PROFILE_PREFERENCE_KEYS } from "@/lib/preference-keys";
import { readProfileReturn } from "@/lib/profile-return";
import { avatarSrc } from "@/lib/profile";
import { isUserTypeShown, USER_TYPES } from "@/lib/user-types";

// Who sees which of the menu's build items. Cause error is for anywhere but
// production; the environment and version are for storytellers and up, so
// above the paid player.
const CAUSE_ERROR_RULE = { showBelow: "PRODUCTION" } as const;
const BUILD_INFO_RULE = { showAbove: USER_TYPES.paidPlayer } as const;

/**
 * A menu item's tooltip, on a span filling the item rather than on the item
 * itself: Tooltip.Trigger asChild would stamp its own id on the item, and the
 * menu finds its items by their ids to highlight and select them.
 */
function ItemTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
      <Tooltip.Trigger asChild>
        <chakra.span display="inline-flex" alignItems="center" gap="2" flex="1">
          {children}
        </chakra.span>
      </Tooltip.Trigger>
      <Portal>
        <Tooltip.Positioner>
          <Tooltip.Content>{label}</Tooltip.Content>
        </Tooltip.Positioner>
      </Portal>
    </Tooltip.Root>
  );
}

// The avatar is the menu's trigger and carries a tooltip; both roots share
// the trigger id for the reason WithTooltip gives.
export function NavAccountMenu() {
  const user = useUser();
  const { signOut, isSigningOut } = useSignOut();
  const triggerId = useId();
  const [causeError, setCauseError] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<ProfileTab | undefined>();
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const closeProfile = useCallback(() => {
    setProfileOpen(false);
    setProfileTab(undefined);
    setProfileNotice(null);
  }, []);

  // Connecting Google and opening a verification link both leave the app
  // for Better Auth and come back to a page that names the profile's
  // Sign-in tab in its address (profileReturnURL), with what was done or
  // what went wrong. Read once the page is up, since the server's render of
  // this menu has no address to read, and taken off the address so a reload
  // does not open the dialog again. A success is a toast; a failure is said
  // on the tab, where the button to try again is.
  //
  // The dialog opens on the next frame rather than in the effect itself, so
  // the first render is not thrown away for a second one at once. Reading
  // and clearing the address happen in that frame too: in development React
  // runs an effect twice, cancelling the first frame, and an address cleared
  // by the first run would leave the second nothing to read.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const back = readProfileReturn(window.location.search);
      if (!back) return;
      window.history.replaceState(null, "", window.location.pathname);
      setProfileTab("sign-in");
      setProfileNotice(back.error);
      setProfileOpen(true);
      if (back.done === "verified") {
        toaster.create({ title: "Your email is verified.", type: "success" });
      } else if (back.done === "connected") {
        toaster.create({ title: "Google is connected. It signs you in now.", type: "success" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const preferences = useUserPreferences();
  // The picture set on the profile, else the sign-in one, else initials.
  const picture = avatarSrc(preferences.get(PROFILE_PREFERENCE_KEYS.avatarUrl), user.image);

  // The divider above the build items is drawn only when one of them is,
  // so a player in production does not get two dividers with nothing
  // between them. The same rules the items' components apply.
  const showsBuildSection =
    isShownIn(currentEnvironment(), CAUSE_ERROR_RULE) ||
    isUserTypeShown(user.idUserType, BUILD_INFO_RULE);

  // Cause error, outside production only, is how to see (app)/error.tsx without
  // breaking something real. It throws while rendering rather than from the
  // menu's handler because an error boundary only catches errors thrown in
  // render; one thrown from an event handler would never reach the page.
  if (causeError) throw new Error("Cause error, chosen from the account menu.");

  // What the tooltip calls the user: the nickname they chose, else their
  // name, else the email, which is the one thing every account has. `||`
  // rather than `??` because a cleared nickname or name is stored as "".
  const displayName = user.nickName || user.name || user.email;

  return (
    <>
      <Menu.Root
        positioning={{ placement: "bottom-end" }}
        ids={{ trigger: triggerId }}
        onSelect={(details) => {
          if (details.value === "logout") void signOut();
          if (details.value === "cause-error") setCauseError(true);
          if (details.value === "profile") setProfileOpen(true);
        }}
      >
        <WithTooltip tooltip={displayName} menuTrigger={triggerId} portalled={false}>
          <chakra.button
            type="button"
            aria-label="Account menu"
            display="inline-flex"
            rounded="full"
            cursor="pointer"
            _focusVisible={{
              outline: "2px solid",
              outlineColor: "nav.accent",
              outlineOffset: "2px",
            }}
          >
            <Avatar.Root
              boxSize="11"
              bg="nav.avatarBg"
              color="nav.avatarFg"
              fontSize="15px"
              fontWeight="semibold"
              letterSpacing="0.02em"
            >
              <Avatar.Fallback name={user.name} />
              {picture && <Avatar.Image src={picture} />}
            </Avatar.Root>
          </chakra.button>
        </WithTooltip>
        <Portal>
          <Menu.Positioner>
            <Menu.Content>
              <Menu.Item value="profile">Profile</Menu.Item>
              {showsBuildSection && <Menu.Separator />}
              <EnvironmentVisibility {...CAUSE_ERROR_RULE}>
                <Menu.Item value="cause-error" color="fg.error">
                  <CircleAlert />
                  Cause error
                </Menu.Item>
              </EnvironmentVisibility>
              {/* Facts about this deployment, not actions: choosing one leaves
                the menu open. */}
              <UserTypeVisibility {...BUILD_INFO_RULE}>
                <Menu.Item value="environment" closeOnSelect={false}>
                  <ItemTooltip label={currentEnvironment() ?? "Unknown"}>
                    <Wrench />
                    Environment
                  </ItemTooltip>
                </Menu.Item>
                <Menu.Item value="version" closeOnSelect={false}>
                  <ItemTooltip label={builtAt() ?? "Build time unknown"}>
                    <House />
                    Version
                  </ItemTooltip>
                </Menu.Item>
              </UserTypeVisibility>
              <Menu.Separator />
              <Menu.Item value="logout" disabled={isSigningOut}>
                Logout
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      <ProfileDialog
        open={profileOpen}
        onClose={closeProfile}
        initialTab={profileTab}
        notice={profileNotice}
      />
    </>
  );
}
