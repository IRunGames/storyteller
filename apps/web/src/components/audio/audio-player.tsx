"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AudioEngine, type AudioTrack, type TrackProgress } from "@/lib/audio-engine";

export type AudioPlayer = {
  /** True until the unlocking click, and again if the browser stops sound. */
  locked: boolean;
  /** Call from inside the click or key handler itself, not after an await. */
  unlock: () => void;
  /**
   * Whether any track is playing, or would be but for the unlocking click:
   * with `locked`, whether there is sound waiting on that click.
   */
  playing: boolean;
  /** Whether a hidden track is playing, or would be but for the unlocking click. */
  hiddenPlaying: boolean;
  hiddenMuted: boolean;
  setHiddenMuted: (muted: boolean) => void;
  deviceMuted: boolean;
  setDeviceMuted: (muted: boolean) => void;
  /** This device's own level for a track, 0..1; 1 until it is set. */
  localVolume: (key: string) => number;
  setLocalVolume: (key: string, level: number) => void;
  /**
   * Where a track is at this moment, read once, for a handler that has no
   * pill to follow it through (useTrackProgress); null for none.
   */
  progress: (key: string) => TrackProgress | null;
};

// The two mutes belong to the browser, not to the user's account, so they
// are kept in web storage rather than in the user's preferences: muting
// hidden audio lasts for this tab's session, and muting a run screen that
// shares a computer with a display table lasts in this browser alone.
const HIDDEN_MUTED_KEY = "storyteller.audio.hiddenMuted";
const DEVICE_MUTED_KEY = "storyteller.audio.deviceMuted";

/** How often a playing track's progress is read again. */
const PROGRESS_TICK_MS = 250;

const NO_VOLUMES: ReadonlyMap<string, number> = new Map();

type StorageName = "sessionStorage" | "localStorage";

// Reading window.localStorage itself throws where the browser blocks
// storage (Safari with all cookies blocked), as setItem does in a full or
// private store; the setting then lasts as long as the page.
function readFlag(storage: StorageName, key: string): boolean {
  try {
    return window[storage].getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeFlag(storage: StorageName, key: string, value: boolean) {
  try {
    window[storage].setItem(key, String(value));
  } catch {
    // Kept for this page only; see readFlag.
  }
}

const AudioEngineContext = createContext<AudioEngine | null>(null);

/**
 * The one player a table mounts, above its play space, so that sound goes on
 * when a pill unmounts (a view switch, a stack collapsing, an element being
 * hidden). `tracks` is every track that should exist at the table; the
 * engine plays, seeks and stops to match it on every change. Pills and cards
 * read and command it with useAudioPlayer and useTrackProgress.
 */
export function AudioPlayerProvider({
  tracks,
  children,
}: {
  tracks: AudioTrack[];
  children: ReactNode;
}) {
  // Made during render, on the server too: the engine touches nothing in the
  // browser until it is synced or unlocked, which only an effect or a click
  // does.
  const [engine] = useState(() => new AudioEngine());

  useEffect(() => () => engine.dispose(), [engine]);

  // Read after mount: the server has no storage, and a value read while
  // rendering would differ from the server's HTML. Whether before or after
  // the sync below does not matter: nothing sounds before the unlocking
  // click, which comes after both.
  useEffect(() => {
    if (readFlag("sessionStorage", HIDDEN_MUTED_KEY)) engine.setHiddenMuted(true);
    if (readFlag("localStorage", DEVICE_MUTED_KEY)) engine.setDeviceMuted(true);
  }, [engine]);

  useEffect(() => {
    engine.sync(tracks);
  }, [engine, tracks]);

  return <AudioEngineContext.Provider value={engine}>{children}</AudioEngineContext.Provider>;
}

function useEngine(hook: string): AudioEngine {
  const engine = useContext(AudioEngineContext);
  if (!engine) throw new Error(`${hook} needs an AudioPlayerProvider around the table.`);
  return engine;
}

/** The table's player, from the nearest AudioPlayerProvider. */
export function useAudioPlayer(): AudioPlayer {
  const engine = useEngine("useAudioPlayer");
  const locked = useSyncExternalStore(
    engine.subscribe,
    () => engine.locked,
    () => true,
  );
  const playing = useSyncExternalStore(
    engine.subscribe,
    () => engine.playing,
    () => false,
  );
  const hiddenPlaying = useSyncExternalStore(
    engine.subscribe,
    () => engine.hiddenPlaying,
    () => false,
  );
  const hiddenMuted = useSyncExternalStore(
    engine.subscribe,
    () => engine.hiddenMuted,
    () => false,
  );
  const deviceMuted = useSyncExternalStore(
    engine.subscribe,
    () => engine.deviceMuted,
    () => false,
  );
  const volumes = useSyncExternalStore(
    engine.subscribe,
    () => engine.localVolumes,
    () => NO_VOLUMES,
  );

  return useMemo(
    () => ({
      locked,
      unlock: () => {
        void engine.unlock();
      },
      playing,
      hiddenPlaying,
      hiddenMuted,
      setHiddenMuted: (muted: boolean) => {
        engine.setHiddenMuted(muted);
        writeFlag("sessionStorage", HIDDEN_MUTED_KEY, muted);
      },
      deviceMuted,
      setDeviceMuted: (muted: boolean) => {
        engine.setDeviceMuted(muted);
        writeFlag("localStorage", DEVICE_MUTED_KEY, muted);
      },
      localVolume: (key: string) => volumes.get(key) ?? 1,
      setLocalVolume: (key: string, level: number) => engine.setLocalVolume(key, level),
      progress: (key: string) => engine.progress(key),
    }),
    [engine, locked, playing, hiddenPlaying, hiddenMuted, deviceMuted, volumes],
  );
}

/**
 * One track's progress as a store useSyncExternalStore can read.
 * useSyncExternalStore wants the same object back until something changed,
 * but a playing track's position changes on every reading, so the reading
 * is taken on each engine notification and on each tick, and kept until it
 * differs. The tick runs only while the track plays.
 */
function trackProgressStore(engine: AudioEngine, key: string) {
  let snapshot = engine.progress(key);
  return {
    getSnapshot: () => snapshot,
    subscribe(onChange: () => void) {
      let timer: number | null = null;
      const refresh = () => {
        const next = engine.progress(key);
        if (
          next?.position !== snapshot?.position ||
          next?.duration !== snapshot?.duration ||
          next?.playing !== snapshot?.playing
        ) {
          snapshot = next;
          onChange();
        }
        if (next?.playing && timer === null) {
          timer = window.setInterval(refresh, PROGRESS_TICK_MS);
        } else if (!next?.playing && timer !== null) {
          window.clearInterval(timer);
          timer = null;
        }
      };
      const unsubscribe = engine.subscribe(refresh);
      refresh();
      return () => {
        unsubscribe();
        if (timer !== null) window.clearInterval(timer);
      };
    },
  };
}

const NO_PROGRESS = () => null;

/** Where a track is, read again about four times a second while it plays. Null for a track the table does not have. */
export function useTrackProgress(key: string): TrackProgress | null {
  const engine = useEngine("useTrackProgress");
  const store = useMemo(() => trackProgressStore(engine, key), [engine, key]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, NO_PROGRESS);
}
