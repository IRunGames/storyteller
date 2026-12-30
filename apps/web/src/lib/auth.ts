import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth, createLogger } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { anonymous, jwt } from "better-auth/plugins";
import { db, schema } from "@/db";
import { moveGuestToUser } from "@/db/guests";
import { disconnectAllApps, mcpAccess } from "@/db/mcp-access";
import { ensureGeminiClient } from "@/db/mcp-clients";
import { isSeedWithoutDatabase } from "@/lib/auth-log";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-schemas";
import { serverEnv } from "@/lib/env";
import {
  GEMINI_CLI_CLIENT_ID,
  isAllowedClient,
  MCP_CONSENT_PAGE,
  MCP_SCOPES,
  mcpResource,
} from "@/lib/mcp-config";
import { MCP_APP_NOT_ALLOWED, MCP_BLOCKED, MCP_UNPAID } from "@/lib/messages";
import { RESET_PASSWORD_TTL_SECONDS, sendPasswordResetLink } from "@/lib/password-reset-email";
import { notifySupportOfSignup } from "@/lib/signup-email";
import { sendVerificationLink, VERIFY_EMAIL_TTL_SECONDS } from "@/lib/verification-email";

const env = serverEnv();

// Better Auth's own logger, which `logger.log` below hands every line but one.
const betterAuthLog = createLogger();

export const auth = betterAuth({
  logger: {
    log(level, message, ...args) {
      if (isSeedWithoutDatabase(message, args)) return;
      betterAuthLog[level](message, ...args);
    },
  },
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
    // A reset is also what someone does when another person may have got
    // into the account, so every AI app connected to it is disconnected:
    // an app connected by whoever held the old password would otherwise keep
    // its refresh token for thirty days.
    onPasswordReset: async ({ user }) => {
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, user.id));
      await disconnectAllApps(user.id);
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
  //
  // /token is the jwt plugin's: it hands whoever holds a session cookie a
  // signed JWT of that session. The plugin is here only to sign the MCP
  // access tokens (below), and nothing of ours asks for a session JWT.
  //
  // The OAuth provider's client endpoints are off as well. They let any
  // signed-in account make an OAuth client of its own, under any name and
  // with any redirect address, which would go round the list of apps let in
  // (MCP_CLIENT_ORIGINS): a client called "Claude" that sends the code to a
  // stranger. Nothing of ours calls them; an app's client row is made only
  // from its metadata document (cimd, below).
  disabledPaths: [
    "/sign-in/anonymous",
    "/delete-anonymous-user",
    "/token",
    "/oauth2/register",
    "/oauth2/create-client",
    "/oauth2/update-client",
    "/oauth2/delete-client",
    "/oauth2/client/rotate-secret",
    "/oauth2/client/rotate-keys",
  ],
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
  // Letting an AI app connect is for a paid storyteller or an administrator
  // (mcpAccess). The /connect page offers anyone else only Deny, but that
  // decides what is drawn: the yes itself is this endpoint, which anyone
  // signed in can post to, so it is refused here. A no is always allowed,
  // since it sends the app away. The MCP endpoint asks the same question
  // again on every call, for the account that is downgraded afterwards.
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // The Gemini CLI publishes no document for a client row to be made
      // from, so its row is made here, as its sign-in begins.
      if (ctx.path === "/oauth2/authorize" && ctx.query?.client_id === GEMINI_CLI_CLIENT_ID) {
        await ensureGeminiClient();
        return;
      }
      if (ctx.path !== "/oauth2/consent" || ctx.body?.accept !== true) return;
      // Only an app on the list is said yes to, however its client row came
      // to exist. The query is signed, and the endpoint checks that itself.
      const query = typeof ctx.body.oauth_query === "string" ? ctx.body.oauth_query : "";
      if (!isAllowedClient(new URLSearchParams(query).get("client_id") ?? "")) {
        throw new APIError("FORBIDDEN", { message: MCP_APP_NOT_ALLOWED });
      }
      const session = await getSessionFromCtx(ctx);
      // No session: the endpoint refuses that itself, in its own words.
      if (!session) return;
      const access = await mcpAccess(session.user.id);
      if (!access.ok) {
        throw new APIError("FORBIDDEN", {
          message: access.reason === "unpaid" ? MCP_UNPAID : MCP_BLOCKED,
        });
      }
    }),
    // Changing the password with "sign out my other devices" ticked is the
    // same wish as a reset, so the AI apps are disconnected with them.
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/change-password" || ctx.body?.revokeOtherSessions !== true) return;
      if (ctx.context.returned instanceof APIError) return;
      const idUser = ctx.context.newSession?.user.id ?? (await getSessionFromCtx(ctx))?.user.id;
      if (idUser) await disconnectAllApps(idUser);
    }),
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
    // The MCP server's sign-in (docs/mcp.md): an AI app the person connects
    // gets an OAuth access token for /api/mcp, and that route acts for them.
    // jwt() signs those tokens, so the route can verify one against the
    // keys in s_jwks without a database read of the token itself. Its other
    // job, putting a JWT of the session on every getSession response, is
    // turned off: nothing reads it.
    jwt({ disableSettingJwtHeader: true }),
    // The authorization server. PKCE is required of every client by
    // default. An access token lasts fifteen minutes, so one that leaks is
    // soon useless and a downgraded account is re-checked often; the refresh
    // token that renews it lasts thirty days and is replaced on each use.
    // Dynamic client registration is left off, its default: the AI apps
    // name themselves with a Client ID Metadata Document (cimd, below).
    mcp({
      resource: mcpResource(),
      scopes: MCP_SCOPES,
      loginPage: "/login",
      consentPage: MCP_CONSENT_PAGE,
      accessTokenExpiresIn: 15 * 60,
      refreshTokenExpiresIn: 30 * 24 * 60 * 60,
    }),
    // An app's client id is the https address of a document describing it,
    // which is fetched and checked when the app first asks to connect. The
    // profile pins the rules to the ones the MCP specification of 2026-07-28
    // names, and the fetch refuses any address that is not on the public
    // internet, so the document's address cannot be used to reach into ours.
    // Only the apps listed in mcp-config.ts are fetched at all: asking to
    // connect needs no sign-in, and a document fetched is kept as a client
    // row, so a stranger with addresses of their own could otherwise fill
    // the table and spend the fetches a real app's first connection needs.
    cimd({
      fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
      isMetadataDocumentUrlAllowed: isAllowedClient,
    }),
    // Must stay last so server-action responses can set cookies.
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
