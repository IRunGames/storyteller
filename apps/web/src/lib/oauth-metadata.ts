/**
 * Headers for the two OAuth discovery documents under /.well-known. They are
 * public and hold no secret, and an AI app that runs in a browser (the MCP
 * Inspector, say) fetches them from its own origin, which the browser only
 * allows when the response says any origin may read it.
 */
export const OAUTH_METADATA_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "MCP-Protocol-Version",
} as const;

/** The answer to a browser's preflight for either document. */
export function oauthMetadataPreflight(): Response {
  return new Response(null, { status: 204, headers: OAUTH_METADATA_CORS });
}
