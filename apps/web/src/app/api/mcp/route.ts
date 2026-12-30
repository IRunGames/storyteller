// The MCP endpoint (docs/mcp.md): where an AI app a storyteller has
// connected sends its calls. It has no session cookie and never reads one;
// its gate is the app's access token, verified here, and the checks in
// ./serve.ts.
import { requireMcpAuth } from "@better-auth/mcp";
import { originValidationResponse } from "@modelcontextprotocol/server";
import { auth } from "@/lib/auth";
import { appOrigin } from "@/lib/email";
import { mcpResource } from "@/lib/mcp-config";
import { serveMcp } from "./serve";

// Verifies the bearer token in-process against the authorization server's
// own keys: its signature, that we issued it, that it was issued for this
// endpoint (the audience) and that it has not run out. Without one, or with
// one that fails, it answers 401 with a WWW-Authenticate header that points
// the app at the protected-resource document, which is how an app finds out
// where to send the person to sign in.
const withToken = requireMcpAuth(auth, serveMcp, { resource: mcpResource() });

/**
 * One MCP request. A browser page on another site must not be able to make
 * one with a token it has come by, so a request that says which site it
 * came from (Origin) is refused unless that site is this one; an AI app's
 * own request carries no Origin and goes on to the token check.
 */
export async function POST(request: Request): Promise<Response> {
  const elsewhere = originValidationResponse(request, [new URL(appOrigin()).hostname]);
  if (elsewhere) return elsewhere;
  return withToken(request);
}
