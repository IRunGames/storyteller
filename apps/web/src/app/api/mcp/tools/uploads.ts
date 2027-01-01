// The MCP server's file tools (docs/mcp.md). An AI app cannot hand a file
// to a tool, so a file goes up in two steps: start_upload makes its row and
// says where to send the bytes, and the AI's own shell sends them. A small
// file goes to a link of ours that finishes the upload itself; a larger one
// goes straight to Blob with a token made for that one file, and
// finish_upload then says where it landed. update_file changes what the
// board's file card changes.
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { sa_getElementDetail } from "@/components/elements/actions";
import {
  sa_attachAsCover,
  sa_attachToHolder,
  sa_createAttachment,
  sa_listAttachments,
  sa_markAttachmentError,
  sa_markAttachmentReady,
  sa_setAttachmentCover,
  sa_setAttachmentFileName,
  sa_setAttachmentResource,
  sa_setAttachmentTags,
  sa_setElementAudio,
} from "@/components/uploads/actions";
import { actingUser } from "@/lib/acting-user";
import { attachmentFileNameSchema, attachmentTagsSchema } from "@/lib/attachment-schemas";
import { PDF_CONTENT_TYPE, type Attachment } from "@/lib/attachments";
import { isAudioType } from "@/lib/audio";
import { requireAccount, UnauthorizedError } from "@/lib/authorize";
import { blobStart, isOwnStoreBlobUrl } from "@/lib/blob-store";
import { appOrigin } from "@/lib/email";
import { bytesMatchType } from "@/lib/file-signatures";
import {
  allowedUploadTypes,
  isPdfPath,
  maxUploadBytes,
  PNG_CONTENT_TYPE,
  uploadPrefix,
} from "@/lib/image-uploads";
import { MCP_LINK_UPLOAD_BYTES, MCP_UPLOAD_SECONDS, signUploadLink } from "@/lib/mcp-state";
import {
  MCP_FILE_NOT_THIS_STORYS,
  MCP_HOLDER_AT_TABLE,
  MCP_NOTHING_TO_CHANGE,
  MCP_UPLOAD_NOT_WAITING,
  MCP_UPLOAD_WRONG_TYPE,
  NOT_YOUR_STORY,
} from "@/lib/messages";
import { answer, refuse, writeTool, type ToolAnswer } from "../tool";
import {
  holderInput,
  holderOfInput,
  holderRefusal,
  id,
  idStory,
  placedAtTable,
  tellsStory,
  type Holder,
} from "./shared";

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

// A file's name ends the address it is stored at, inside its uploader's own
// folder, so it may not name a folder of its own: a path under the profile
// pictures' or the previews' folder is held to other rules (image-uploads.ts).
const uploadName = attachmentFileNameSchema
  .max(200, "Keep a name under 200 characters.")
  .regex(/^[^/\\\u0000-\u001f]+$/, "A file's name cannot hold a slash.")
  .describe("The file's name with its extension, such as map.png. No folders.");

/** The story's file of that id, as the story's own list has it, or undefined. */
async function fileOf(idStory: number, idAttachment: number): Promise<Attachment | undefined> {
  const files = await sa_listAttachments("STORY", idStory);
  return files.find((file) => file.idAttachment === idAttachment && file.idStory === idStory);
}

/** A file as a tool answers with it. */
const shown = (file: Attachment) => ({
  idAttachment: file.idAttachment,
  status: file.status,
  fileName: file.fileName,
  url: file.url,
  contentType: file.contentType ?? null,
  tags: file.tags,
});

/**
 * The script that sends a larger file straight to Blob. The token in it is
 * good for that one path, type and size, for ten minutes.
 */
function blobScript(pathname: string, contentType: string, token: string): string {
  return [
    "// In an empty folder: npm install @vercel/blob, save this as upload.mjs,",
    "// then run: node upload.mjs <path to the file>. It prints the file's address.",
    'import { readFile } from "node:fs/promises";',
    'import { put } from "@vercel/blob/client";',
    `const blob = await put(${JSON.stringify(pathname)}, await readFile(process.argv[2]), {`,
    `  access: "public", contentType: ${JSON.stringify(contentType)}, multipart: true,`,
    `  token: ${JSON.stringify(token)},`,
    "});",
    "console.log(blob.url);",
  ].join("\n");
}

/** Why a file of this type may not go to the holder named, or null. */
async function typeRefusal(
  idStory: number,
  contentType: string,
  holder: Holder | undefined,
): Promise<string | null> {
  if (!holder) return null;
  if (contentType === PDF_CONTENT_TYPE) {
    return "A PDF is the story's own; leave attachTo out.";
  }
  if (!isAudioType(contentType)) return null;
  const element = holder.kind === "ELEMENT" ? await sa_getElementDetail(idStory, holder.id) : null;
  return element?.element.kind === "AUDIO"
    ? null
    : "An audio file is the story's own, or an Audio element's sound.";
}

export function registerUploadTools(server: McpServer) {
  writeTool(
    server,
    "start_upload",
    {
      title: "Start a file upload",
      description:
        "Starts the upload of a picture (jpeg, webp, gif; 10 MB; a png only where the " +
        "account is allowed them, so convert a png to webp first), an audio file " +
        "(mp3, m4a, wav; 50 MB) or a PDF (50 MB) into a story you tell, and answers " +
        "with how to send it: for a small file a command to run, after which the " +
        "file is ready; for a larger one a script to run and then finish_upload. The " +
        "file must be on the machine your shell runs on: with no shell you cannot " +
        "upload, so tell the person to add the file in Storyteller. The file must " +
        "really be of the type named, or it is refused. Only ever upload a file the " +
        "person asked you to. Name attachTo to add a picture to a session, scene, " +
        "element or placement as well.",
      replaces: false,
      input: z.object({
        idStory,
        fileName: uploadName,
        contentType: z.string().max(127).describe("The file's media type, such as image/png."),
        byteSize: z.number().int().positive().describe("The file's size in bytes, exactly."),
        attachTo: holderInput.optional().describe("What else to give the file to."),
      }),
    },
    async ({ idStory, fileName, contentType, byteSize, attachTo: to }): Promise<ToolAnswer> => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const attachTo = to ? holderOfInput(to) : undefined;
      if (typeof attachTo === "string") return refuse(attachTo, idStory);
      const user = await requireAccount();
      // The rules the browser's upload is held to, read off the path the same way.
      const pathname = `${uploadPrefix(user.id)}${fileName}`;
      const allowed = allowedUploadTypes(pathname, user.id, user.isPngAllowed);
      // Said in its own words, since the list of types alone would not tell
      // the app that the same picture is welcome once converted. The browser
      // converts a PNG itself; an app has to do it before it uploads.
      if (contentType === PNG_CONTENT_TYPE && !user.isPngAllowed && !isPdfPath(pathname)) {
        return refuse(
          "PNG pictures are not stored for this account. Convert the file to WebP, or to " +
            "JPEG if it has no transparency, and upload that.",
          idStory,
        );
      }
      if (!allowed.includes(contentType)) {
        return refuse(`A file of that name must be one of: ${allowed.join(", ")}.`, idStory);
      }
      const most = maxUploadBytes(pathname, user.id);
      if (byteSize > most) {
        return refuse(`That file is larger than the ${megabytes(most)} limit.`, idStory);
      }
      const refused =
        (attachTo && (await holderRefusal(idStory, attachTo))) ??
        (await typeRefusal(idStory, contentType, attachTo));
      if (refused) return refuse(refused, idStory);

      const { idAttachment } = await sa_createAttachment({
        kind: attachTo?.kind ?? "STORY",
        idExternal: attachTo?.id ?? idStory,
        fileName,
        contentType,
        byteSize,
      });

      if (byteSize <= MCP_LINK_UPLOAD_BYTES) {
        // Only ever reached inside the MCP endpoint, which sets the acting user.
        const clientId = actingUser()!.clientId;
        const token = signUploadLink({
          idAttachment,
          idUser: user.id,
          clientId,
          pathname,
          contentType,
          byteSize,
        });
        const url = `${appOrigin()}/api/mcp/uploads/${token}`;
        return answer(
          {
            idAttachment,
            how: "link",
            command: `curl -sS -T '<path to the file>' '${url}'`,
            expiresInSeconds: MCP_UPLOAD_SECONDS,
            next:
              "Run the command; it prints JSON. ok true means the file is ready and " +
              "finish_upload is not needed. If it could not connect, run it again. If it " +
              "prints ok false, or you give up, call finish_upload with failed true and " +
              "start again with the file's exact size in bytes.",
          },
          idStory,
        );
      }

      const token = await generateClientTokenFromReadWriteToken({
        pathname,
        allowedContentTypes: [contentType],
        maximumSizeInBytes: byteSize,
        validUntil: Date.now() + MCP_UPLOAD_SECONDS * 1000,
        addRandomSuffix: true,
      });
      return answer(
        {
          idAttachment,
          how: "script",
          script: blobScript(pathname, contentType, token),
          expiresInSeconds: MCP_UPLOAD_SECONDS,
          next: "Run the script, then call finish_upload with the address it prints.",
        },
        idStory,
      );
    },
  );

  writeTool(
    server,
    "finish_upload",
    {
      title: "Finish a file upload",
      description:
        "Finishes an upload that start_upload answered with a script: give the " +
        "address the script printed and the file becomes ready, or say failed and it " +
        "is marked as failed. Not needed after a link upload that answered ok; call " +
        "it with failed true to give up on any upload that did not finish.",
      replaces: false,
      input: z.object({
        idStory,
        idAttachment: id("The file's id, from start_upload."),
        url: z.string().max(2000).optional().describe("The address the script printed."),
        failed: z.boolean().optional().describe("True when the file could not be sent."),
      }),
    },
    async ({ idStory, idAttachment, url, failed }): Promise<ToolAnswer> => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const file = await fileOf(idStory, idAttachment);
      if (!file) return refuse(MCP_FILE_NOT_THIS_STORYS, idStory);
      if (file.status !== "UPLOADING") return refuse(MCP_UPLOAD_NOT_WAITING, idStory);
      if (failed) {
        await sa_markAttachmentError(idAttachment);
        return answer({ idAttachment, status: "ERROR" }, idStory);
      }
      const user = await requireAccount();
      // The action takes a typed link as well; an upload is finished only by
      // a file in the caller's own folder of our own store.
      if (!url || !isOwnStoreBlobUrl(url, user.id)) {
        return refuse("Give the address the upload script printed.", idStory);
      }
      // The script sends the bytes straight to the store, so this is the
      // first our server sees of them: a file that is not the type it was
      // started as is not made ready.
      const start = await blobStart(url);
      if (!start || !bytesMatchType(start, file.contentType ?? "")) {
        await sa_markAttachmentError(idAttachment);
        return refuse(MCP_UPLOAD_WRONG_TYPE, idStory);
      }
      const { isCover } = await sa_markAttachmentReady(idAttachment, url);
      return answer({ idAttachment, status: "READY", url, isCover }, idStory);
    },
  );

  writeTool(
    server,
    "update_file",
    {
      title: "Update a file",
      description:
        "Changes a file of a story you tell: its name, its tags (the whole list), " +
        "whether it is one of the story's resources and whether the players see it " +
        "there (sharedWithPlayers shows it to every player of the story: only when " +
        "the person asked for that). With holder it gives a picture to a session, " +
        "scene, element or placement (attach), or makes it that holder's cover or " +
        "stops it being one (cover): to set an element's picture, name the element " +
        "as holder with cover true. cover with no holder is the story's own cover. " +
        "soundOf makes an audio file an Audio element's sound. To take a file off a " +
        "holder use delete.",
      replaces: true,
      input: z.object({
        idStory,
        idAttachment: id("The file's id, from list_files."),
        fileName: z.string().max(200).optional().describe("Its new name; uploaded files only."),
        tags: z
          .array(z.string().max(40))
          .max(20)
          .optional()
          .describe("Its tags, replacing those it has."),
        resource: z
          .object({
            storyResource: z.boolean().describe("Whether it is listed for the whole story."),
            sharedWithPlayers: z.boolean().describe("Whether the players see it in that list."),
          })
          .optional()
          .describe("Whether it is a story resource, and whether the players see it."),
        holder: holderInput.optional().describe("The holder attach and cover are about."),
        attach: z.literal(true).optional().describe("Give the picture to the holder."),
        cover: z.boolean().optional().describe("Make it the cover (true), or stop (false)."),
        soundOf: id("An Audio element to play this audio file.").optional(),
      }),
    },
    async (args): Promise<ToolAnswer> => {
      const { idStory, idAttachment, attach, cover, soundOf } = args;
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const holder = args.holder ? holderOfInput(args.holder) : undefined;
      if (typeof holder === "string") return refuse(holder, idStory);
      const file = await fileOf(idStory, idAttachment);
      if (!file) return refuse(MCP_FILE_NOT_THIS_STORYS, idStory);

      // Everything is checked before anything is written.
      const fileName =
        args.fileName === undefined ? undefined : attachmentFileNameSchema.safeParse(args.fileName);
      const tags = args.tags === undefined ? undefined : attachmentTagsSchema.safeParse(args.tags);
      const invalid = [fileName, tags].find((parsed) => parsed && !parsed.success);
      if (invalid?.error) return refuse(invalid.error.issues[0].message, idStory);
      if (fileName && !file.isUploaded) {
        return refuse("Only an uploaded file has a name to change.", idStory);
      }
      if (attach && !holder) return refuse("Name the holder to give the picture to.", idStory);
      if (attach || cover || soundOf !== undefined) {
        if (file.status !== "READY") return refuse("That file is not ready yet.", idStory);
        const audio = isAudioType(file.contentType);
        if ((attach || cover) && (audio || file.contentType === PDF_CONTENT_TYPE)) {
          return refuse("Only a picture can be given to a holder or be a cover.", idStory);
        }
        if (soundOf !== undefined && !audio) {
          return refuse("Only an audio file can be an element's sound.", idStory);
        }
      }
      const asked = [fileName, tags, args.resource, attach, cover, soundOf];
      if (asked.every((one) => one === undefined)) return refuse(MCP_NOTHING_TO_CHANGE, idStory);
      const refused = holder ? await holderRefusal(idStory, holder) : null;
      if (refused) return refuse(refused, idStory);
      if (soundOf !== undefined) {
        if (!(await sa_getElementDetail(idStory, soundOf))) {
          return refuse("That element is not one of this story's.", idStory);
        }
        if (await placedAtTable(idStory, soundOf)) {
          return refuse(MCP_HOLDER_AT_TABLE, idStory);
        }
      }

      const done: string[] = [];
      const stop = (error: string) =>
        refuse(done.length === 0 ? error : `${error} Already saved: ${done.join(", ")}.`, idStory);

      if (fileName?.success) {
        await sa_setAttachmentFileName(idAttachment, fileName.data);
        done.push("name");
      }
      if (tags?.success) {
        await sa_setAttachmentTags(idAttachment, tags.data);
        done.push("tags");
      }
      if (args.resource) {
        await sa_setAttachmentResource(idAttachment, args.resource);
        done.push("resource");
      }
      if (holder && cover === true) {
        const result = await sa_attachAsCover(holder.kind, holder.id, idAttachment);
        if (!result.ok) return stop(result.error);
        done.push("cover");
      } else if (holder && attach) {
        const result = await sa_attachToHolder(holder.kind, holder.id, [idAttachment]);
        if (!result.ok) return stop(result.error);
        done.push("attached");
      }
      if (cover !== undefined && !(holder && cover)) {
        // The story's own cover, either way, and a holder's cover taken away.
        // The action throws its refusals, each one in words of its own.
        try {
          await sa_setAttachmentCover(
            holder?.kind ?? "STORY",
            holder?.id ?? idStory,
            idAttachment,
            cover,
          );
        } catch (error) {
          if (error instanceof UnauthorizedError || !(error instanceof Error)) throw error;
          return stop(`${error.message}.`);
        }
        done.push("cover");
      }
      if (soundOf !== undefined) {
        const result = await sa_setElementAudio(soundOf, idAttachment);
        if (!result.ok) return stop(result.error);
        done.push("sound");
      }

      const now = await fileOf(idStory, idAttachment);
      return answer({ file: now ? shown(now) : null, changed: done }, idStory);
    },
  );
}
