import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { nextCookies } from "better-auth/next-js";
import { anonymous } from "better-auth/plugins";
import { db, schema } from "@/db";
import { moveGuestToUser } from "@/db/guests";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-schemas";
import { serverEnv } from "@/lib/env";
import { RESET_PASSWORD_TTL_SECONDS, sendPasswordResetLink } from "@/lib/password-reset-email";
import { notifySupportOfSignup } from "@/lib/signup-email";
import { sendVerificationLink, VERIFY_EMAIL_TTL_SECONDS } from "@/lib/verification-email";

const env = serverEnv();

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema }),
  advanced: {
    database: {
      // With provider "pg" the adapter reports supportsUUIDs, so Better Auth
      // leaves `id` out of the INSERT and Postgres fills it from
      // DEFAULT uuidv7(). Every auth table needs that default.
      generateId: "uuid",
    },
  },
  emailAndPassword: {
    enabled: true,
    // An unverified email does not hold sign-in back: every account made
    // before verification mail was sent is unverified, and would be locked
    // out. What verifying buys is Google, below.
    requireEmailVerification: false,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    // Forgot password: a link mailed from /forgot-password or the profile's
    // Sign-in tab, which opens /reset-password to choose a new one. For an
    // account made with Google it sets a first password.
    sendResetPassword: ({ user, url }) => sendPasswordResetLink(user, url),
    resetPasswordTokenExpiresIn: RESET_PASSWORD_TTL_SECONDS,
    // Whoever has the old password, or a session made with it, is shut out
    // by the new one: a reset is what someone does when they think another
    // person has their account.
    revokeSessionsOnPasswordReset: true,
    // Opening the link proved the person holds the account's email, as a
    // verification link does, so the email is marked verified too. That is
    // safe for Google joining the account later (emailVerification, below):
    // whatever password someone else might have set is gone with the reset.
    onPasswordReset: async ({ user }) => {
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, user.id));
    },
  },
  // A link that proves the account's owner holds its email: mailed on
  // sign-up with a password, and again from the profile's Sign-in tab.
  // Google will not sign in to an account with a password until its email is
  // verified (Better Auth's requireLocalEmailVerified, left on): otherwise
  // someone could sign up under another person's address, wait for them to
  // arrive with Google, and keep a password to the account they joined.
  // Opening the link signs its owner in, so a link opened on another device,
  // or after the session ended, lands them on the page it names rather than
  // at the login form.
  emailVerification: {
    sendVerificationEmail: ({ user, url }) => sendVerificationLink(user, url),
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: VERIFY_EMAIL_TTL_SECONDS,
  },
  // Where Better Auth sends someone when something fails before it knows the
  // page they came from (an OAuth state it cannot find, say), and where its
  // own /api/auth/error page sends them on to. Without it production lands
  // them on the public landing page with the code in the address and nothing
  // said; the login page says it in words (authErrorMessage).
  onAPIError: { errorURL: "/login" },
  // A guest is made only by sa_joinAsGuest, which checks the story's join
  // link first and calls the plugin's endpoint from the server (auth.api).
  // Left open over HTTP, anyone could make guests without a link. Deleting
  // a guest is ours too (db/guests.ts), so the plugin's delete stays shut.
  // These paths close only the HTTP handler; auth.api still reaches them.
  disabledPaths: ["/sign-in/anonymous", "/delete-anonymous-user"],
  // Optional: with no client id or secret, Better Auth refuses the Google
  // sign-in when it is tried (CLIENT_ID_AND_SECRET_REQUIRED) and email sign-in
  // is unaffected. An unset id is passed as "", not left undefined: Better
  // Auth treats both alike when signing in, but checks an ID token's audience
  // against it, and an undefined audience would mean no check at all.
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  // A hook on the user row rather than on the sign-up endpoint, so an
  // account made through Google is told about as well as one made with a
  // password. Better Auth runs it once the row's transaction has committed.
  // It is awaited, not left running: on Vercel the function can be frozen
  // as soon as the response is sent, taking an unfinished send with it.
  databaseHooks: {
    user: {
      create: {
        after: (user) => notifySupportOfSignup(user),
      },
    },
  },
  plugins: [
    // Guests: someone who follows a story's join link without an account
    // gets an anonymous user row and session (is_anonymous on s_users), and
    // the nickname they pick there names it (sa_joinByLink). Logging in or
    // signing up from that session links it: the plugin hands both users to
    // onLinkAccount and then deletes the anonymous one, so whatever the guest
    // did at the table is moved onto the account first. See docs/auth.md.
    anonymous({
      onLinkAccount: ({ anonymousUser, newUser }) =>
        moveGuestToUser(anonymousUser.user.id, newUser.user.id),
    }),
    // Must stay last so server-action responses can set cookies.
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
