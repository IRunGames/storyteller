// Whether a file's first bytes are those of the type it was declared as.
// An upload's type is otherwise only what its sender says it is (its name's
// extension and the content type sent with it), and the store serves the
// file to the players under that type, so a file that arrives by a route
// where our server sees the bytes, or can fetch them, is held to it
// (docs/mcp.md).

/** How many bytes from the start of a file bytesMatchType reads. */
export const SIGNATURE_BYTES = 12;

const ascii = (bytes: Uint8Array, from: number, text: string) =>
  [...text].every((char, index) => bytes[from + index] === char.charCodeAt(0));

const starts = (bytes: Uint8Array, ...values: number[]) =>
  values.every((value, index) => bytes[index] === value);

/**
 * Whether the bytes begin as a file of `contentType` begins, for the types
 * an upload may be (ALLOWED_IMAGE_TYPES, ALLOWED_AUDIO_TYPES and a PDF).
 * False for any other type, and for fewer bytes than the type's mark needs.
 */
export function bytesMatchType(bytes: Uint8Array, contentType: string): boolean {
  switch (contentType) {
    case "image/png":
      return starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/jpeg":
      return starts(bytes, 0xff, 0xd8, 0xff);
    case "image/gif":
      return ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a");
    case "image/webp":
      return ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP");
    case "application/pdf":
      return ascii(bytes, 0, "%PDF-");
    case "audio/mpeg":
      // A tag first, or a frame straight away: eleven set bits open one.
      return ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "audio/mp4":
    case "audio/x-m4a":
      return ascii(bytes, 4, "ftyp");
    case "audio/wav":
    case "audio/x-wav":
      return ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE");
    default:
      return false;
  }
}
