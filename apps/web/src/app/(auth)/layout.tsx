import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { getSession } from "@/lib/require-session";

// Mirror of (app)/layout.tsx: a verified session here means the visitor has no
// business on /login or /signup, so bounce them into the app. proxy.ts does the
// same check optimistically; this one is authoritative.
//
// A guest's session is the exception. Someone who came in by a join link is
// signed in anonymously, and logging in or signing up from here is how they
// turn that into an account (the anonymous plugin in lib/auth.ts). Bouncing
// them would also loop, since (nav)/layout.tsx sends a guest here.
//
// The look is AuthShell's, which the page a password reset link opens shares
// from outside this group.
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const session = await getSession();

  if (session && !session.user.isAnonymous) {
    redirect("/home");
  }

  return <AuthShell>{children}</AuthShell>;
}
