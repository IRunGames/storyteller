import { audioPositionAt, type PublicAudio } from "./audio";

/** One track that should exist at this table: an audio link's playback, by its key. */
export type AudioTrack = { key: string; audio: PublicAudio; hidden: boolean };

/** Where a track is, in seconds. duration is null until the file's length is known. */
export type TrackProgress = { position: number; duration: number | null; playing: boolean };

export type AudioEngineDeps = {
  /** Null where the browser has no Web Audio; loudness then goes on the element. */
  createContext?: () => AudioContext | null;
  createElement?: () => HTMLAudioElement;
  now?: () => number;
};

/**
 * How many elements the engine keeps. Each is primed inside the unlocking
 * click, so this is also how many tracks can sound at once.
 */
const POOL_SIZE = 6;

/** How far a playing element may wander from the table's clock before it is put back. */
const DRIFT_SECONDS = 1;

/**
 * paused: the table has it paused. waiting: it should be sounding and waits
 * for the unlocking click or its file's length. playing: its element was
 * told to play. stopped: it ended, its file failed, or it lost or never got
 * an element; it stays silent until the table starts it afresh (a new
 * startedAt/position pair or a new file).
 */
type Status = "paused" | "waiting" | "playing" | "stopped";

type Slot = {
  element: HTMLAudioElement;
  gain: GainNode | null;
  track: TrackState | null;
};

type TrackState = {
  key: string;
  audio: PublicAudio;
  hidden: boolean;
  status: Status;
  slot: Slot | null;
  /** The file's length in seconds, kept when the track gives up its element. */
  duration: number | null;
  /** Whether the element holding it has read the length of this track's file. */
  ready: boolean;
  /** When it last started, for choosing the oldest track to stop. */
  order: number;
  /** Which play() call is the latest, so a refusal of an older one is ignored. */
  attempt: number;
};

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

function browserContext(): AudioContext | null {
  // Safari before 14.1 has only the prefixed constructor.
  const Context = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
  return Context ? new Context() : null;
}

function browserElement(): HTMLAudioElement {
  return new window.Audio();
}

/** A paused track's position, which the server may have left past the end of a file it never measured. */
function pausedPosition(audio: PublicAudio, duration: number | null): number {
  if (duration === null || duration <= 0) return audio.position;
  return audio.loop ? audio.position % duration : Math.min(audio.position, duration);
}

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
}

/**
 * Plays a table's audio in the browser, with no React in it:
 * AudioPlayerProvider (components/audio/audio-player.tsx) owns one and hands
 * it the tracks that should exist on every change.
 *
 * Built for iPhone and iPad Safari, which ignores `volume` on a media
 * element and refuses to start one outside a click unless that element was
 * played inside one before. So every element is routed through one
 * AudioContext, element → source → gain → speakers, and loudness is only
 * ever set on its gain; and a fixed pool of elements is played and paused
 * inside the unlocking click, so a sound that arrives later can start on
 * one of them without another click. None of this is verified on a device
 * by the tests, which run on the fakes in test/fake-audio.ts.
 *
 * Nothing touches the browser until a method needs it (the pool on the
 * first sync with tracks or on unlock, the context on unlock), so it can be
 * made during server rendering.
 */
export class AudioEngine {
  private readonly createContext: () => AudioContext | null;
  private readonly createElement: () => HTMLAudioElement;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly tracks = new Map<string, TrackState>();
  private pool: Slot[] = [];
  private context: AudioContext | null = null;
  /** Set once the browser turned out to have no Web Audio. */
  private webAudioMissing = false;
  private isLocked = true;
  private isHiddenMuted = false;
  private isDeviceMuted = false;
  private volumes: ReadonlyMap<string, number> = new Map();
  private started = 0;

  constructor(deps: AudioEngineDeps = {}) {
    this.createContext = deps.createContext ?? browserContext;
    this.createElement = deps.createElement ?? browserElement;
    this.now = deps.now ?? Date.now;
  }

  /** True until unlock() has run inside a user gesture, and again if the browser refuses to play. */
  get locked(): boolean {
    return this.isLocked;
  }

  get hiddenMuted(): boolean {
    return this.isHiddenMuted;
  }

  get deviceMuted(): boolean {
    return this.isDeviceMuted;
  }

  /** Whether any track is playing, or would be but for the unlocking click. */
  get playing(): boolean {
    for (const track of this.tracks.values()) {
      if (this.progress(track.key)?.playing) return true;
    }
    return false;
  }

  /** Whether a hidden track is playing, or would be but for the unlocking click. */
  get hiddenPlaying(): boolean {
    for (const track of this.tracks.values()) {
      if (track.hidden && this.progress(track.key)?.playing) return true;
    }
    return false;
  }

  /**
   * This device's own level for each key that has one, 0..1. A new map on
   * every change, so a reader can tell it changed by its identity.
   */
  get localVolumes(): ReadonlyMap<string, number> {
    return this.volumes;
  }

  /**
   * Call from inside a click or key handler, synchronously: everything that
   * needs the gesture (making and resuming the context, playing each
   * element) happens before this returns. The promise settles when the
   * context has resumed.
   */
  unlock(): Promise<void> {
    this.ensurePool();
    const context = this.ensureContext();
    const resumed = context && context.state !== "running" ? context.resume() : null;
    this.isLocked = false;
    for (const slot of this.pool) {
      const track = slot.track;
      if (track?.status === "playing") {
        if (!slot.element.paused) continue;
        // Paused by the system rather than by the table (iOS does this to
        // a page sent to the background): started again where the clock has it.
        track.status = "waiting";
      }
      if (track && this.begin(track)) continue;
      // play() then pause() in the same click is what lets iOS play this
      // element later without one. The promise rejects with AbortError
      // because of the pause, which is expected.
      slot.element.play()?.catch(() => {});
      slot.element.pause();
    }
    this.notify();
    if (!resumed) return Promise.resolve();
    return resumed.then(
      () => {},
      () => this.setLocked(true),
    );
  }

  /** The full set of tracks that should exist. Anything else is stopped and its element freed. */
  sync(tracks: AudioTrack[]): void {
    if (tracks.length === 0 && this.tracks.size === 0) return;
    this.ensurePool();
    const wanted = new Map(tracks.map((track) => [track.key, track]));
    // Removed first, so a new track can take the element one leaves.
    for (const track of [...this.tracks.values()]) {
      if (!wanted.has(track.key)) this.remove(track);
    }
    for (const next of wanted.values()) {
      const track = this.tracks.get(next.key);
      if (track) this.update(track, next);
      else this.add(next);
    }
    this.notify();
  }

  /** This device's own level for one track, 0..1, multiplied with the table's volume. */
  setLocalVolume(key: string, level: number): void {
    const volumes = new Map(this.volumes);
    volumes.set(key, Math.min(1, Math.max(0, level)));
    this.volumes = volumes;
    const track = this.tracks.get(key);
    if (track) this.applyGain(track);
    this.notify();
  }

  setHiddenMuted(muted: boolean): void {
    if (this.isHiddenMuted === muted) return;
    this.isHiddenMuted = muted;
    this.applyGains();
    this.notify();
  }

  setDeviceMuted(muted: boolean): void {
    if (this.isDeviceMuted === muted) return;
    this.isDeviceMuted = muted;
    this.applyGains();
    this.notify();
  }

  /**
   * Where a track is. While it waits (for the unlocking click, or its file's
   * length) the table's clock says where it is, so a progress bar moves
   * before anything sounds; once it plays, its element does.
   */
  progress(key: string): TrackProgress | null {
    const track = this.tracks.get(key);
    if (!track) return null;
    const { audio, duration } = track;
    switch (track.status) {
      case "paused":
        return { position: pausedPosition(audio, duration), duration, playing: false };
      case "playing":
        return { position: track.slot!.element.currentTime, duration, playing: true };
      case "waiting": {
        const at = audioPositionAt(audio, this.now(), duration);
        return { position: at.position, duration, playing: at.playing };
      }
      case "stopped":
        return { position: 0, duration, playing: false };
    }
  }

  /**
   * Called on a lock change, a track starting, stopping or ending, a file's
   * length arriving, and a change to the mutes or local volumes. An arrow
   * property, so it can be handed to useSyncExternalStore as it is.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Stops every track and lets the context and the elements go. A later
   * sync starts afresh with new ones, locked again: React's development
   * double mount disposes the engine and then syncs it once more. The mutes
   * and local volumes are this device's settings and are kept.
   */
  dispose(): void {
    for (const slot of this.pool) {
      slot.track = null;
      slot.element.pause();
      this.release(slot.element);
    }
    this.pool = [];
    this.tracks.clear();
    if (this.context) {
      this.context.removeEventListener("statechange", this.onContextState);
      this.context.close().catch(() => {});
      this.context = null;
    }
    this.isLocked = true;
    this.notify();
  }

  private notify() {
    for (const listener of [...this.listeners]) listener();
  }

  private setLocked(locked: boolean) {
    if (this.isLocked === locked) return;
    this.isLocked = locked;
    this.notify();
  }

  private ensurePool() {
    if (this.pool.length > 0) return;
    for (let i = 0; i < POOL_SIZE; i++) {
      const element = this.createElement();
      // Set before any src: Web Audio hears silence from a file fetched
      // without CORS, and the attribute only applies to the next load.
      element.crossOrigin = "anonymous";
      element.preload = "auto";
      const slot: Slot = { element, gain: null, track: null };
      element.addEventListener("loadedmetadata", () => this.onMetadata(slot));
      element.addEventListener("ended", () => this.onEnded(slot));
      element.addEventListener("error", () => this.onError(slot));
      this.pool.push(slot);
    }
    if (this.context) for (const slot of this.pool) this.route(slot, this.context);
  }

  /**
   * Made inside the unlocking click rather than on mount: a context made
   * outside one starts suspended, and Chrome warns about it on every page.
   */
  private ensureContext(): AudioContext | null {
    if (this.context || this.webAudioMissing) return this.context;
    const context = this.createContext();
    if (!context) {
      this.webAudioMissing = true;
      this.applyGains();
      return null;
    }
    this.context = context;
    context.addEventListener("statechange", this.onContextState);
    for (const slot of this.pool) this.route(slot, context);
    return context;
  }

  private route(slot: Slot, context: AudioContext) {
    const source = context.createMediaElementSource(slot.element);
    const gain = context.createGain();
    source.connect(gain);
    gain.connect(context.destination);
    slot.gain = gain;
    if (slot.track) this.applyGain(slot.track);
  }

  /**
   * iOS suspends the context when the page goes to the background and may
   * need another click to resume it; until then nothing sounds, so the
   * table shows the unlocking control again. "interrupted" (a call coming
   * in) ends by itself and is left alone.
   */
  private onContextState = () => {
    if (this.context?.state === "suspended") this.setLocked(true);
  };

  private add(next: AudioTrack) {
    const track: TrackState = {
      key: next.key,
      audio: next.audio,
      hidden: next.hidden,
      status: "paused",
      slot: null,
      duration: null,
      ready: false,
      order: 0,
      attempt: 0,
    };
    this.tracks.set(track.key, track);
    this.start(track);
  }

  private update(track: TrackState, next: AudioTrack) {
    const previous = track.audio;
    track.audio = next.audio;
    track.hidden = next.hidden;
    const restarted =
      previous.startedAt !== next.audio.startedAt || previous.position !== next.audio.position;
    if (previous.url !== next.audio.url) {
      track.duration = null;
      if (track.slot) this.load(track, track.slot);
      this.start(track);
      return;
    }
    if (track.slot) track.slot.element.loop = next.audio.loop;
    this.applyGain(track);
    if (restarted) this.start(track);
    else if (track.status === "playing") this.correctDrift(track);
  }

  private remove(track: TrackState) {
    this.tracks.delete(track.key);
    const slot = track.slot;
    if (!slot) return;
    slot.track = null;
    track.slot = null;
    slot.element.pause();
    this.release(slot.element);
  }

  /** Stops fetching the file, so a freed element does not keep downloading it. */
  private release(element: HTMLAudioElement) {
    element.removeAttribute("src");
    element.load();
  }

  /** Puts a track where the table has just said it is: paused, ended, or to be played. */
  private start(track: TrackState) {
    track.order = ++this.started;
    if (track.audio.startedAt === null) {
      track.status = "paused";
      const slot = track.slot ?? this.freeSlot();
      if (slot && !track.slot) this.place(track, slot);
      if (track.slot) {
        track.slot.element.pause();
        if (track.ready)
          track.slot.element.currentTime = pausedPosition(track.audio, track.duration);
      }
      return;
    }
    if (!audioPositionAt(track.audio, this.now(), track.duration).playing) {
      this.stop(track);
      return;
    }
    track.status = "waiting";
    if (!track.slot) {
      const slot = this.slotToSound();
      if (!slot) {
        track.status = "stopped";
        return;
      }
      this.place(track, slot);
    }
    this.begin(track);
  }

  /**
   * A waiting track starts sounding once the engine is unlocked and the
   * file's length is known. Answers whether it called play().
   */
  private begin(track: TrackState): boolean {
    const slot = track.slot;
    if (track.status !== "waiting" || !slot || this.isLocked || !track.ready) return false;
    const at = audioPositionAt(track.audio, this.now(), track.duration);
    if (!at.playing) {
      this.stop(track);
      return false;
    }
    slot.element.currentTime = at.position;
    track.status = "playing";
    const attempt = ++track.attempt;
    try {
      slot.element.play()?.catch((error: unknown) => this.onRefused(track, attempt, error));
    } catch (error) {
      this.onRefused(track, attempt, error);
    }
    return true;
  }

  private onRefused(track: TrackState, attempt: number, error: unknown) {
    if (track.attempt !== attempt || track.status !== "playing") return;
    const name = errorName(error);
    // A pause or a new file interrupted it; whatever did that set the state.
    if (name === "AbortError") return;
    if (name === "NotAllowedError") {
      // The browser wants a click first. The track waits for it, and the
      // table shows the unlocking control again.
      track.status = "waiting";
      this.setLocked(true);
      return;
    }
    track.status = "stopped";
    this.notify();
  }

  private stop(track: TrackState) {
    track.status = "stopped";
    track.slot?.element.pause();
  }

  private correctDrift(track: TrackState) {
    const element = track.slot!.element;
    const at = audioPositionAt(track.audio, this.now(), track.duration);
    // Past its end by the clock, the element ends it with an ended event.
    if (!at.playing) return;
    let drift = Math.abs(element.currentTime - at.position);
    // A looping track just past the end by one reading and just short of it
    // by the other is in step.
    if (track.audio.loop && track.duration) drift = Math.min(drift, track.duration - drift);
    if (drift > DRIFT_SECONDS) element.currentTime = at.position;
  }

  private freeSlot(): Slot | null {
    return this.pool.find((slot) => slot.track === null) ?? null;
  }

  /**
   * The element for a track that should sound: a free one, else the oldest
   * held by a track that is silent anyway, else the oldest held by a
   * sounding track that is not looping (which stops). A looping track is
   * background that is meant to go on; when all six are looping the new
   * track does not play.
   */
  private slotToSound(): Slot | null {
    const free = this.freeSlot();
    if (free) return free;
    const held = this.pool.filter((slot) => slot.track !== null);
    const oldest = (slots: Slot[]) =>
      slots.reduce<Slot | null>(
        (best, slot) => (best === null || slot.track!.order < best.track!.order ? slot : best),
        null,
      );
    const silent = oldest(held.filter((slot) => !this.sounding(slot.track!)));
    if (silent) return silent;
    return oldest(held.filter((slot) => !slot.track!.audio.loop));
  }

  private sounding(track: TrackState) {
    return track.status === "waiting" || track.status === "playing";
  }

  private place(track: TrackState, slot: Slot) {
    const previous = slot.track;
    if (previous) {
      previous.slot = null;
      if (this.sounding(previous)) previous.status = "stopped";
    }
    slot.track = track;
    track.slot = slot;
    this.load(track, slot);
  }

  private load(track: TrackState, slot: Slot) {
    const element = slot.element;
    element.pause();
    element.src = track.audio.url;
    element.loop = track.audio.loop;
    track.ready = false;
    this.applyGain(track);
  }

  private onMetadata(slot: Slot) {
    const track = slot.track;
    if (!track) return;
    const duration = slot.element.duration;
    // A stream reports Infinity, which is no length to wrap or end at.
    track.duration = Number.isFinite(duration) && duration > 0 ? duration : null;
    track.ready = true;
    if (track.status === "paused") {
      slot.element.currentTime = pausedPosition(track.audio, track.duration);
    } else {
      this.begin(track);
    }
    this.notify();
  }

  /** Fired only when not looping: the track stays silent until the table starts it again. */
  private onEnded(slot: Slot) {
    const track = slot.track;
    if (!track || !this.sounding(track)) return;
    track.status = "stopped";
    this.notify();
  }

  /**
   * The file could not be fetched or decoded. The element is let go, so the
   * next time the table starts this track its file is fetched afresh rather
   * than waited on for a length that will never come.
   */
  private onError(slot: Slot) {
    const track = slot.track;
    if (!track) return;
    slot.track = null;
    track.slot = null;
    track.ready = false;
    this.release(slot.element);
    if (this.sounding(track)) track.status = "stopped";
    this.notify();
  }

  private level(track: TrackState) {
    if (this.isDeviceMuted || (track.hidden && this.isHiddenMuted)) return 0;
    return (track.audio.volume / 100) * (this.volumes.get(track.key) ?? 1);
  }

  private applyGain(track: TrackState) {
    const slot = track.slot;
    if (!slot) return;
    if (slot.gain) slot.gain.gain.value = this.level(track);
    // Only with no Web Audio at all: iOS Safari ignores element volume.
    else if (this.webAudioMissing) slot.element.volume = this.level(track);
  }

  private applyGains() {
    for (const track of this.tracks.values()) this.applyGain(track);
  }
}
