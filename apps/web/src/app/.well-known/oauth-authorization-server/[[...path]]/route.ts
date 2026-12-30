// Where an AI app looks for the authorization server's metadata (RFC 8414):
// the endpoints to sign in at, the scopes, and that an app may name itself
// with a Client ID Metadata Document. Better Auth already serves this under
// its own base path, /api/auth/.well-known/oauth-authorization-server, but
// the issuer is <origin>/api/auth, and for an issuer with a path RFC 8414
// puts the document at /.well-known/oauth-authorization-server/api/auth, at
// the root of the site, where Better Auth's handler is not mounted. This
// route answers there with the same document. The catch-all also answers
// the bare path, which some apps try first. See docs/mcp.md.
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { auth } from "@/lib/auth";
import { OAUTH_METADATA_CORS, oauthMetadataPreflight } from "@/lib/oauth-metadata";

export const GET = oauthProviderAuthServerMetadata(auth, { headers: OAUTH_METADATA_CORS });
export const OPTIONS = oauthMetadataPreflight;
