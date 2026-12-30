import { describe, it } from "node:test";
import { expect } from "expect";

import { ALLOWED_AUDIO_TYPES } from "./audio";
import { bytesMatchType } from "./file-signatures";
import { ALLOWED_IMAGE_TYPES } from "./image-uploads";

const bytes = (...parts: (string | number)[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "number" ? [part] : [...part].map((char) => char.charCodeAt(0)),
    ),
  );

const FILES: Record<string, Uint8Array> = {
  "image/png": bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0),
  "image/jpeg": bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, "JFIF", 0, 1),
  "image/gif": bytes("GIF89a", 1, 0, 1, 0, 0, 0),
  "image/webp": bytes("RIFF", 0x24, 0, 0, 0, "WEBP"),
  "application/pdf": bytes("%PDF-1.7", 0x0a, 0x25, 0xe2, 0xe3),
  "audio/mpeg": bytes("ID3", 4, 0, 0, 0, 0, 0, 0, 0, 0),
  "audio/mp4": bytes(0, 0, 0, 0x20, "ftypM4A "),
  "audio/x-m4a": bytes(0, 0, 0, 0x20, "ftypM4A "),
  "audio/wav": bytes("RIFF", 0x24, 0, 0, 0, "WAVE"),
  "audio/x-wav": bytes("RIFF", 0x24, 0, 0, 0, "WAVE"),
};

describe("a file's first bytes against its declared type", () => {
  it("knows every type an upload may be", () => {
    for (const type of [...ALLOWED_IMAGE_TYPES, ...ALLOWED_AUDIO_TYPES, "application/pdf"]) {
      expect([type, FILES[type] && bytesMatchType(FILES[type], type)]).toEqual([type, true]);
    }
  });

  it("takes an MP3 that opens with a frame and no tag", () => {
    expect(
      bytesMatchType(bytes(0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0), "audio/mpeg"),
    ).toBe(true);
  });

  it("refuses a file of one kind declared as another, and a type it does not know", () => {
    const page = bytes("<!doctype html><script>");

    for (const type of Object.keys(FILES))
      expect([type, bytesMatchType(page, type)]).toEqual([type, false]);
    // A WAV and a WebP open alike and are told apart further in.
    expect(bytesMatchType(FILES["audio/wav"], "image/webp")).toBe(false);
    expect(bytesMatchType(FILES["image/png"], "image/jpeg")).toBe(false);
    expect(bytesMatchType(FILES["image/png"], "text/html")).toBe(false);
    expect(bytesMatchType(bytes(0x89, "PN"), "image/png")).toBe(false);
  });
});
