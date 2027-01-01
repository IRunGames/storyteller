import { ALLOWED_AUDIO_TYPES, MAX_AUDIO_BYTES, isAudioPath } from "./audio";
import { PDF_CONTENT_TYPE } from "./attachments";
import { formatFileSize } from "./file-size";

/** The content types the upload route issues tokens for, and the only ones the field offers. */
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

/** A PNG's content type: the one picture type that is not stored as it is picked (allowedUploadTypes). */
export const PNG_CONTENT_TYPE = "image/png";

/** A JPEG's content type: one that is converted when it is near or over its limit (pictureForUpload). */
export const JPEG_CONTENT_TYPE = "image/jpeg";

/**
 * The largest picture the route will authorise, which is the largest one
 * stored. A file that is converted before it uploads may be picked larger
 * than this (maxPickedBytes).
 */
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

/**
 * The largest profile picture the route will authorise, which is the largest
 * one stored. A PNG or a JPEG may be picked larger (maxPickedBytes), since it
 * is converted before it uploads.
 */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/**
 * The largest PNG that may be picked as a profile picture. A PNG of a
 * photograph is several times its size as WebP, so one well past the stored
 * limit still comes out under it.
 */
export const MAX_AVATAR_PNG_BYTES = 5 * 1024 * 1024;

/**
 * How far past the stored limit a picture that will be converted may be
 * picked: a fifth more. The conversion usually takes off more than that, and
 * a file that is still over the limit afterwards is refused.
 */
export const CONVERTED_PICK_ALLOWANCE = 1.2;

/**
 * The share of the stored limit from which a JPEG is converted to WebP: one
 * within a fifth of the limit, or past it. A smaller JPEG is stored as it is,
 * since writing it again would cost detail for little space.
 */
export const JPEG_CONVERSION_SHARE = 0.8;

/**
 * The sizes one kind of picture upload holds to, and whether its PNGs are
 * stored as they are.
 *
 *   maxBytes     The largest file stored, and so the largest the route takes.
 *   maxPngBytes  The largest PNG that may be picked.
 *   keepsPng     Whether a PNG is stored as it is and not converted.
 */
export type PictureRule = { maxBytes: number; maxPngBytes: number; keepsPng: boolean };

/**
 * The rule for a profile picture. Its PNGs are always converted, whatever the
 * user's flag says: the picture is shown small in a circle, where a PNG kept
 * byte for byte gains nothing.
 */
export const AVATAR_PICTURE_RULE: PictureRule = {
  maxBytes: MAX_AVATAR_BYTES,
  maxPngBytes: MAX_AVATAR_PNG_BYTES,
  keepsPng: false,
};

/**
 * The rule for a picture attachment. A PNG that is kept is held to the
 * stored limit; one that is converted may be picked a fifth larger, as a
 * JPEG may.
 */
export function attachmentPictureRule(isPngAllowed: boolean): PictureRule {
  return {
    maxBytes: MAX_IMAGE_BYTES,
    maxPngBytes: isPngAllowed
      ? MAX_IMAGE_BYTES
      : Math.floor(MAX_IMAGE_BYTES * CONVERTED_PICK_ALLOWANCE),
    keepsPng: isPngAllowed,
  };
}

/**
 * The largest file of this type that may be picked under a rule. A PNG has
 * the rule's own figure and a JPEG a fifth more than the stored limit, since
 * both may be converted; a WebP or a GIF is stored as it is, so it is held to
 * the stored limit.
 */
export function maxPickedBytes(contentType: string, rule: PictureRule): number {
  if (contentType === PNG_CONTENT_TYPE) return rule.maxPngBytes;
  if (contentType === JPEG_CONTENT_TYPE) {
    return Math.floor(rule.maxBytes * CONVERTED_PICK_ALLOWANCE);
  }
  return rule.maxBytes;
}

/** Whether a picked picture is larger than its type may be picked under a rule. */
export function isPickedTooLarge(file: File, rule: PictureRule): boolean {
  return file.size > maxPickedBytes(file.type, rule);
}

/** The size a picked picture's type is held to under a rule, as a person reads it ("2.4 MB"). */
export function pickedLimit(file: File, rule: PictureRule): string {
  return formatFileSize(maxPickedBytes(file.type, rule));
}

/** The largest picture of any type that may be picked under a rule. */
export function maxPickedBytesOfAny(rule: PictureRule): number {
  return Math.max(...ALLOWED_IMAGE_TYPES.map((type) => maxPickedBytes(type, rule)));
}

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
 * A PNG is among the pictures only for an attachment of a user whose PNGs
 * are kept (s_users.is_png_allowed). For everyone else, and for every profile
 * picture, the browser converts a PNG before it uploads
 * (lib/picture-conversion.ts), and leaving the type off the token here is
 * what holds a browser that did not to the same rule: the conversion runs on
 * the uploader's machine, so it proves nothing by itself.
 */
export function allowedUploadTypes(
  pathname: string,
  userId: string,
  isPngAllowed: boolean,
): string[] {
  const isAvatar = pathname.startsWith(avatarPrefix(userId));
  if (!isAvatar && isPdfPath(pathname)) return [PDF_CONTENT_TYPE];
  if (!isAvatar && isAudioPath(pathname)) return [...ALLOWED_AUDIO_TYPES];
  const keepsPng = isAvatar ? AVATAR_PICTURE_RULE.keepsPng : isPngAllowed;
  return ALLOWED_IMAGE_TYPES.filter((type) => keepsPng || type !== PNG_CONTENT_TYPE);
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
