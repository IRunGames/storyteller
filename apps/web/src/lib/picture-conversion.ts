import { formatFileSize } from "./file-size";
import {
  JPEG_CONTENT_TYPE,
  JPEG_CONVERSION_SHARE,
  PNG_CONTENT_TYPE,
  type PictureRule,
} from "./image-uploads";

/**
 * How much detail a converted picture keeps. High enough that a map's small
 * lettering and a portrait's edges read as they did, while the file still
 * comes out a fraction of the PNG's size.
 */
const QUALITY = 0.9;

/** What the uploader is told when a PNG could not be converted, since the upload route would refuse it as it is. */
export const PICTURE_NOT_CONVERTED =
  "That PNG could not be converted for upload. Save it as WebP or JPEG and add it again.";

/** Thrown by pictureForUpload for a picture that is over the stored limit and could not be brought under it. */
export class PictureTooLargeError extends Error {}

/** A file's name with its extension replaced: "Map.PNG" as "Map.webp". */
export function withExtension(name: string, extension: string): string {
  return `${name.replace(/\.[^./]*$/, "")}.${extension}`;
}

/** What the uploader is told when pictureForUpload threw. */
export function pictureProblem(error: unknown, rule: PictureRule): string {
  return error instanceof PictureTooLargeError
    ? `That picture is still larger than ${formatFileSize(rule.maxBytes)} after converting it to WebP.`
    : PICTURE_NOT_CONVERTED;
}

/**
 * The file to upload for a picture someone picked, under the rule of the
 * place it is going (PictureRule): the file itself, or the same picture as a
 * WebP named after the original.
 *
 * A PNG is converted unless the rule keeps PNGs. A PNG of a map or a portrait
 * is several times the size of the same picture as WebP, and WebP keeps a
 * transparent background, which a token or a cut-out portrait needs.
 *
 * A JPEG is converted when it is within a fifth of the stored limit or past
 * it (JPEG_CONVERSION_SHARE), which is what lets one a little over the limit
 * be stored at all. The WebP is used only when it is both smaller than the
 * JPEG and within the limit; otherwise the JPEG goes as it is, if it fits.
 * A smaller JPEG is left alone.
 *
 * Whatever comes out is held to the stored limit, and a picture still over it
 * is refused with PictureTooLargeError. The upload route holds to the same
 * limit, so this only says so sooner and in words.
 *
 * Converted in the uploader's browser because the bytes never pass through
 * the server: they go from the browser straight to the blob store
 * (app/api/blob/upload/route.ts), which is why that route also refuses a PNG
 * that was to be converted.
 *
 * Not every browser can write a WebP from a canvas: one that cannot answers
 * toBlob with a PNG instead, which is why the answer's type is checked. There
 * a PNG goes as a JPEG when it has no transparent pixel to lose, and is
 * refused when it has: a JPEG would fill them in. A JPEG there stays a JPEG.
 *
 * Throws when a PNG cannot be read, drawn or written as either. The caller
 * says pictureProblem.
 */
export async function pictureForUpload(file: File, rule: PictureRule): Promise<File> {
  const picture = await converted(file, rule);
  if (picture.size > rule.maxBytes) throw new PictureTooLargeError("The picture is too large.");
  return picture;
}

async function converted(file: File, rule: PictureRule): Promise<File> {
  if (file.type === PNG_CONTENT_TYPE && !rule.keepsPng) return pngConverted(file);
  if (file.type === JPEG_CONTENT_TYPE && file.size > rule.maxBytes * JPEG_CONVERSION_SHARE) {
    return jpegConverted(file, rule);
  }
  return file;
}

async function pngConverted(file: File): Promise<File> {
  const canvas = await draw(file);
  const webp = await written(canvas, "image/webp");
  if (webp) return new File([webp], withExtension(file.name, "webp"), { type: webp.type });
  if (!hasTransparency(canvas)) {
    const jpeg = await written(canvas, "image/jpeg");
    if (jpeg) return new File([jpeg], withExtension(file.name, "jpg"), { type: jpeg.type });
  }
  throw new Error("The picture could not be converted.");
}

/**
 * A JPEG as a WebP, or the JPEG itself when the WebP is no smaller, is over
 * the limit, or could not be made. A JPEG that cannot be converted is not an
 * error: it is still a file the route takes, if it fits.
 */
async function jpegConverted(file: File, rule: PictureRule): Promise<File> {
  let webp: Blob | null = null;
  try {
    webp = await written(await draw(file), "image/webp");
  } catch {
    return file;
  }
  if (!webp || webp.size >= file.size || webp.size > rule.maxBytes) return file;
  return new File([webp], withExtension(file.name, "webp"), { type: webp.type });
}

/** The picture on a canvas of its own size. */
async function draw(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The picture could not be drawn.");
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

/** The canvas as a file of this type, or null when the browser wrote something else or nothing. */
function written(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob && blob.type === type ? blob : null), type, QUALITY),
  );
}

/** Whether any pixel of the canvas is less than fully opaque. */
function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext("2d");
  if (!context) return true;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  // Four bytes a pixel, the fourth its alpha.
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}
