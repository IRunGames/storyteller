// Where an AI app learns which authorization server guards the MCP endpoint
// (RFC 9728): /.well-known/oauth-protected-resource/api/mcp, the address the
// endpoint's 401 points it to. The mcp() plugin (lib/auth.ts) builds the
// document, but it answers from inside Better Auth's handler, which is
// mounted at /api/auth and never sees a request for the site's root. This
// route hands the request to that handler as it came, and the plugin
// recognises the path. Any other path under here gets the handler's 404.
// See docs/mcp.md.
import { auth } from "@/lib/auth";
import { OAUTH_METADATA_CORS, oauthMetadataPreflight } from "@/lib/oauth-metadata";

export async function GET(request: Request): Promise<Response> {
  const response = await auth.handler(request);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(OAUTH_METADATA_CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

export const OPTIONS = oauthMetadataPreflight;
