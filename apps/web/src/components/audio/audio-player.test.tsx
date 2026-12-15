import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";

import type { PublicAudio } from "@/lib/audio";
import type { AudioTrack } from "@/lib/audio-engine";
import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";
import { pause, settle } from "@/test/act";
import {
  AudioPlayerProvider,
  useAudioPlayer,
  useTrackProgress,
  type AudioPlayer,
} from "./audio-player";

const HIDDEN_MUTED_KEY = "storyteller.audio.hiddenMuted";
const DEVICE_MUTED_KEY = "storyteller.audio.deviceMuted";

const url = (key: string) => `https://blob.test/${key}.mp3`;

/** A track playing from now on the real clock, unless `audio` says otherwise. */
function track(key: string, audio: Partial<PublicAudio> = {}, hidden = false): AudioTrack {
  return {
    key,
    hidden,
    audio: {
      url: url(key),
      mode: "BACKGROUND",
      startedAt: new Date().toISOString(),
      position: 0,
      loop: false,
      volume: 100,
      ...audio,
    },
  };
}

const paused = (key: string, hidden = false) => track(key, { startedAt: null }, hidden);

/**
 * Renders `hook` inside an AudioPlayerProvider holding `initial`; setTracks
 * hands the provider a new set, as a table does when a message arrives.
 */
function renderInPlayer<T>(
  hook: () => T,
  initial: AudioTrack[],
  { strict = false }: { strict?: boolean } = {},
) {
  let tracks = initial;
  function Wrapper({ children }: { children: ReactNode }) {
    const player = <AudioPlayerProvider tracks={tracks}>{children}</AudioPlayerProvider>;
    return strict ? <StrictMode>{player}</StrictMode> : player;
  }
  const view = renderHook(hook, { wrapper: Wrapper });
  return {
    ...view,
    setTracks(next: AudioTrack[]) {
      tracks = next;
      act(() => view.rerender());
    },
  };
}

const renderPlayer = (initial: AudioTrack[], options?: { strict?: boolean }) =>
  renderInPlayer(useAudioPlayer, initial, options);

/** The unlocking click, then every file reports its length. */
function unlockAndLoad(player: () => AudioPlayer, audio: InstalledFakeAudio, duration = 120) {
  act(() => player().unlock());
  act(() => audio.loadMetadata(duration));
}

describe("AudioPlayerProvider", () => {
  let audio: InstalledFakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  afterEach(() => {
    audio.restore();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it("is locked until the unlocking click", async () => {
    const view = renderPlayer([]);
    await settle();
    expect(view.result.current.locked).toBe(true);
    act(() => view.result.current.unlock());
    expect(view.result.current.locked).toBe(false);
  });

  it("plays the tracks it is given and stops the ones taken away", async () => {
    const view = renderPlayer([track("a")]);
    await settle();
    unlockAndLoad(() => view.result.current, audio);
    const element = audio.element(url("a"));
    expect(element.paused).toBe(false);

    view.setTracks([]);
    expect(element.paused).toBe(true);
  });

  it("plays after React's development double mount", async () => {
    const view = renderPlayer([track("a")], { strict: true });
    await settle();
    unlockAndLoad(() => view.result.current, audio);
    expect(audio.element(url("a")).paused).toBe(false);
  });

  it("stops everything when it unmounts", async () => {
    const view = renderPlayer([track("a")]);
    await settle();
    unlockAndLoad(() => view.result.current, audio);
    const element = audio.element(url("a"));
    view.unmount();
    expect(element.paused).toBe(true);
    expect(audio.context!.closed).toBe(true);
  });

  describe("hiddenPlaying", () => {
    it("is true only while a hidden track is playing", async () => {
      const view = renderPlayer([paused("h", true)]);
      await settle();
      unlockAndLoad(() => view.result.current, audio);
      expect(view.result.current.hiddenPlaying).toBe(false);

      view.setTracks([track("h", {}, true)]);
      act(() => audio.loadMetadata(120));
      expect(view.result.current.hiddenPlaying).toBe(true);

      view.setTracks([track("v")]);
      act(() => audio.loadMetadata(120));
      expect(view.result.current.hiddenPlaying).toBe(false);

      view.setTracks([track("h", {}, true)]);
      act(() => audio.loadMetadata(120));
      expect(view.result.current.hiddenPlaying).toBe(true);
      act(() => audio.element(url("h")).end());
      expect(view.result.current.hiddenPlaying).toBe(false);
    });
  });

  describe("playing", () => {
    it("is true while any track is playing, or waits on the unlocking click to", async () => {
      const view = renderPlayer([paused("v")]);
      await settle();
      expect(view.result.current.playing).toBe(false);

      // Locked: the track would be playing but for the click.
      view.setTracks([track("v")]);
      expect(view.result.current.playing).toBe(true);
      unlockAndLoad(() => view.result.current, audio);
      expect(view.result.current.playing).toBe(true);

      act(() => audio.element(url("v")).end());
      expect(view.result.current.playing).toBe(false);

      view.setTracks([track("h", {}, true)]);
      act(() => audio.loadMetadata(120));
      expect(view.result.current.playing).toBe(true);
    });
  });

  describe("mutes", () => {
    it("starts from the defaults on the server, without reading storage", () => {
      window.sessionStorage.setItem(HIDDEN_MUTED_KEY, "true");
      window.localStorage.setItem(DEVICE_MUTED_KEY, "true");
      function Probe() {
        const { locked, playing, hiddenMuted, deviceMuted } = useAudioPlayer();
        return (
          <span>{`locked:${locked} playing:${playing} hidden:${hiddenMuted} device:${deviceMuted}`}</span>
        );
      }
      const html = renderToString(
        <AudioPlayerProvider tracks={[track("a")]}>
          <Probe />
        </AudioPlayerProvider>,
      );
      expect(html).toContain("locked:true playing:false hidden:false device:false");
      expect(audio.elements).toHaveLength(0);
    });

    it("reads both mutes from storage once mounted", async () => {
      window.sessionStorage.setItem(HIDDEN_MUTED_KEY, "true");
      window.localStorage.setItem(DEVICE_MUTED_KEY, "true");
      const view = renderPlayer([track("a")]);
      await settle();
      expect(view.result.current.hiddenMuted).toBe(true);
      expect(view.result.current.deviceMuted).toBe(true);
      act(() => view.result.current.unlock());
      expect(audio.gain(url("a"))).toBe(0);
    });

    it("keeps the hidden mute for the session and the device mute in this browser", async () => {
      const view = renderPlayer([track("a", { volume: 50 }), track("h", { volume: 80 }, true)]);
      await settle();
      act(() => view.result.current.unlock());

      act(() => view.result.current.setHiddenMuted(true));
      expect(view.result.current.hiddenMuted).toBe(true);
      expect(window.sessionStorage.getItem(HIDDEN_MUTED_KEY)).toBe("true");
      expect(audio.gain(url("a"))).toBeCloseTo(0.5);
      expect(audio.gain(url("h"))).toBe(0);

      act(() => view.result.current.setDeviceMuted(true));
      expect(view.result.current.deviceMuted).toBe(true);
      expect(window.localStorage.getItem(DEVICE_MUTED_KEY)).toBe("true");
      expect(audio.gain(url("a"))).toBe(0);

      act(() => view.result.current.setDeviceMuted(false));
      act(() => view.result.current.setHiddenMuted(false));
      expect(window.localStorage.getItem(DEVICE_MUTED_KEY)).toBe("false");
      expect(window.sessionStorage.getItem(HIDDEN_MUTED_KEY)).toBe("false");
      expect(audio.gain(url("h"))).toBeCloseTo(0.8);
    });

    it("keeps working when the browser refuses storage", async () => {
      const refuse = () => {
        throw new Error("The operation is insecure.");
      };
      const getItem = mock.method(window.Storage.prototype, "getItem", refuse);
      const setItem = mock.method(window.Storage.prototype, "setItem", refuse);
      try {
        const view = renderPlayer([]);
        await settle();
        expect(view.result.current.hiddenMuted).toBe(false);
        act(() => view.result.current.setHiddenMuted(true));
        act(() => view.result.current.setDeviceMuted(true));
        expect(view.result.current.hiddenMuted).toBe(true);
        expect(view.result.current.deviceMuted).toBe(true);
      } finally {
        getItem.mock.restore();
        setItem.mock.restore();
      }
    });
  });

  describe("local volume", () => {
    it("is 1 until this device sets it, and scales the track's gain", async () => {
      const view = renderPlayer([track("a", { volume: 50 })]);
      await settle();
      act(() => view.result.current.unlock());
      expect(view.result.current.localVolume("a")).toBe(1);

      act(() => view.result.current.setLocalVolume("a", 0.4));
      expect(view.result.current.localVolume("a")).toBe(0.4);
      expect(view.result.current.localVolume("b")).toBe(1);
      expect(audio.gain(url("a"))).toBeCloseTo(0.2);
    });
  });
});

describe("useTrackProgress", () => {
  let audio: InstalledFakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  afterEach(() => {
    audio.restore();
  });

  const renderProgress = (key: string, initial: AudioTrack[]) =>
    renderInPlayer(() => ({ player: useAudioPlayer(), progress: useTrackProgress(key) }), initial);

  it("is null for a track the table does not have", async () => {
    const view = renderProgress("missing", [track("a")]);
    await settle();
    expect(view.result.current.progress).toBeNull();
  });

  it("is where a paused track was left", async () => {
    const view = renderProgress("a", [track("a", { startedAt: null, position: 30 })]);
    await settle();
    unlockAndLoad(() => view.result.current.player, audio);
    expect(view.result.current.progress).toEqual({ position: 30, duration: 120, playing: false });
  });

  it("follows a playing track about four times a second", async () => {
    const view = renderProgress("a", [track("a")]);
    await settle();
    unlockAndLoad(() => view.result.current.player, audio);
    expect(view.result.current.progress?.playing).toBe(true);

    // The real clock has moved a few milliseconds since the track's start.
    const startedAt = view.result.current.progress!.position;
    audio.element(url("a")).advance(2);
    await pause(300);
    expect(view.result.current.progress?.position).toBeCloseTo(startedAt + 2);
  });

  it("runs no timer while its track is not playing", async () => {
    const setInterval = mock.method(window, "setInterval");
    const clearInterval = mock.method(window, "clearInterval");
    try {
      const view = renderProgress("a", [paused("a")]);
      await settle();
      unlockAndLoad(() => view.result.current.player, audio);
      expect(setInterval.mock.callCount()).toBe(0);

      view.setTracks([track("a")]);
      expect(setInterval.mock.callCount()).toBe(1);

      view.setTracks([paused("a")]);
      expect(clearInterval.mock.callCount()).toBe(1);
    } finally {
      setInterval.mock.restore();
      clearInterval.mock.restore();
    }
  });
});
