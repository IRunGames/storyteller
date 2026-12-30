// How every MCP tool is registered (docs/mcp.md): with the scope it needs,
// its answer or refusal put in the form an AI app reads, and a row in
// mcp_tool_calls once it has run. A tool itself is then only the actions it
// calls and what it makes of their answers.
import {
  requireScopes,
  type CallToolResult,
  type InputRequiredResult,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import type * as z from "zod";
import { db, schema } from "@/db";
import { actingUser } from "@/lib/acting-user";
import { UnauthorizedError } from "@/lib/authorize";
import { MCP_SCOPE_READ, MCP_SCOPE_WRITE } from "@/lib/mcp-config";
import { MCP_TOOL_FAILED } from "@/lib/messages";

/**
 * What a tool hands back: what it read or made, or why it would not, in the words
 * the board would use. `idStory` is the story the call was about when the
 * tool knows it, for the record of the call.
 */
export type ToolAnswer =
  { ok: true; data: unknown; idStory?: number } | { ok: false; error: string; idStory?: number };

/**
 * A tool that has to ask the person something before it goes on: what the
 * app is to ask, which it answers by calling the tool again. Nothing has
 * been done yet, so the call is not recorded; the call that carries the
 * answer is.
 */
export type ToolQuestion = { ask: InputRequiredResult };

export const answer = (data: unknown, idStory?: number): ToolAnswer => ({
  ok: true,
  data,
  idStory,
});
export const refuse = (error: string, idStory?: number): ToolAnswer => ({
  ok: false,
  error,
  idStory,
});

type Outcome = (typeof schema.mcpToolCalls.$inferInsert)["outcome"];

/**
 * Writes the call down. A failure to do so is logged and goes no further:
 * the person's answer does not wait on the record of it.
 */
async function record(tool: string, outcome: Outcome, started: number, idStory?: number) {
  const acting = actingUser();
  if (!acting) return;
  try {
    await db.insert(schema.mcpToolCalls).values({
      clientId: acting.clientId,
      tool,
      idStory: idStory ?? null,
      outcome,
      durationMs: Math.round(performance.now() - started),
      idCreatedByUser: acting.idUser,
      idUpdatedByUser: acting.idUser,
    });
  } catch (error) {
    console.error(`MCP: could not record the ${tool} call.`, error);
  }
}

/**
 * Runs a tool and answers the app: the data as JSON text, or the refusal as
 * a tool error. An action that turns the caller away (UnauthorizedError: an
 * account blocked since the request began) is a refusal in its own words;
 * anything else thrown is logged here and answered without its detail.
 */
async function run(
  tool: string,
  work: () => Promise<ToolAnswer | ToolQuestion>,
): Promise<CallToolResult | InputRequiredResult> {
  const started = performance.now();
  try {
    const result = await work();
    if ("ask" in result) return result.ask;
    await record(tool, result.ok ? "ok" : "refused", started, result.idStory);
    return result.ok
      ? { content: [{ type: "text", text: JSON.stringify(result.data) }] }
      : { content: [{ type: "text", text: result.error }], isError: true };
  } catch (error) {
    const refused = error instanceof UnauthorizedError;
    if (!refused) console.error(`MCP: the ${tool} tool failed.`, error);
    await record(tool, refused ? "refused" : "error", started);
    return {
      content: [{ type: "text", text: refused ? error.message : MCP_TOOL_FAILED }],
      isError: true,
    };
  }
}

type ToolConfig<Input extends z.ZodObject> = {
  title: string;
  /** What the tool is for and what it answers, for the AI choosing among tools. */
  description: string;
  input: Input;
};

type Access = {
  scope: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
};

function register<Input extends z.ZodObject>(
  server: McpServer,
  name: string,
  config: ToolConfig<Input>,
  access: Access,
  work: (args: z.infer<Input>, ctx: ServerContext) => Promise<ToolAnswer | ToolQuestion>,
) {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      // Widened to the plain object schema so the SDK's overloads resolve;
      // the SDK has parsed the arguments with this schema before it calls
      // back, so they are the schema's output whatever the cast says.
      inputSchema: config.input as z.ZodObject,
      annotations: access.annotations,
      scopeChallenge: requireScopes(access.scope),
    },
    (args, ctx) => run(name, () => work(args as z.infer<Input>, ctx)),
  );
}

/**
 * Registers a tool that only reads: it needs the stories:read scope, which
 * the server answers 403 insufficient_scope without, and is marked read
 * only so an app need not ask the person before each call. `othersWords`
 * marks a tool whose answer carries text the players can have written (the
 * chat, and the notes they may edit at the table): it is declared as
 * reaching past the person's own content, which is how an app that weighs
 * what it reads is told this is not all the storyteller's own.
 */
export function readTool<Input extends z.ZodObject>(
  server: McpServer,
  name: string,
  config: ToolConfig<Input> & { othersWords?: boolean },
  work: (args: z.infer<Input>) => Promise<ToolAnswer>,
) {
  const annotations = { readOnlyHint: true, openWorldHint: config.othersWords === true };
  register(server, name, config, { scope: MCP_SCOPE_READ, annotations }, work);
}

/**
 * Registers a tool that changes a story: it needs the stories:write scope.
 * `replaces` says whether it writes over what was there (an update) or only
 * adds (a create or a copy), which is what an app shows the person as the
 * difference between a change to look at and one that is safe to allow.
 * None is marked idempotent: a second create makes a second row, and a
 * second update is refused once the text it expected has moved on.
 */
export function writeTool<Input extends z.ZodObject>(
  server: McpServer,
  name: string,
  config: ToolConfig<Input> & { replaces: boolean },
  work: (args: z.infer<Input>) => Promise<ToolAnswer>,
) {
  const annotations = {
    readOnlyHint: false,
    destructiveHint: config.replaces,
    idempotentHint: false,
    openWorldHint: false,
  } as const;
  register(server, name, config, { scope: MCP_SCOPE_WRITE, annotations }, work);
}

/**
 * Registers a tool that deletes: it needs the stories:write scope, is marked
 * destructive, and is handed the request's context, since it asks the
 * person to confirm before it deletes anything.
 */
export function deleteTool<Input extends z.ZodObject>(
  server: McpServer,
  name: string,
  config: ToolConfig<Input>,
  work: (args: z.infer<Input>, ctx: ServerContext) => Promise<ToolAnswer | ToolQuestion>,
) {
  const annotations = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  } as const;
  register(server, name, config, { scope: MCP_SCOPE_WRITE, annotations }, work);
}

/**
 * An action's field errors as one refusal: the form's own message when it
 * has one (`root`), and otherwise each field with what is wrong with it.
 */
export function formRefusal(errors: Record<string, string>): string {
  const { root, ...fields } = errors;
  const named = Object.entries(fields).map(([field, message]) => `${field}: ${message}`);
  return [root, ...named].filter(Boolean).join("; ") || MCP_TOOL_FAILED;
}
