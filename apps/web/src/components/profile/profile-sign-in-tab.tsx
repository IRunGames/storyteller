"use client";

import { useId, useState } from "react";
import { usePathname } from "next/navigation";
import { Badge, Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { MailCheck } from "lucide-react";
import { linkSocial, sendVerificationEmail } from "@/lib/auth-client";
import { profileReturnURL } from "@/lib/profile-return";
import { GoogleIcon } from "@/components/auth/google-button";
import { FormError } from "@/components/forms/form-error";
import { ProfilePasswordSection } from "./profile-password-section";

type Props = {
  email: string;
  emailVerified: boolean;
  hasGoogle: boolean;
  hasPassword: boolean;
  /**
   * Why the round trip that opened the tab failed, in words, or null: a
   * Google account that could not be connected, or a verification link that
   * did not work (readProfileReturn, in the account menu).
   */
  notice: string | null;
};

/**
 * The profile's Sign-in tab: whether the account's email is verified, with
 * the button that mails a link to verify it; the password, to change or to
 * reset (ProfilePasswordSection); and whether Google is connected, with the
 * button that connects it. Both go through Better Auth
 * from the browser, as signing in does, and both come back to the page the
 * dialog was opened on, with the dialog open on this tab again
 * (profileReturnURL), since the trip leaves the page.
 *
 * Either one lets Google sign in to an account made with a password. Better
 * Auth will not join a Google sign-in to such an account on its own until the
 * email is verified (docs/auth.md, Email verification); connecting Google
 * here, while signed in, joins it at once.
 */
export function ProfileSignInTab({ email, emailVerified, hasGoogle, hasPassword, notice }: Props) {
  const pathname = usePathname();
  const emailId = useId();
  const googleId = useId();
  const [error, setError] = useState<string | null>(notice);
  const [isSending, setSending] = useState(false);
  const [isSent, setSent] = useState(false);
  const [isConnecting, setConnecting] = useState(false);

  async function sendLink() {
    setSending(true);
    setError(null);
    try {
      const result = await sendVerificationEmail({
        email,
        callbackURL: profileReturnURL(pathname, "verified"),
      });
      if (result.error) {
        setError(result.error.message ?? "The link could not be sent. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("The link could not be sent. Try again.");
    } finally {
      setSending(false);
    }
  }

  async function connectGoogle() {
    setConnecting(true);
    setError(null);
    try {
      // Better Auth's client resolves with { error } rather than rejecting.
      // On success the browser is already on its way to Google, so the
      // button stays loading.
      const result = await linkSocial({
        provider: "google",
        callbackURL: profileReturnURL(pathname, "connected"),
        errorCallbackURL: profileReturnURL(pathname),
      });
      if (result.error) {
        setError(result.error.message ?? "Google could not be reached. Try again.");
        setConnecting(false);
      }
    } catch {
      setError("Google could not be reached. Try again.");
      setConnecting(false);
    }
  }

  return (
    <Stack gap="6" pt="4">
      <FormError message={error} size="sm" />

      <Stack as="section" aria-labelledby={emailId} gap="2">
        <HStack gap="2">
          <Heading id={emailId} size="md">
            Email
          </Heading>
          <Badge colorPalette={emailVerified ? "green" : "orange"} variant="solid">
            {emailVerified ? "Verified" : "Not verified"}
          </Badge>
        </HStack>
        <Text>{email}</Text>
        {!emailVerified &&
          (isSent ? (
            <Text role="status" color="fg.muted">
              A link is on its way to {email}. It works for a day.
            </Text>
          ) : (
            <>
              <Text color="fg.muted">
                Verify your email and Google can sign you in to this account too.
              </Text>
              <HStack>
                <Button variant="outline" size="sm" loading={isSending} onClick={sendLink}>
                  <MailCheck /> Send verification email
                </Button>
              </HStack>
            </>
          ))}
      </Stack>

      <ProfilePasswordSection email={email} hasPassword={hasPassword} />

      <Stack as="section" aria-labelledby={googleId} gap="2">
        <HStack gap="2">
          <Heading id={googleId} size="md">
            Google
          </Heading>
          {hasGoogle && (
            <Badge colorPalette="green" variant="solid">
              Connected
            </Badge>
          )}
        </HStack>
        {hasGoogle ? (
          <Text color="fg.muted">Google signs you in to this account.</Text>
        ) : (
          <>
            <Text color="fg.muted">
              Connect the Google account under {email} to sign in with Google as well.
            </Text>
            <HStack>
              <Button variant="outline" size="sm" loading={isConnecting} onClick={connectGoogle}>
                <GoogleIcon /> Connect Google
              </Button>
            </HStack>
          </>
        )}
      </Stack>
    </Stack>
  );
}
