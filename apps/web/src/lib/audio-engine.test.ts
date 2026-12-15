import { describe, it } from "node:test";
import { expect } from "expect";

import type { PublicAudio } from "./audio";
import { AudioEngine, type AudioTrack } from "./audio-engine";
import { domError, fakeAudioEngine, secondsAgo } from "@/test/fake-audio";

const url = (key: string) => `https://blob.test/${key}.mp3`;

/** A track playing from the fake clock's start unless `audio` says otherwise. */
function track(key: string, audio: Partial<PublicAudio> = {}, hidden = false): AudioTrack {
  return {
    key,
    hidden,
    audio: {
      url: url(key),
      mode: "BACKGROUND",
      startedAt: secondsAgo(0),
      position: 0,
      loop: false,
      volume: 100,
      ...audio,
    },
  };
}

/** A harness whose engine has had its unlocking click, with the priming calls forgotten. */
async function unlocked() {
  const fake = fakeAudioEngine();
  await fake.engine.unlock();
  fake.forget();
  return fake;
}

/** Lets a settled play() promise's handlers run. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("AudioEngine", () => {
  it("can be made and asked about with no browser to hand", () => {
    const refuse = () => {
      throw new Error("touched the browser");
    };
    const engine = new AudioEngine({ createContext: refuse, createElement: refuse });
    engine.sync([]);
    expect(engine.locked).toBe(true);
    expect(engine.progress("a")).toBeNull();
    engine.dispose();
  });

  describe("unlocking", () => {
    it("plays nothing while locked, then starts each track where the clock has it", async () => {
      const fake = fakeAudioEngine();
      fake.engine.sync([track("a", { startedAt: secondsAgo(10), position: 5 })]);
      fake.loadMetadata(120);
      expect(fake.engine.locked).toBe(true);
      expect(fake.elements.flatMap((element) => element.calls)).not.toContain("play");

      fake.advance(2000);
      await fake.engine.unlock();
      const element = fake.element(url("a"));
      expect(fake.engine.locked).toBe(false);
      expect(element.paused).toBe(false);
      expect(element.currentTime).toBe(17);
    });

    it("starts a track whose length arrives after the click once it arrives", async () => {
      const fake = fakeAudioEngine();
      fake.engine.sync([track("a", { startedAt: secondsAgo(10), position: 5 })]);
      await fake.engine.unlock();
      expect(fake.element(url("a")).paused).toBe(true);

      fake.loadMetadata(120);
      expect(fake.element(url("a")).paused).toBe(false);
      expect(fake.element(url("a")).currentTime).toBe(15);
    });

    it("primes six elements and resumes the context inside the click", async () => {
      const fake = fakeAudioEngine();
      await fake.engine.unlock();
      expect(fake.elements).toHaveLength(6);
      for (const element of fake.elements) {
        expect(element.calls).toEqual(["play", "pause"]);
        expect(element.crossOrigin).toBe("anonymous");
        expect(element.preload).toBe("auto");
        const gain = fake.context!.gainOf(element);
        expect(gain?.connections).toEqual([fake.context!.destination]);
      }
      expect(fake.context!.resumeCount).toBe(1);
      expect(fake.context!.state).toBe("running");
    });

    it("tells its subscribers when it unlocks and when it locks again", async () => {
      const fake = fakeAudioEngine();
      let notified = 0;
      fake.engine.subscribe(() => (notified += 1));
      await fake.engine.unlock();
      expect(notified).toBeGreaterThan(0);

      notified = 0;
      fake.context!.setState("suspended");
      expect(fake.engine.locked).toBe(true);
      expect(notified).toBe(1);
    });

    it("locks again when play() is refused, and the next click starts the track", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      const element = fake.element(url("a"));
      element.playError = domError("NotAllowedError");
      let notified = 0;
      fake.engine.subscribe(() => (notified += 1));
      fake.loadMetadata(120);
      await flush();
      expect(fake.engine.locked).toBe(true);
      expect(notified).toBeGreaterThan(0);

      await fake.engine.unlock();
      expect(fake.engine.locked).toBe(false);
      expect(element.paused).toBe(false);
    });

    it("starts again, where the clock has it, a track the system paused", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      fake.context!.setState("suspended");
      element.paused = true;
      fake.advance(5000);

      await fake.engine.unlock();
      expect(element.paused).toBe(false);
      expect(element.currentTime).toBe(5);
    });

    it("leaves a playing track alone on a second click", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      element.forget();
      await fake.engine.unlock();
      expect(element.calls).toEqual([]);
    });
  });

  describe("sync", () => {
    it("seeks a track started 10 s ago at position 5 to 15", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { startedAt: secondsAgo(10), position: 5 })]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      expect(element.seeks).toEqual([15]);
      expect(element.paused).toBe(false);
      expect(fake.engine.progress("a")).toEqual({ position: 15, duration: 120, playing: true });
    });

    it("does not play a track that is not looping and is past its end", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { startedAt: secondsAgo(600) })]);
      fake.loadMetadata(60);
      expect(fake.element(url("a")).calls).not.toContain("play");
      expect(fake.engine.progress("a")).toEqual({ position: 0, duration: 60, playing: false });
    });

    it("wraps a looping track that is past its end", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { startedAt: secondsAgo(130), loop: true })]);
      fake.loadMetadata(60);
      const element = fake.element(url("a"));
      expect(element.loop).toBe(true);
      expect(element.seeks).toEqual([10]);
      expect(element.paused).toBe(false);
    });

    it("pauses a removed track's element and lets it go", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      fake.engine.sync([]);
      expect(element.paused).toBe(true);
      expect(element.calls).toContain("pause");
      expect(element.src).toBe("");
      expect(fake.engine.progress("a")).toBeNull();
    });

    it("neither pauses nor seeks a track hidden and shown again with the same start", async () => {
      const fake = await unlocked();
      const a = track("a", { startedAt: secondsAgo(10) });
      fake.engine.sync([a]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      element.forget();
      fake.advance(3000);
      fake.engine.sync([{ ...a, hidden: true }]);
      fake.engine.sync([{ ...a, hidden: false }]);
      expect(element.calls).toEqual([]);
      expect(element.seeks).toEqual([]);
      expect(element.paused).toBe(false);
    });

    // What a pill's notes changing does: the table rebuilds its tracks, each
    // a new object with the same values, and syncs them.
    it("neither pauses nor seeks a background track synced again with the same values", async () => {
      const fake = await unlocked();
      const playing = { startedAt: secondsAgo(10), position: 5, loop: true, volume: 70 };
      const paused = { startedAt: null, position: 30 };
      fake.engine.sync([track("a", playing), track("b", paused)]);
      fake.loadMetadata(120);
      fake.forget();
      fake.advance(2000);

      fake.engine.sync([track("a", playing), track("b", paused)]);
      for (const key of ["a", "b"]) {
        const element = fake.element(url(key));
        expect(element.calls).toEqual([]);
        expect(element.seeks).toEqual([]);
      }
      expect(fake.element(url("a")).paused).toBe(false);
      expect(fake.engine.progress("b")).toEqual({ position: 30, duration: 120, playing: false });
    });

    it("seeks again when the start or the position changes", async () => {
      const fake = await unlocked();
      const a = track("a", { startedAt: secondsAgo(10) });
      fake.engine.sync([a]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      element.forget();
      fake.engine.sync([track("a", { startedAt: secondsAgo(0), position: 42 })]);
      expect(element.seeks).toEqual([42]);
      expect(element.paused).toBe(false);
    });

    it("seeks a track that has drifted more than a second, and leaves one within it", async () => {
      const fake = await unlocked();
      const a = track("a");
      fake.engine.sync([a]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      element.forget();
      fake.advance(10_000);

      element.advance(0.5);
      fake.engine.sync([a]);
      expect(element.seeks).toEqual([]);

      element.advance(1);
      fake.engine.sync([a]);
      expect(element.seeks).toEqual([10]);
    });

    it("changes loop and volume in place", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      element.forget();
      fake.engine.sync([track("a", { loop: true, volume: 40 })]);
      expect(element.loop).toBe(true);
      expect(fake.gain(url("a"))).toBeCloseTo(0.4);
      expect(element.calls).toEqual([]);
      expect(element.seeks).toEqual([]);
    });

    it("loads the new file when a track's address changes", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      fake.engine.sync([track("a", { url: url("b") })]);
      expect(element.src).toBe(url("b"));
      fake.loadMetadata(90);
      expect(element.paused).toBe(false);
      expect(fake.engine.progress("a")?.duration).toBe(90);
    });

    it("stops the oldest track that is not looping for a seventh", async () => {
      const fake = await unlocked();
      const keys = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
      fake.engine.sync(keys.map((key, i) => track(key, { loop: i !== 0 })));
      fake.loadMetadata(120);
      expect(fake.engine.progress("t1")?.playing).toBe(false);
      expect(() => fake.element(url("t1"))).toThrow();
      expect(fake.element(url("t7")).paused).toBe(false);
      for (const key of keys.slice(1)) expect(fake.engine.progress(key)?.playing).toBe(true);
    });

    it("plays no seventh track when all six are looping", async () => {
      const fake = await unlocked();
      const keys = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
      fake.engine.sync(keys.map((key) => track(key, { loop: true })));
      fake.loadMetadata(120);
      expect(fake.engine.progress("t7")?.playing).toBe(false);
      expect(() => fake.element(url("t7"))).toThrow();
      for (const key of keys.slice(0, 6)) expect(fake.engine.progress(key)?.playing).toBe(true);
    });
  });

  describe("a paused track", () => {
    it("sits where it was left, held to its length", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { startedAt: null, position: 200 })]);
      fake.loadMetadata(120);
      expect(fake.engine.progress("a")).toEqual({ position: 120, duration: 120, playing: false });
      expect(fake.element(url("a")).seeks).toEqual([120]);
      expect(fake.element(url("a")).calls).not.toContain("play");
    });

    it("wraps when looping", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { startedAt: null, position: 200, loop: true })]);
      fake.loadMetadata(120);
      expect(fake.engine.progress("a")).toEqual({ position: 80, duration: 120, playing: false });
    });

    it("pauses its element when the table pauses it", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      fake.advance(5000);
      fake.engine.sync([track("a", { startedAt: null, position: 5 })]);
      expect(fake.element(url("a")).paused).toBe(true);
      expect(fake.engine.progress("a")).toEqual({ position: 5, duration: 120, playing: false });
    });
  });

  describe("progress", () => {
    it("moves with the clock while the engine is locked", () => {
      const fake = fakeAudioEngine();
      fake.engine.sync([track("a", { position: 5 })]);
      expect(fake.engine.progress("a")).toEqual({ position: 5, duration: null, playing: true });
      fake.loadMetadata(120);
      fake.advance(3000);
      expect(fake.engine.progress("a")).toEqual({ position: 8, duration: 120, playing: true });
    });

    it("follows the element while it plays", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.loadMetadata(120);
      fake.advance(4000);
      expect(fake.engine.progress("a")).toEqual({ position: 4, duration: 120, playing: true });
    });
  });

  describe("an ended or broken track", () => {
    it("reads as stopped when its element ends, and the same start does not restart it", async () => {
      const fake = await unlocked();
      const a = track("a");
      fake.engine.sync([a]);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      let notified = 0;
      fake.engine.subscribe(() => (notified += 1));
      element.end();
      expect(notified).toBe(1);
      expect(fake.engine.progress("a")?.playing).toBe(false);

      element.forget();
      fake.engine.sync([a]);
      expect(element.calls).not.toContain("play");

      fake.engine.sync([track("a", { startedAt: secondsAgo(0), position: 1 })]);
      expect(element.paused).toBe(false);
    });

    it("stops only the track whose file fails, and syncs on without throwing", async () => {
      const fake = await unlocked();
      const tracks = [track("a"), track("b")];
      fake.engine.sync(tracks);
      fake.loadMetadata(120);
      const element = fake.element(url("a"));
      let notified = 0;
      fake.engine.subscribe(() => (notified += 1));
      element.fail();
      expect(notified).toBe(1);
      expect(fake.engine.progress("a")?.playing).toBe(false);
      expect(fake.engine.progress("b")?.playing).toBe(true);

      element.forget();
      expect(() => fake.engine.sync(tracks)).not.toThrow();
      expect(element.calls).not.toContain("play");
      expect(fake.element(url("b")).paused).toBe(false);
    });

    it("fetches a failed file afresh when the table starts its track again", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.element(url("a")).fail();
      expect(() => fake.element(url("a"))).toThrow();

      fake.engine.sync([track("a", { startedAt: secondsAgo(0), position: 3 })]);
      fake.loadMetadata(120);
      expect(fake.element(url("a")).paused).toBe(false);
      expect(fake.engine.progress("a")).toEqual({ position: 3, duration: 120, playing: true });
    });

    it("stops a track whose play() fails for any reason but the browser's lock", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a")]);
      fake.element(url("a")).playError = domError("NotSupportedError");
      fake.loadMetadata(120);
      await flush();
      expect(fake.engine.locked).toBe(false);
      expect(fake.engine.progress("a")?.playing).toBe(false);
    });
  });

  describe("loudness", () => {
    it("is the table's volume times this device's own", async () => {
      const fake = await unlocked();
      fake.engine.setLocalVolume("b", 0.5);
      fake.engine.sync([track("a", { volume: 50 }), track("b", { volume: 80 })]);
      expect(fake.gain(url("a"))).toBeCloseTo(0.5);
      expect(fake.gain(url("b"))).toBeCloseTo(0.4);
      fake.engine.setLocalVolume("a", 0.5);
      expect(fake.gain(url("a"))).toBeCloseTo(0.25);
      expect(fake.engine.localVolumes.get("a")).toBe(0.5);
    });

    it("is set on the gain when the click routes the elements", async () => {
      const fake = fakeAudioEngine();
      fake.engine.sync([track("a", { volume: 50 })]);
      fake.engine.setLocalVolume("a", 0.5);
      await fake.engine.unlock();
      expect(fake.gain(url("a"))).toBeCloseTo(0.25);
      expect(fake.element(url("a")).volume).toBe(1);
    });

    it("mutes only the hidden tracks, or every track on this device", async () => {
      const fake = await unlocked();
      fake.engine.sync([track("a", { volume: 50 }), track("b", { volume: 80 }, true)]);
      fake.engine.setHiddenMuted(true);
      expect(fake.engine.hiddenMuted).toBe(true);
      expect(fake.gain(url("a"))).toBeCloseTo(0.5);
      expect(fake.gain(url("b"))).toBe(0);

      fake.engine.setDeviceMuted(true);
      expect(fake.engine.deviceMuted).toBe(true);
      expect(fake.gain(url("a"))).toBe(0);
      expect(fake.gain(url("b"))).toBe(0);

      fake.engine.setDeviceMuted(false);
      fake.engine.setHiddenMuted(false);
      expect(fake.gain(url("a"))).toBeCloseTo(0.5);
      expect(fake.gain(url("b"))).toBeCloseTo(0.8);
    });

    it("mutes a track that becomes hidden while hidden tracks are muted", async () => {
      const fake = await unlocked();
      fake.engine.setHiddenMuted(true);
      const a = track("a");
      fake.engine.sync([a]);
      expect(fake.gain(url("a"))).toBe(1);
      fake.engine.sync([{ ...a, hidden: true }]);
      expect(fake.gain(url("a"))).toBe(0);
    });
  });

  it("stops everything and lets the context go when disposed", async () => {
    const fake = await unlocked();
    fake.engine.sync([track("a")]);
    fake.loadMetadata(120);
    const element = fake.element(url("a"));
    const context = fake.context!;
    fake.engine.dispose();
    expect(element.paused).toBe(true);
    expect(context.closed).toBe(true);
    expect(fake.engine.locked).toBe(true);
    expect(fake.engine.progress("a")).toBeNull();
  });
});
