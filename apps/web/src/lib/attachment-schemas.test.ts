import { describe, it } from "node:test";
import { expect } from "expect";

import {
  attachHolderKindSchema,
  attachmentFileSchema,
  attachmentIdsSchema,
  attachmentTagsSchema,
  attachmentKindSchema,
  attachmentUrlSchema,
  idAttachmentSchema,
  idExternalSchema,
} from "./attachment-schemas";
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from "./image-uploads";

describe("attachmentFileSchema", () => {
  it("accepts a file's name, type and size, each optional", () => {
    expect(
      attachmentFileSchema.safeParse({
        fileName: "map.png",
        contentType: "image/png",
        byteSize: MAX_IMAGE_BYTES,
      }).success,
    ).toBe(true);
    expect(attachmentFileSchema.safeParse({}).success).toBe(true);
    expect(attachmentFileSchema.safeParse({ byteSize: 0 }).success).toBe(true);
  });

  it("refuses an over-long name or type, and a size that is negative, fractional or over the upload limit", () => {
    expect(attachmentFileSchema.safeParse({ fileName: "x".repeat(300) }).success).toBe(false);
    expect(attachmentFileSchema.safeParse({ contentType: "x".repeat(128) }).success).toBe(false);
    expect(attachmentFileSchema.safeParse({ byteSize: -1 }).success).toBe(false);
    expect(attachmentFileSchema.safeParse({ byteSize: 1.5 }).success).toBe(false);
    expect(attachmentFileSchema.safeParse({ byteSize: MAX_IMAGE_BYTES + 1 }).success).toBe(false);
  });

  it("takes a PDF up to its own, larger limit, and a picture only up to a picture's", () => {
    const pdf = { fileName: "rules.pdf", contentType: "application/pdf" };
    expect(attachmentFileSchema.safeParse({ ...pdf, byteSize: 36 * 1024 * 1024 }).success).toBe(
      true,
    );
    expect(attachmentFileSchema.safeParse({ ...pdf, byteSize: MAX_PDF_BYTES }).success).toBe(true);
    expect(attachmentFileSchema.safeParse({ ...pdf, byteSize: MAX_PDF_BYTES + 1 }).success).toBe(
      false,
    );
    expect(
      attachmentFileSchema.safeParse({
        fileName: "map.png",
        contentType: "image/png",
        byteSize: 12 * 1024 * 1024,
      }).success,
    ).toBe(false);

    const audio = { fileName: "rain.mp3", contentType: "audio/mpeg" };
    expect(attachmentFileSchema.safeParse({ ...audio, byteSize: 40 * 1024 * 1024 }).success).toBe(
      true,
    );
    expect(
      attachmentFileSchema.safeParse({
        fileName: "map.png",
        contentType: "image/png",
        byteSize: 11 * 1024 * 1024,
      }).success,
    ).toBe(false);
  });
});

describe("idAttachmentSchema and idExternalSchema", () => {
  it("accepts an id within int4 range, including negative seed ids", () => {
    expect(idAttachmentSchema.safeParse(42).success).toBe(true);
    expect(idExternalSchema.safeParse(-21).success).toBe(true);
  });

  it("refuses an id outside int4 range", () => {
    expect(idAttachmentSchema.safeParse(3e9).success).toBe(false);
    expect(idExternalSchema.safeParse(-3e9).success).toBe(false);
  });

  it("refuses a non-integer", () => {
    expect(idAttachmentSchema.safeParse(1.5).success).toBe(false);
  });
});

describe("attachmentKindSchema", () => {
  it("accepts the three known kinds", () => {
    expect(attachmentKindSchema.safeParse("STORY").success).toBe(true);
    expect(attachmentKindSchema.safeParse("STORY_SESSION").success).toBe(true);
    expect(attachmentKindSchema.safeParse("STORY_SCENE").success).toBe(true);
    expect(attachmentKindSchema.safeParse("ELEMENT").success).toBe(true);
  });

  it("refuses anything else", () => {
    expect(attachmentKindSchema.safeParse("SCENE").success).toBe(false);
    expect(attachmentKindSchema.safeParse("").success).toBe(false);
  });

  it("knows a story deck's card as well as a design's", () => {
    expect(attachmentKindSchema.safeParse("DECK_CARD").success).toBe(true);
    expect(attachmentKindSchema.safeParse("CARD_DESIGN").success).toBe(true);
  });
});

describe("attachHolderKindSchema", () => {
  it("takes a story deck's card as a holder", () => {
    expect(attachHolderKindSchema.safeParse("DECK_CARD").success).toBe(true);
  });

  it("refuses the story itself, which is no holder", () => {
    expect(attachHolderKindSchema.safeParse("STORY").success).toBe(false);
  });
});

describe("attachmentIdsSchema", () => {
  it("accepts an empty array and a handful of ids", () => {
    expect(attachmentIdsSchema.safeParse([]).success).toBe(true);
    expect(attachmentIdsSchema.safeParse([1, 2, 3]).success).toBe(true);
  });

  it("refuses more than 50 ids", () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    expect(attachmentIdsSchema.safeParse(ids).success).toBe(false);
  });

  it("refuses a non-integer element", () => {
    expect(attachmentIdsSchema.safeParse([1, 2.5]).success).toBe(false);
  });
});

describe("attachmentUrlSchema", () => {
  it("accepts an http or https url and trims it", () => {
    expect(attachmentUrlSchema.parse("  https://rpg.irun.games/images/x.jpg  ")).toBe(
      "https://rpg.irun.games/images/x.jpg",
    );
    expect(attachmentUrlSchema.safeParse("http://example.com/x.png").success).toBe(true);
  });

  it("refuses anything that is not a url", () => {
    expect(attachmentUrlSchema.safeParse("not a url").success).toBe(false);
    // No empty case, unlike the story field this rule came from: a story with
    // no picture now has no attachment row at all.
    expect(attachmentUrlSchema.safeParse("").success).toBe(false);
  });

  it("refuses a url that is not http(s)", () => {
    // The value lands inside a CSS url("…") on the story card, so a
    // javascript: or data: url must never reach the database.
    expect(attachmentUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);
    expect(attachmentUrlSchema.safeParse("data:text/plain,x").success).toBe(false);
  });
});

describe("attachmentTagsSchema", () => {
  it("trims, lower-cases and drops repeats", () => {
    expect(attachmentTagsSchema.parse([" Map", "map", "Handout "])).toEqual(["map", "handout"]);
  });

  it("refuses cover, an empty tag, a long one, and too many", () => {
    expect(attachmentTagsSchema.safeParse(["Cover"]).success).toBe(false);
    expect(attachmentTagsSchema.safeParse(["  "]).success).toBe(false);
    expect(attachmentTagsSchema.safeParse(["x".repeat(41)]).success).toBe(false);
    expect(
      attachmentTagsSchema.safeParse(Array.from({ length: 21 }, (_, i) => `t${i}`)).success,
    ).toBe(false);
  });
});
