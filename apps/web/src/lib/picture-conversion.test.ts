import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";

import { pictureForUpload, withExtension } from "./picture-conversion";

// jsdom has no canvas and no createImageBitmap, so the browser's half is
// stood in for here: a bitmap of a given size, a 2d context that hands back
// the pixels the test chose, and a toBlob that writes only the types the
// "browser" of the test can.
let writable: string[] = [];
let pixels: Uint8ClampedArray = new Uint8ClampedArray();
const drawn = mock.fn();
const closed = mock.fn();

const png = (name = "Map.PNG") => new File(["png bytes"], name, { type: "image/png" });

/** Four bytes a pixel; the alpha of each is what the tests vary. */
function pixelsWithAlpha(...alphas: number[]): Uint8ClampedArray {
  return new Uint8ClampedArray(alphas.flatMap((alpha) => [10, 20, 30, alpha]));
}

describe("pictureForUpload", () => {
  beforeEach(() => {
    writable = ["image/webp", "image/jpeg"];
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
        done(new Blob(["converted"], { type: writable.includes(type) ? type : "image/png" })),
    );
  });

  afterEach(() => {
    mock.restoreAll();
    Reflect.deleteProperty(globalThis, "createImageBitmap");
  });

  it("gives back the file itself for anything that is not a PNG", async () => {
    const jpeg = new File(["jpeg bytes"], "map.jpg", { type: "image/jpeg" });
    expect(await pictureForUpload(jpeg, false)).toBe(jpeg);
    expect(drawn.mock.callCount()).toBe(0);
  });

  it("gives back a PNG itself for a user whose PNGs are kept", async () => {
    const file = png();
    expect(await pictureForUpload(file, true)).toBe(file);
    expect(drawn.mock.callCount()).toBe(0);
  });

  it("gives a PNG back as a WebP named after it, and releases the bitmap", async () => {
    const converted = await pictureForUpload(png(), false);
    expect(converted.type).toBe("image/webp");
    expect(converted.name).toBe("Map.webp");
    expect(await converted.text()).toBe("converted");
    expect(closed.mock.callCount()).toBe(1);
  });

  it("keeps transparency as a WebP rather than looking for it", async () => {
    pixels = pixelsWithAlpha(255, 0);
    expect((await pictureForUpload(png(), false)).type).toBe("image/webp");
  });

  it("falls back to a JPEG where the browser cannot write a WebP and nothing is transparent", async () => {
    writable = ["image/jpeg"];
    const converted = await pictureForUpload(png("token.png"), false);
    expect(converted.type).toBe("image/jpeg");
    expect(converted.name).toBe("token.jpg");
  });

  it("refuses a transparent PNG where the browser cannot write a WebP", async () => {
    writable = ["image/jpeg"];
    pixels = pixelsWithAlpha(255, 254);
    await expect(pictureForUpload(png(), false)).rejects.toThrow();
  });

  it("refuses a PNG the browser can write as neither", async () => {
    writable = [];
    await expect(pictureForUpload(png(), false)).rejects.toThrow();
  });

  it("refuses a PNG that cannot be read", async () => {
    Object.assign(globalThis, {
      createImageBitmap: async () => {
        throw new Error("not a picture");
      },
    });
    await expect(pictureForUpload(png(), false)).rejects.toThrow();
  });
});

describe("withExtension", () => {
  it("replaces the last extension only, and adds one where there is none", () => {
    expect(withExtension("Map.PNG", "webp")).toBe("Map.webp");
    expect(withExtension("the.old.map.png", "webp")).toBe("the.old.map.webp");
    expect(withExtension("map", "webp")).toBe("map.webp");
  });
});
