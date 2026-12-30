// What the MCP server hands an AI app to bring back (docs/mcp.md): the state
// of a delete's confirmation, so the second call can be held to the first,
// and the link a small file is uploaded to. Both go through the app, so they
// come back as something anyone could have written; they are signed here,
// and one that was changed or has run out is refused. A confirmation made
// for another person or another app is refused too, before any tool runs.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { createRequestStateCodec, type RequestStateCodec } from "@modelcontextprotocol/server";
import { actingUser } from "@/lib/acting-user";
import { MissingEnvError, serverEnv } from "@/lib/env";

// How long the person has to answer. Longer than an AI app waits for them.
const CONFIRM_SECONDS = 300;

/**
 * A key for one purpose, made from Better Auth's secret (HKDF-SHA256) and
 * the purpose's own label, so nothing signed for one purpose passes for
 * another and the secret itself signs nothing here.
 */
export function derivedKey(label: string): Uint8Array {
  const secret = serverEnv().BETTER_AUTH_SECRET;
  if (!secret) throw new MissingEnvError("BETTER_AUTH_SECRET");
  return new Uint8Array(hkdfSync("sha256", secret, "", label, 32));
}

/** What a confirmation was asked for: the tool, and a digest of its arguments. */
export type ConfirmState = { tool: string; args: string };

let codec: RequestStateCodec<ConfirmState> | undefined;

/**
 * Signs and checks a confirmation's state. Signed, not encrypted: it holds
 * a tool's name and a digest, nothing secret. Bound to the token's user and
 * the app, so a state one person was given is refused from another, and
 * from the same person through another app. Made on first use, since the
 * key needs the environment.
 */
export function confirmState(): RequestStateCodec<ConfirmState> {
  codec ??= createRequestStateCodec<ConfirmState>({
    key: derivedKey("storyteller mcp request state"),
    ttlSeconds: CONFIRM_SECONDS,
    bind: () => {
      const acting = actingUser();
      // Only ever reached inside the MCP endpoint, which sets the acting user.
      if (!acting) throw new Error("A confirmation's state needs an acting user.");
      return `${acting.idUser}\0${acting.clientId}`;
    },
  });
  return codec;
}

/** How long an upload's link, or its Blob token, is good for. */
export const MCP_UPLOAD_SECONDS = 600;

/**
 * The largest file an upload link takes. Vercel refuses a request body over
 * 4.5 MB, so anything larger goes straight to Blob.
 */
export const MCP_LINK_UPLOAD_BYTES = 4 * 1024 * 1024;

/**
 * What an upload link carries: the row the file is for, who started it and
 * through which app, and what start_upload was told about the file, which
 * the upload is held to.
 */
export type UploadLink = {
  idAttachment: number;
  idUser: string;
  clientId: string;
  pathname: string;
  contentType: string;
  byteSize: number;
};

const uploadMac = (body: string) =>
  createHmac("sha256", derivedKey("storyteller mcp upload link")).update(body).digest();

/**
 * The token an upload link ends in. It is the whole credential: whoever
 * holds it may send that one file, for ten minutes, and nothing else. Signed
 * and not encrypted, since it says nothing its holder was not just told.
 */
export function signUploadLink(link: UploadLink): string {
  const expires = Math.floor(Date.now() / 1000) + MCP_UPLOAD_SECONDS;
  const body = Buffer.from(JSON.stringify({ ...link, expires })).toString("base64url");
  return `${body}.${uploadMac(body).toString("base64url")}`;
}

/** What a link's token says, or null when it was changed, is not one, or has run out. */
export function readUploadLink(token: string): UploadLink | null {
  const [body, mac, ...rest] = token.split(".");
  if (!body || !mac || rest.length > 0) return null;
  const given = Buffer.from(mac, "base64url");
  const expected = uploadMac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  // Signed, so it is what signUploadLink wrote.
  const { expires, ...link } = JSON.parse(
    Buffer.from(body, "base64url").toString(),
  ) as UploadLink & { expires: number };
  return expires > Date.now() / 1000 ? link : null;
}
