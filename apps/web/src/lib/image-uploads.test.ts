import { describe, it } from "node:test";
import { expect } from "expect";

import { ALLOWED_AUDIO_TYPES, MAX_AUDIO_BYTES } from "./audio";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_AVATAR_BYTES,
  MAX_IMAGE_BYTES,
  avatarPrefix,
  isOwnUploadedBlobUrl,
  isUploadedBlobUrl,
  maxUploadBytes,
  PNG_CONTENT_TYPE,
  MAX_PDF_BYTES,
  allowedUploadTypes,
  previewPrefix,
  uploadPrefix,
} from "./image-uploads";

const STORE = "https://abc123.public.blob.vercel-storage.com";
const USER = "8f2b1c44-0000-4000-8000-000000000001";

describe("image upload limits", () => {
  it("allows exactly the four image types the route handler allows", () => {
    expect([...ALLOWED_IMAGE_TYPES]).toEqual([
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
    ]);
  });

  it("caps uploads at 10 MB", () => {
    expect(MAX_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("isUploadedBlobUrl", () => {
  it("recognises a URL on our store", () => {
    expect(isUploadedBlobUrl(`${STORE}/uploads/${USER}/cat-x1y2.jpg`)).toBe(true);
  });

  it("rejects an external URL", () => {
    expect(isUploadedBlobUrl("https://rpg.irun.games/images/vampire.jpg")).toBe(false);
  });

  // The whole reason this parses rather than calling includes(): the store
  // domain appears in this hostname, but the host is the attacker's.
  it("rejects a lookalike hostname that merely contains the store domain", () => {
    expect(isUploadedBlobUrl("https://public.blob.vercel-storage.com.example.com/x")).toBe(false);
  });

  // Review Focus 4: the same host, spelled two ways the URL parser preserves.
  it("recognises the host whatever its case, and with a trailing dot", () => {
    expect(isUploadedBlobUrl("HTTPS://X.PUBLIC.BLOB.VERCEL-STORAGE.COM./k")).toBe(true);
  });

  it("rejects a value that is not a URL at all, rather than throwing", () => {
    expect(isUploadedBlobUrl("not a url")).toBe(false);
    expect(isUploadedBlobUrl("")).toBe(false);
  });

  it("rejects http, since the store is only ever served over https", () => {
    expect(isUploadedBlobUrl("http://abc123.public.blob.vercel-storage.com/k")).toBe(false);
  });
});

describe("isOwnUploadedBlobUrl", () => {
  it("accepts a key under the caller's own prefix", () => {
    expect(isOwnUploadedBlobUrl(`${STORE}/uploads/${USER}/cat-x1y2.jpg`, USER)).toBe(true);
  });

  it("refuses a key under another user's prefix", () => {
    const other = "8f2b1c44-0000-4000-8000-000000000002";
    expect(isOwnUploadedBlobUrl(`${STORE}/uploads/${other}/cat-x1y2.jpg`, USER)).toBe(false);
  });

  // Review Focus 5: on our store, but not something this feature uploaded.
  it("refuses a blob with no uploads/ prefix at all", () => {
    expect(isOwnUploadedBlobUrl(`${STORE}/legacy/cat.jpg`, USER)).toBe(false);
  });

  it("refuses an external URL even when the path looks right", () => {
    expect(isOwnUploadedBlobUrl(`https://example.com/uploads/${USER}/cat.jpg`, USER)).toBe(false);
  });

  it("builds the prefix the route handler and the component agree on", () => {
    expect(uploadPrefix(USER)).toBe(`uploads/${USER}/`);
  });
});

describe("PDF uploads", () => {
  it("takes a PDF alone up to 50 MB on a .pdf path, and a picture anywhere else", () => {
    expect(MAX_PDF_BYTES).toBe(50 * 1024 * 1024);
    expect(maxUploadBytes(`uploads/${USER}/Rules.PDF`, USER)).toBe(MAX_PDF_BYTES);
    expect(allowedUploadTypes(`uploads/${USER}/Rules.PDF`, USER, true)).toEqual([
      "application/pdf",
    ]);
    expect(allowedUploadTypes(`uploads/${USER}/map.png`, USER, true)).toEqual([
      ...ALLOWED_IMAGE_TYPES,
    ]);
  });

  it("never takes a PDF as a profile picture, and keeps first pages beside the uploads", () => {
    expect(allowedUploadTypes(`uploads/${USER}/avatar/me.pdf`, USER, true)).toEqual([
      ...ALLOWED_IMAGE_TYPES,
    ]);
    expect(maxUploadBytes(`uploads/${USER}/avatar/me.pdf`, USER)).toBe(MAX_AVATAR_BYTES);
    expect(previewPrefix(USER)).toBe(`uploads/${USER}/previews/`);
  });
});

describe("audio uploads", () => {
  it("takes audio alone up to 50 MB on an audio path, and a picture anywhere else", () => {
    expect(maxUploadBytes(`uploads/${USER}/Rain.MP3`, USER)).toBe(MAX_AUDIO_BYTES);
    expect(allowedUploadTypes(`uploads/${USER}/Rain.MP3`, USER, true)).toEqual([
      ...ALLOWED_AUDIO_TYPES,
    ]);
    expect(allowedUploadTypes(`uploads/${USER}/map.png`, USER, true)).toEqual([
      ...ALLOWED_IMAGE_TYPES,
    ]);
  });

  it("never takes audio as a profile picture", () => {
    expect(allowedUploadTypes(`uploads/${USER}/avatar/me.mp3`, USER, true)).toEqual([
      ...ALLOWED_IMAGE_TYPES,
    ]);
    expect(maxUploadBytes(`uploads/${USER}/avatar/me.mp3`, USER)).toBe(MAX_AVATAR_BYTES);
  });
});

describe("PNG uploads", () => {
  it("takes a PNG only from a user whose PNGs are kept, as an attachment or a profile picture", () => {
    const withoutPng = ALLOWED_IMAGE_TYPES.filter((type) => type !== PNG_CONTENT_TYPE);
    expect(withoutPng).toHaveLength(ALLOWED_IMAGE_TYPES.length - 1);
    for (const path of [`uploads/${USER}/map.png`, `uploads/${USER}/avatar/me.png`]) {
      expect(allowedUploadTypes(path, USER, false)).toEqual(withoutPng);
      expect(allowedUploadTypes(path, USER, true)).toEqual([...ALLOWED_IMAGE_TYPES]);
    }
  });

  it("leaves a PDF's and an audio file's types alone either way", () => {
    expect(allowedUploadTypes(`uploads/${USER}/Rules.pdf`, USER, false)).toEqual([
      "application/pdf",
    ]);
    expect(allowedUploadTypes(`uploads/${USER}/Rain.mp3`, USER, false)).toEqual([
      ...ALLOWED_AUDIO_TYPES,
    ]);
  });
});

describe("profile picture uploads", () => {
  it("keeps profile pictures in a folder inside the user's own prefix", () => {
    expect(avatarPrefix(USER)).toBe(`uploads/${USER}/avatar/`);
  });

  it("holds a profile picture to 2 MB and anything else to the attachment limit", () => {
    expect(MAX_AVATAR_BYTES).toBe(2 * 1024 * 1024);
    expect(maxUploadBytes(`uploads/${USER}/avatar/me.png`, USER)).toBe(MAX_AVATAR_BYTES);
    expect(maxUploadBytes(`uploads/${USER}/map.png`, USER)).toBe(MAX_IMAGE_BYTES);
  });
});
