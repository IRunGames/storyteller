// What the OAuth side (lib/auth.ts) and the MCP endpoint (app/api/mcp) have
// to agree on: the resource an access token is issued for, and the scopes an
// AI app may ask for. See docs/mcp.md.
import { appOrigin } from "@/lib/email";

/** May read the storyteller's own stories: every list and get tool. */
export const MCP_SCOPE_READ = "stories:read";
/** May change them: every create, update, upload and delete tool. */
export const MCP_SCOPE_WRITE = "stories:write";

/**
 * Every scope the authorization server grants. offline_access is what gets
 * an app a refresh token, so the person is not sent back through consent
 * every fifteen minutes when the access token runs out. No OpenID scopes:
 * an AI app is given the stories, never the account's name or email.
 */
export const MCP_SCOPES = [MCP_SCOPE_READ, MCP_SCOPE_WRITE, "offline_access"];

/** The page that asks the person whether the app may connect. */
export const MCP_CONSENT_PAGE = "/connect";

/**
 * The MCP endpoint's own address, which is also the audience every access
 * token is bound to: a token issued for this deployment's endpoint is
 * refused by any other. Built from BETTER_AUTH_URL like the links in mail,
 * so each deployment names itself.
 */
export function mcpResource(): string {
  return `${appOrigin()}/api/mcp`;
}

/**
 * The AI apps that may connect, by where each publishes the document that
 * describes it (its client id). Asking to connect is open to anyone with no
 * sign-in, and each new address asked with is fetched and kept as a client
 * row, so without a list a stranger could fill the table and use up the
 * fetches a real app's first connection needs. An app not listed is refused
 * before anything is fetched; to let another in, add where it publishes.
 */
export const MCP_CLIENT_ORIGINS = ["https://claude.ai", "https://chatgpt.com"];

/**
 * The client id of the Gemini CLI. Gemini publishes no metadata document:
 * it registers itself with a server that lets anyone, which this one does
 * not, or is given a client id by hand. So it has one client row of its own,
 * made by a migration, and whoever sets the CLI up puts this id in its
 * settings (docs/mcp.md). It is a public client with no secret: what it may
 * do rests on PKCE and on its redirect address being the person's own
 * machine.
 */
export const GEMINI_CLI_CLIENT_ID = "gemini-cli";

/** The apps let in that have a client row of their own, by client id. */
export const MCP_CLIENT_IDS: readonly string[] = [GEMINI_CLI_CLIENT_ID];

/**
 * Whether a client id is one of the apps let in: a document published by a
 * listed origin, or a listed client id of our own making.
 */
export function isAllowedClient(clientId: string): boolean {
  if (MCP_CLIENT_IDS.includes(clientId)) return true;
  try {
    return MCP_CLIENT_ORIGINS.includes(new URL(clientId).origin);
  } catch {
    return false;
  }
}
