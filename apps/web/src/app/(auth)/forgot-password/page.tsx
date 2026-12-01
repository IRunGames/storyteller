import type { Metadata } from "next";
import { safeRedirect } from "@/lib/safe-redirect";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot password · Storyteller",
};

// Reached from the login form's "Forgot password?", which carries redirectTo
// on so the visitor still lands where they were headed once they have a new
// password and have signed in with it.
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string | string[] }>;
}) {
  const { redirectTo } = await searchParams;

  return <ForgotPasswordForm redirectTo={safeRedirect(redirectTo)} />;
}
