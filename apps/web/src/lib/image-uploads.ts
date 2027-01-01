import { ALLOWED_AUDIO_TYPES, MAX_AUDIO_BYTES, isAudioPath } from "./audio";
import { PDF_CONTENT_TYPE } from "./attachments";

/** The content types the upload route issues tokens for, and the only ones the field offers. */
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

/** A PNG's content type: the one picture type that is not stored as it is picked (allowedUploadTypes). */
export const PNG_CONTENT_TYPE = "image/png";

/** The largest upload the route will authorise. The field refuses the same size client-side. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * The largest PDF the route will authorise: a rulebook or an adventure is
 * read for its detail, and is often well past a picture's limit.
 */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

/**
 * Whether an upload's path is a PDF's: the field names an upload after its
 * file, and the route issues a PDF's token for this content type alone.
 */
export function isPdfPath(pathname: string): boolean {
  return pathname.toLowerCase().endsWith(".pdf");
}

/** The largest profile picture the route will authorise. The profile card refuses the same size. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const BLOB_HOST_SUFFIX = ".public.blob.vercel-storage.com";

/**
 * Where one user's uploads live. The user id in the key is not access control
 * — the store is public — it is what lets the delete action prove a blob is
 * the caller's own before it removes anything.
 */
export function uploadPrefix(userId: string): string {
  return `uploads/${userId}/`;
}

/**
 * Where one user's profile pictures live: inside their upload prefix, so the
 * route's ownership check still holds, and in a folder of their own, so the
 * route can tell a profile picture from an attachment and hold it to the
 * smaller limit.
 */
export function avatarPrefix(userId: string): string {
  return `${uploadPrefix(userId)}avatar/`;
}

/**
 * The size the route allows for an upload to this path: a profile picture is
 * shown small in a circle and 2 MB is plenty, while an attachment may be a map
 * or a handout someone wants to read the detail of, a PDF a whole book and an
 * audio file a long track.
 */
export function maxUploadBytes(pathname: string, userId: string): number {
  if (pathname.startsWith(avatarPrefix(userId))) return MAX_AVATAR_BYTES;
  if (isAudioPath(pathname)) return MAX_AUDIO_BYTES;
  return isPdfPath(pathname) ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
}

/**
 * The content types the route allows for an upload to this path: a PDF's
 * path takes a PDF alone, an audio file's path audio alone, every other path
 * a picture. A profile picture is never a PDF or audio.
 *
 * A PNG is among the pictures only for a user whose PNGs are kept
 * (s_users.is_png_allowed). For everyone else the browser converts a PNG
 * before it uploads (lib/picture-conversion.ts), and leaving the type off
 * the token here is what holds a browser that did not to the same rule: the
 * conversion runs on the uploader's machine, so it proves nothing by itself.
 */
export function allowedUploadTypes(
  pathname: string,
  userId: string,
  isPngAllowed: boolean,
): string[] {
  if (!pathname.startsWith(avatarPrefix(userId)) && isPdfPath(pathname)) {
    return [PDF_CONTENT_TYPE];
  }
  if (!pathname.startsWith(avatarPrefix(userId)) && isAudioPath(pathname)) {
    return [...ALLOWED_AUDIO_TYPES];
  }
  return ALLOWED_IMAGE_TYPES.filter((type) => isPngAllowed || type !== PNG_CONTENT_TYPE);
}

/**
 * Where the picture of a PDF's first page goes: inside the uploader's own
 * prefix, so it is theirs to delete, in a folder of its own.
 */
export function previewPrefix(userId: string): string {
  return `${uploadPrefix(userId)}previews/`;
}

/**
 * Whether a stored value is a blob this app uploaded, as opposed to a link a
 * user typed.
 *
 * Deliberately parses rather than testing the raw string. A host such as
 * `public.blob.vercel-storage.com.example.com` contains the store domain, so
 * a substring test would hand an attacker a URL the delete action treats as
 * ours. Parsing first and testing the hostname is what makes the check mean
 * what it says. The hostname is lowercased and a trailing root dot dropped,
 * both of which the URL parser preserves and neither of which changes the
 * host.
 */
export function isUploadedBlobUrl(value: string): boolean {
  const url = parse(value);
  return url !== null && hostname(url).endsWith(BLOB_HOST_SUFFIX);
}

/** As isUploadedBlobUrl, and the key is under this user's own prefix. */
export function isOwnUploadedBlobUrl(value: string, userId: string): boolean {
  const url = parse(value);
  if (url === null || !hostname(url).endsWith(BLOB_HOST_SUFFIX)) return false;
  return url.pathname.startsWith(`/${uploadPrefix(userId)}`);
}

function parse(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // The store is served over https only, so anything else is not ours.
  return url.protocol === "https:" ? url : null;
}

function hostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, "");
}
