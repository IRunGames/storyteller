import { type Email, sendEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/escape-html";
import { oneLine } from "@/lib/one-line";

/**
 * How long a verification link works: a day, so a link opened the next
 * morning still does. Better Auth's own default is an hour.
 */
export const VERIFY_EMAIL_TTL_SECONDS = 24 * 60 * 60;

/** The fields of the s_users row the mail reads. */
export type VerifyingUser = { name: string; email: string };

/**
 * Mails `user` the link that proves they own their email. Better Auth calls
 * it with the link it made (emailVerification in lib/auth.ts): on sign-up
 * with a password, and when someone presses Send verification email on
 * their profile's Sign-in tab. Like sendEmail, it never throws, so a mail
 * that does not go out never fails the sign-up that has already been saved;
 * the tab can send another.
 */
export async function sendVerificationLink(user: VerifyingUser, url: string): Promise<void> {
  await sendEmail(verificationEmail(user, url));
}

/** The verification mail itself, apart from sending it, so it can be read in a test. */
export function verificationEmail(user: VerifyingUser, url: string): Email {
  // One line of at most 200 characters, as every name in the app's mail is,
  // so a line break typed into a name cannot add a line of its own.
  const name = oneLine(user.name);
  const greeting = name ? `Hello ${name},` : "Hello,";
  const lead = "Open this link to confirm this is your email for Storyteller:";
  const after =
    "The link works for a day. Once your email is confirmed, Google can sign you in to this account too.";
  const html = `<!doctype html>
<html><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #1a1a1a;">
<p>${escapeHtml(greeting)}</p>
<p>${lead}</p>
<p><a href="${escapeHtml(url)}">Confirm my email</a></p>
<p style="color: #666666;">${after}</p>
<p style="color: #666666;">If you did not make a Storyteller account, you can ignore this mail.</p>
</body></html>`;
  const text = [
    greeting,
    "",
    lead,
    url,
    "",
    after,
    "",
    "If you did not make a Storyteller account, you can ignore this mail.",
  ].join("\n");
  return { to: user.email, subject: "Confirm your email for Storyteller", html, text };
}
