import { redirect } from "next/navigation";
import { Flex } from "@chakra-ui/react";
import { AppHeader } from "@/components/nav/app-header";
import { requireUser } from "@/lib/authorize";

// Every page that carries the menu bar lives in this group, the Play primer
// included. Only the full-screen pages sit outside it, because they draw
// their own chrome: a scene's preview, (app)/preview, and the pages under
// (app)/stories/[id], which are the tables (play, run and table) and the
// scene builder (scenes). They share the /stories/[id]/… addresses with the
// story's pages in here; the folders differ, the URLs do not. A table must
// stay out of this group in any case, since a guest is sent away from it.
//
// (app)/layout.tsx above is the gate and mounts UserProvider, and the header
// reads the user from that. The one thing checked here is a guest: someone
// who came in by a join link holds a session but has no account, so nothing
// behind the menu bar is theirs. Signing up keeps the tables they joined
// (lib/auth.ts). requireUser() is memoised per request, so this costs no
// second lookup.
export default async function NavLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (user.isAnonymous) redirect("/signup");

  return (
    // A page whose content is wider than the window and scrolls the window
    // sideways (data-scrolls-sideways, the library board) widens this box
    // to its content, so the menu bar has room to hold its place at the
    // left (app-header.tsx). Every other page leaves it at the window's width.
    <Flex
      direction="column"
      minH="100vh"
      css={{ "&:has([data-scrolls-sideways])": { minWidth: "min-content" } }}
    >
      <AppHeader />
      {children}
    </Flex>
  );
}
