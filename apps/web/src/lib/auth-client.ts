import { createAuthClient } from "better-auth/react";
import { anonymousClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  // Types a guest's session (isAnonymous). A guest is made on the server,
  // by sa_joinAsGuest; the plugin's signIn.anonymous() is closed over HTTP.
  //
  // oauthProviderClient is for the MCP sign-in (docs/mcp.md). When an AI
  // app's request to connect lands on /login or /connect, the address
  // carries that request, signed by Better Auth; the plugin sends it along
  // with whatever this client posts from that page, so signing in carries
  // the request on to consent instead of dropping it. On any other page it
  // does nothing. It also types authClient.oauth2.
  plugins: [anonymousClient(), oauthProviderClient()],
});

export const {
  signIn,
  signUp,
  signOut,
  useSession,
  linkSocial,
  sendVerificationEmail,
  requestPasswordReset,
  resetPassword,
  changePassword,
} = authClient;
