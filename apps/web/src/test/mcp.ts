// What a database test of the MCP endpoint needs (docs/mcp.md): an access
// token signed with the app's own key, as the authorization server signs
// one, an app's consent row, and one tool call as an AI app sends it. The
// endpoint is then tested whole, its token check included, with nothing of
// it mocked.
import type { Db, Tables } from "./db-suite";

/** The app every test here acts as: an address no real app is served from. */
export const TEST_MCP_CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-tests/client.json";

export type TokenOptions = {
  idUser: string;
  clientId?: string;
  scope?: string;
  /** The endpoint the token says it is for; this deployment's own by default. */
  audience?: string;
};

/** An access token for `idUser`, good for a minute. */
export async function mintToken(options: TokenOptions): Promise<string> {
  const { auth } = await import("@/lib/auth");
  const { signJWT } = await import("better-auth/plugins/jwt");
  const { mcpResource } = await import("@/lib/mcp-config");
  const context = await auth.$context;
  const now = Math.floor(Date.now() / 1000);
  const clientId = options.clientId ?? TEST_MCP_CLIENT;
  return signJWT(
    { context } as never,
    {
      options: context.getPlugin("jwt")?.options,
      header: { typ: "at+jwt" },
      payload: {
        sub: options.idUser,
        aud: options.audience ?? mcpResource(),
        client_id: clientId,
        azp: clientId,
        scope: options.scope ?? "stories:read stories:write",
        iss: context.baseURL,
        iat: now,
        exp: now + 60,
      },
    } as never,
  );
}

/** The app's row and `idUser`'s yes to it. Removed by `removeMcpClient`. */
export async function connectApp(
  db: Db,
  tables: Tables,
  idUser: string,
  clientId: string = TEST_MCP_CLIENT,
) {
  await db
    .insert(tables.oauthClient)
    .values({ clientId, name: "MCP test app", redirectUris: ["http://localhost/callback"] })
    .onConflictDoNothing();
  await db.insert(tables.oauthConsent).values({
    clientId,
    userId: idUser,
    scopes: ["stories:read", "stories:write"],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

/** Takes the app away, its consents with it, and the record of its calls. */
export async function removeMcpClient(db: Db, tables: Tables, clientId: string = TEST_MCP_CLIENT) {
  const { eq } = await import("drizzle-orm");
  await db.delete(tables.mcpToolCalls).where(eq(tables.mcpToolCalls.clientId, clientId));
  await db.delete(tables.oauthClient).where(eq(tables.oauthClient.clientId, clientId));
}

const ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "mcp-tests", version: "0" },
};

/** What a request may carry beyond the tool's arguments. */
export type ToolRequestExtras = {
  /** What the app says it can do; an app that can ask the person says `{ elicitation: {} }`. */
  capabilities?: Record<string, unknown>;
  /** The person's answer to a question the tool asked, as the app sends it back. */
  confirm?: { action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> };
  /** The state the tool handed out with its question. */
  requestState?: string;
};

/** One tools/call request on the 2026-07-28 protocol, as an AI app sends it. */
export function toolRequest(
  token: string | null,
  tool: string,
  args: Record<string, unknown> = {},
  headers: Record<string, string> = {},
  extras: ToolRequestExtras = {},
): Request {
  return new Request("http://localhost:3000/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": tool,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: tool,
        arguments: args,
        ...(extras.confirm ? { inputResponses: { confirm: extras.confirm } } : {}),
        ...(extras.requestState === undefined ? {} : { requestState: extras.requestState }),
        _meta: {
          ...ENVELOPE,
          "io.modelcontextprotocol/clientCapabilities": extras.capabilities ?? {},
        },
      },
    }),
  });
}

/** One tools/call request as a 2025-era app sends it: no envelope, the version in a header. */
export function legacyToolRequest(
  token: string,
  tool: string,
  args: Record<string, unknown> = {},
): Request {
  return new Request("http://localhost:3000/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
  });
}

/**
 * What a tool answered: the data it read, the words of its refusal, or the
 * question it wants put to the person, with the state to bring back.
 */
export type ToolReply = {
  status: number;
  data?: unknown;
  refusal?: string;
  ask?: { message: string; requestState: string };
};

type ToolBody = {
  result?: {
    content?: { text: string }[];
    isError?: boolean;
    resultType?: string;
    inputRequests?: Record<string, { params?: { message?: string } }>;
    requestState?: string;
  };
  error?: { message: string };
};

/**
 * Reads a tools/call answer: the tool's JSON for a success, its text for a
 * tool error. A 2025-era answer comes as an event stream, whose one event
 * holds the same body.
 */
export async function toolReply(response: Response): Promise<ToolReply> {
  const raw = await response.text();
  const json = raw.startsWith("{") ? raw : (raw.match(/^data: (.*)$/m)?.[1] ?? "{}");
  const body = JSON.parse(json) as ToolBody;
  const { status } = response;
  if (!body.result) return { status, refusal: body.error?.message };
  if (body.result.resultType === "input_required") {
    return {
      status,
      ask: {
        message: body.result.inputRequests?.confirm?.params?.message ?? "",
        requestState: body.result.requestState ?? "",
      },
    };
  }
  const text = body.result.content?.[0]?.text ?? "";
  return body.result.isError ? { status, refusal: text } : { status, data: JSON.parse(text) };
}
