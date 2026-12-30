// Where an AI's shell sends a small file (docs/mcp.md): the link
// start_upload answered with. The link is the whole credential. The shell
// that runs the command never holds the app's access token, so nothing else
// is asked of it: the link's token is signed (lib/mcp-state.ts), names one
// file of one person, and is good for ten minutes and one file.
import { put } from "@vercel/blob";
import { and, eq } from "drizzle-orm";
import { sa_markAttachmentError, sa_markAttachmentReady } from "@/components/uploads/actions";
import { db, schema } from "@/db";
import { runAsUser } from "@/lib/acting-user";
import { bytesMatchType } from "@/lib/file-signatures";
import { MCP_SCOPE_WRITE } from "@/lib/mcp-config";
import { readUploadLink, type UploadLink } from "@/lib/mcp-state";
import { MCP_UPLOAD_FAILED, MCP_UPLOAD_LINK_SPENT, MCP_UPLOAD_WRONG_TYPE } from "@/lib/messages";
import { mayActFor } from "../../serve";

const refusal = (status: number, error: string) => Response.json({ ok: false, error }, { status });

/** Whether the row the link names is still waiting for its file, and is the link's user's. */
async function isWaiting(link: UploadLink): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.attachments.idAttachment })
    .from(schema.attachments)
    .where(
      and(
        eq(schema.attachments.idAttachment, link.idAttachment),
        eq(schema.attachments.idCreatedByUser, link.idUser),
        eq(schema.attachments.status, "UPLOADING"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The request's body, or null when it is not exactly as long as
 * start_upload was told. Reading stops at the first byte too many, so a
 * link cannot be used to send more than the file it was made for.
 */
async function bodyOf(request: Request, byteSize: number): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) !== byteSize) return null;
  if (!request.body) return null;
  const file = new Uint8Array(byteSize);
  let length = 0;
  const reader = request.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (length + part.value.length > byteSize) {
      await reader.cancel();
      return null;
    }
    file.set(part.value, length);
    length += part.value.length;
  }
  return length === byteSize ? file : null;
}

/**
 * Takes the file a link was made for and finishes its upload. In order:
 *
 * 1. The token is one this server signed and has not run out.
 * 2. The person's consent to the app still stands and the account may still
 *    use the MCP server (mayActFor), as for a tool call.
 * 3. The row is still waiting: a link that has delivered its file, or whose
 *    upload was deleted, is spent.
 * 4. The body is exactly the size start_upload was told.
 * 5. The body begins as a file of the type it was started as begins, so a
 *    file of another kind cannot be stored and served as a picture.
 *
 * The file then goes to Blob under the path and type the link was signed
 * with, never ones the request names, and the row is marked ready as the
 * link's user through the action the browser's upload ends with; if either
 * fails the row is marked as failed.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const link = readUploadLink((await params).token);
  if (!link) return refusal(404, MCP_UPLOAD_LINK_SPENT);
  const may = await mayActFor(link.idUser, link.clientId);
  if (!may.ok) return refusal(may.status, may.message);
  if (!(await isWaiting(link))) return refusal(404, MCP_UPLOAD_LINK_SPENT);
  const file = await bodyOf(request, link.byteSize);
  if (!file) {
    return refusal(
      400,
      `Send the file itself: exactly the ${link.byteSize} bytes it was started with.`,
    );
  }
  if (!bytesMatchType(file, link.contentType)) return refusal(415, MCP_UPLOAD_WRONG_TYPE);

  const acting = { idUser: link.idUser, clientId: link.clientId, scopes: [MCP_SCOPE_WRITE] };
  return runAsUser(acting, async () => {
    try {
      const blob = await put(link.pathname, Buffer.from(file), {
        access: "public",
        addRandomSuffix: true,
        contentType: link.contentType,
      });
      const { isCover } = await sa_markAttachmentReady(link.idAttachment, blob.url);
      return Response.json({ ok: true, idAttachment: link.idAttachment, url: blob.url, isCover });
    } catch (error) {
      console.error("MCP: an upload by link failed.", error);
      await sa_markAttachmentError(link.idAttachment);
      return refusal(502, MCP_UPLOAD_FAILED);
    }
  });
}
