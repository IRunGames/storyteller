import { describe, it } from "node:test";
import { expect } from "expect";

import { audioPositionAt, isAudioPath, isAudioType, readPlaybackInfo } from "./audio";

const at = (s: string) => Date.parse(s);
const DEFAULTS = { startedAt: null, position: 0, loop: false, volume: 100, forPlayers: true };

describe("audioPositionAt", () => {
  it("is paused where it was left", () =>
    expect(
      audioPositionAt(
        { startedAt: null, position: 12, loop: false },
        at("2026-01-01T00:01:00Z"),
        60,
      ),
    ).toEqual({ position: 12, playing: false }));
  it("advances from the start time", () =>
    expect(
      audioPositionAt(
        { startedAt: "2026-01-01T00:00:00Z", position: 5, loop: false },
        at("2026-01-01T00:00:10Z"),
        60,
      ),
    ).toEqual({ position: 15, playing: true }));
  it("has ended when past the length and not looping", () =>
    expect(
      audioPositionAt(
        { startedAt: "2026-01-01T00:00:00Z", position: 0, loop: false },
        at("2026-01-01T01:00:00Z"),
        60,
      ),
    ).toEqual({ position: 0, playing: false }));
  it("wraps when looping", () =>
    expect(
      audioPositionAt(
        { startedAt: "2026-01-01T00:00:00Z", position: 0, loop: true },
        at("2026-01-01T00:02:10Z"),
        60,
      ),
    ).toEqual({ position: 10, playing: true }));
  it("keeps playing while the length is unknown", () =>
    expect(
      audioPositionAt(
        { startedAt: "2026-01-01T00:00:00Z", position: 0, loop: false },
        at("2026-01-01T00:00:10Z"),
        null,
      ).playing,
    ).toBe(true));
  it("never reads a clock behind the start as negative", () =>
    expect(
      audioPositionAt(
        { startedAt: "2026-01-01T00:00:10Z", position: 3, loop: false },
        at("2026-01-01T00:00:00Z"),
        60,
      ).position,
    ).toBe(3));
});

describe("readPlaybackInfo", () => {
  it("reads null and anything that is not an object as the defaults", () => {
    expect(readPlaybackInfo(null)).toEqual(DEFAULTS);
    expect(readPlaybackInfo("junk")).toEqual(DEFAULTS);
    expect(readPlaybackInfo([1])).toEqual(DEFAULTS);
  });
  it("keeps the defaults for the keys a partial object leaves out", () => {
    expect(readPlaybackInfo({ loop: true })).toEqual({ ...DEFAULTS, loop: true });
  });
  it("defaults a bad value and keeps the valid ones beside it", () => {
    expect(readPlaybackInfo({ volume: 500, loop: true })).toEqual({ ...DEFAULTS, loop: true });
  });
});

describe("audio files", () => {
  it("knows an audio path by its extension in any case", () => {
    expect(isAudioPath("a/B.MP3")).toBe(true);
    expect(isAudioPath("a/b.ogg")).toBe(false);
  });
  it("knows an audio content type", () => {
    expect(isAudioType("audio/x-m4a")).toBe(true);
    expect(isAudioType(null)).toBe(false);
  });
});
