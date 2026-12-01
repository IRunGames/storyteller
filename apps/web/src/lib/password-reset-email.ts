import { type Email, sendEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/escape-html";
import { oneLine } from "@/lib/one-line";

/**
 * How long a password reset link works: an hour, Better Auth's own default.
 * Shorter than a verification link's day, since this one hands over the
 * account to whoever opens it.
 */
export const RESET_PASSWORD_TTL_SECONDS = 60 * 60;

/** The fields of the s_users row the mail reads. */
export type ResettingUser = { name: string; email: string; isAnonymous?: boolean | null };

/**
 * Mails `user` the link that sets a new password on their account. Better
 * Auth calls it with the link it made (sendResetPassword in lib/auth.ts)
 * when someone asks on /forgot-password or on their profile's Sign-in tab.
 * Better Auth answers the asker the same whether or not the address has an
 * account, so nobody learns which ones do.
 *
 * A guest is skipped: their address is a placeholder the anonymous plugin
 * made up, and nobody reads its mail. Like sendEmail, it never throws.
 */
export async function sendPasswordResetLink(user: ResettingUser, url: string): Promise<void> {
  if (user.isAnonymous) return;
  await sendEmail(passwordResetEmail(user, url));
}

/** The reset mail itself, apart from sending it, so it can be read in a test. */
export function passwordResetEmail(user: ResettingUser, url: string): Email {
  // One line of at most 200 characters, as every name in the app's mail is,
  // so a line break typed into a name cannot add a line of its own.
  const name = oneLine(user.name);
  const greeting = name ? `Hello ${name},` : "Hello,";
  const lead =
    "Someone asked to set a new password on your Storyteller account. Open this link to choose one:";
  const after =
    "The link works for an hour, and once. Setting a new password signs your account out everywhere it is signed in.";
  const ignore = "If you did not ask, you can ignore this mail: your password stays as it is.";
  const html = `<!doctype html>
<html><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #1a1a1a;">
<p>${escapeHtml(greeting)}</p>
<p>${lead}</p>
<p><a href="${escapeHtml(url)}">Choose a new password</a></p>
<p style="color: #666666;">${after}</p>
<p style="color: #666666;">${ignore}</p>
</body></html>`;
  const text = [greeting, "", lead, url, "", after, "", ignore].join("\n");
  return { to: user.email, subject: "Set a new password for Storyteller", html, text };
}
