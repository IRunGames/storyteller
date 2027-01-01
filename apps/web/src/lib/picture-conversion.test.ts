import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";

import type { PictureRule } from "./image-uploads";
import { PictureTooLargeError, pictureForUpload, withExtension } from "./picture-conversion";

// jsdom has no canvas and no createImageBitmap, so the browser's half is
// stood in for here: a bitmap of a given size, a 2d context that hands back
// the pixels the test chose, and a toBlob that writes only the types the
// "browser" of the test can.
let writable: string[] = [];
// How many bytes the "browser" writes for a converted picture.
let writtenBytes = 9;
// Small numbers in place of megabytes: a stored limit of 100 bytes, so a JPEG
// is converted from 81 bytes up.
const CONVERTS: PictureRule = { maxBytes: 100, maxPngBytes: 250, keepsPng: false };
const KEEPS: PictureRule = { ...CONVERTS, keepsPng: true };
let pixels: Uint8ClampedArray = new Uint8ClampedArray();
const drawn = mock.fn();
const closed = mock.fn();

const png = (name = "Map.PNG") => new File(["png bytes"], name, { type: "image/png" });
const jpeg = (bytes: number) =>
  new File([new Uint8Array(bytes)], "Photo.JPG", { type: "image/jpeg" });

/** Four bytes a pixel; the alpha of each is what the tests vary. */
function pixelsWithAlpha(...alphas: number[]): Uint8ClampedArray {
  return new Uint8ClampedArray(alphas.flatMap((alpha) => [10, 20, 30, alpha]));
}

describe("pictureForUpload", () => {
  beforeEach(() => {
    writable = ["image/webp", "image/jpeg"];
    writtenBytes = 9;
    pixels = pixelsWithAlpha(255, 255);
    drawn.mock.resetCalls();
    closed.mock.resetCalls();
    Object.assign(globalThis, {
      createImageBitmap: async () => ({ width: 2, height: 1, close: closed }),
    });
    mock.method(HTMLCanvasElement.prototype, "getContext", () => ({
      drawImage: drawn,
      getImageData: () => ({ data: pixels }),
    }));
    mock.method(
      HTMLCanvasElement.prototype,
      "toBlob",
      (done: (blob: Blob | null) => void, type: string) =>
        // A browser that cannot write the type asked for writes a PNG instead.
        done(
          new Blob([new Uint8Array(writtenBytes)], {
            type: writable.includes(type) ? type : "image/png",
          }),
        ),
    );
  });

  afterEach(() => {
    mock.restoreAll();
    Reflect.deleteProperty(globalThis, "createImageBitmap");
  });

  it("gives back the file itself for a WebP, a GIF and a JPEG well under the limit", async () => {
    const files = [
      new File(["webp bytes"], "map.webp", { type: "image/webp" }),
      new File(["gif bytes"], "map.gif", { type: "image/gif" }),
      jpeg(80),
    ];
    for (const file of files) expect(await pictureForUpload(file, CONVERTS)).toBe(file);
    expect(drawn.mock.callCount()).toBe(0);
  });

  it("gives a JPEG near the limit or a little over it back as a smaller WebP", async () => {
    writtenBytes = 40;
    for (const bytes of [81, 110]) {
      const converted = await pictureForUpload(jpeg(bytes), CONVERTS);
      expect(converted.type).toBe("image/webp");
      expect(converted.name).toBe("Photo.webp");
      expect(converted.size).toBe(40);
    }
  });

  it("keeps a JPEG within the limit when the WebP is no smaller or the browser cannot write one", async () => {
    const file = jpeg(90);
    writtenBytes = 90;
    expect(await pictureForUpload(file, CONVERTS)).toBe(file);
    writtenBytes = 40;
    writable = ["image/jpeg"];
    expect(await pictureForUpload(file, CONVERTS)).toBe(file);
    Object.assign(globalThis, {
      createImageBitmap: async () => {
        throw new Error("not a picture");
      },
    });
    expect(await pictureForUpload(file, CONVERTS)).toBe(file);
  });

  it("refuses a JPEG over the limit that is still over it as a WebP, or cannot be written as one", async () => {
    writtenBytes = 101;
    await expect(pictureForUpload(jpeg(110), CONVERTS)).rejects.toThrow(PictureTooLargeError);
    writtenBytes = 40;
    writable = ["image/jpeg"];
    await expect(pictureForUpload(jpeg(110), CONVERTS)).rejects.toThrow(PictureTooLargeError);
  });

  it("refuses a PNG that is still over the limit once converted", async () => {
    writtenBytes = 101;
    await expect(pictureForUpload(png(), CONVERTS)).rejects.toThrow(PictureTooLargeError);
  });

  it("refuses a file over the limit that is not converted at all", async () => {
    const webp = new File([new Uint8Array(101)], "map.webp", { type: "image/webp" });
    await expect(pictureForUpload(webp, CONVERTS)).rejects.toThrow(PictureTooLargeError);
  });

  it("gives back a PNG itself for a user whose PNGs are kept", async () => {
    const file = png();
    expect(await pictureForUpload(file, KEEPS)).toBe(file);
    expect(drawn.mock.callCount()).toBe(0);
  });

  it("gives a PNG back as a WebP named after it, and releases the bitmap", async () => {
    const converted = await pictureForUpload(png(), CONVERTS);
    expect(converted.type).toBe("image/webp");
    expect(converted.name).toBe("Map.webp");
    expect(converted.size).toBe(9);
    expect(closed.mock.callCount()).toBe(1);
  });

  it("keeps transparency as a WebP rather than looking for it", async () => {
    pixels = pixelsWithAlpha(255, 0);
    expect((await pictureForUpload(png(), CONVERTS)).type).toBe("image/webp");
  });

  it("falls back to a JPEG where the browser cannot write a WebP and nothing is transparent", async () => {
    writable = ["image/jpeg"];
    const converted = await pictureForUpload(png("token.png"), CONVERTS);
    expect(converted.type).toBe("image/jpeg");
    expect(converted.name).toBe("token.jpg");
  });

  it("refuses a transparent PNG where the browser cannot write a WebP", async () => {
    writable = ["image/jpeg"];
    pixels = pixelsWithAlpha(255, 254);
    await expect(pictureForUpload(png(), CONVERTS)).rejects.toThrow();
  });

  it("refuses a PNG the browser can write as neither", async () => {
    writable = [];
    await expect(pictureForUpload(png(), CONVERTS)).rejects.toThrow();
  });

  it("refuses a PNG that cannot be read", async () => {
    Object.assign(globalThis, {
      createImageBitmap: async () => {
        throw new Error("not a picture");
      },
    });
    await expect(pictureForUpload(png(), CONVERTS)).rejects.toThrow();
  });
});

describe("withExtension", () => {
  it("replaces the last extension only, and adds one where there is none", () => {
    expect(withExtension("Map.PNG", "webp")).toBe("Map.webp");
    expect(withExtension("the.old.map.png", "webp")).toBe("the.old.map.webp");
    expect(withExtension("map", "webp")).toBe("map.webp");
  });
});
