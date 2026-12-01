import type { Metadata } from "next";
import { authErrorMessage } from "@/lib/auth-errors";
import { safeRedirect } from "@/lib/safe-redirect";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Sign in · Storyteller",
};

// A Server Component reads redirectTo so the client form never needs
// useSearchParams (and the Suspense boundary that would come with it).
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string | string[]; error?: string | string[] }>;
}) {
  const { redirectTo, error } = await searchParams;

  // `error` is what Better Auth adds when it sends someone back: a Google
  // sign-in that did not finish, or any auth failure (onAPIError in
  // lib/auth.ts). Only looked up, never shown as it came.
  return <LoginForm redirectTo={safeRedirect(redirectTo)} authError={authErrorMessage(error)} />;
}
