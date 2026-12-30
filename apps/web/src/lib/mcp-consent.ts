// What the /connect page shows about an AI app's request to connect
// (docs/mcp.md), worked out from the request Better Auth signed. No React
// and no database here: the page's action reads the client row and calls
// these.
import { MCP_SCOPE_READ, MCP_SCOPE_WRITE } from "@/lib/mcp-config";

/** The app and the scopes one request to connect names. */
export type ConnectRequest = { clientId: string; scopes: string[] };

/**
 * The app and the scopes in a request's query string, as Better Auth put
 * them on the consent page's address. Null when it names no app. This only
 * reads the string: whether Better Auth signed it is checked by the action
 * before anything read here is shown.
 */
export function connectRequestFrom(query: string): ConnectRequest | null {
  const params = new URLSearchParams(query);
  const clientId = params.get("client_id");
  if (!clientId) return null;
  return { clientId, scopes: (params.get("scope") ?? "").split(" ").filter(Boolean) };
}

/** One scope as the consent page and the Connected apps tab say it. */
export type ScopeLine = { scope: string; text: string };

// In the order they are listed, which is the order they matter to the
// person: what the app may see, what it may change, how long it stays.
const SCOPE_TEXT: ScopeLine[] = [
  {
    scope: MCP_SCOPE_READ,
    text: "Read your own stories: their sessions, scenes, elements, files and table chat.",
  },
  {
    scope: MCP_SCOPE_WRITE,
    text: "Add to and change your own stories, and delete from them after asking you each time.",
  },
  {
    scope: "offline_access",
    text: "Stay connected until you disconnect it from your profile.",
  },
];

/**
 * The scopes a request asks for, in words. A scope we do not grant is left
 * out rather than shown as it came: Better Auth refuses it anyway, and the
 * page shows nothing an app wrote that it does not have to.
 */
export function scopeLines(scopes: string[]): ScopeLine[] {
  return SCOPE_TEXT.filter((line) => scopes.includes(line.scope));
}

/**
 * The host an app's client id is served from, when the id is the https
 * address of its metadata document. The app's name is whatever that
 * document says, so anyone can call theirs "Claude"; the host is the part
 * they cannot choose, and the page shows it beside the name. Null for an id
 * that is not such an address.
 */
export function appAddress(clientId: string): string | null {
  try {
    const url = new URL(clientId);
    return url.protocol === "https:" ? url.host : null;
  } catch {
    return null;
  }
}
