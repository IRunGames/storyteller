import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { safeRedirect } from "@/lib/safe-redirect";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = {
  title: "New password · Storyteller",
};

// Where a password reset link lands. The mailed link goes to Better Auth
// first, which checks the token and sends the browser here with `?token=`
// when it is good and `?error=INVALID_TOKEN` when it has been used or has run
// out. Public and outside (auth), whose layout sends anyone signed in to
// /home: someone who has forgotten their password may still be signed in on
// the device they read their mail on, and the link must open there too. See
// AuthShell, which gives it the login page's look.
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{
    token?: string | string[];
    error?: string | string[];
    redirectTo?: string | string[];
  }>;
}) {
  const { token, error, redirectTo } = await searchParams;
  const value = Array.isArray(token) ? token[0] : token;

  return (
    <AuthShell>
      <ResetPasswordForm
        token={error || !value ? null : value}
        redirectTo={safeRedirect(redirectTo)}
      />
    </AuthShell>
  );
}
