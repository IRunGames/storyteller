// Stand-ins for the Web Audio API and the audio element, which jsdom does not
// have (no AudioContext) or does not implement (an <audio> element's play,
// pause and load only log "not implemented"). They do what the engine in
// lib/audio-engine.ts needs and record what it asked for, so a test can say
// what a browser would have done: an element's file reporting its length, a
// track reaching its end, play() being refused.
import { AudioEngine } from "@/lib/audio-engine";

type Listener = () => void;

/** addEventListener and the rest, for the fakes that fire events. */
class FakeEventTarget {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }

  /** Fires `type` at every listener, as the browser would. */
  emit(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
}

/** An audio node: remembers what it was connected to. */
export class FakeAudioNode {
  connections: unknown[] = [];

  connect<T>(destination: T): T {
    this.connections.push(destination);
    return destination;
  }

  disconnect() {
    this.connections = [];
  }
}

export class FakeGainNode extends FakeAudioNode {
  gain = { value: 1 };
}

export class FakeMediaElementSource extends FakeAudioNode {
  constructor(readonly mediaElement: FakeAudioElement) {
    super();
  }
}

export class FakeAudioContext extends FakeEventTarget {
  state: "suspended" | "running" | "closed" = "suspended";
  readonly destination = { destination: true };
  resumeCount = 0;
  closed = false;
  readonly gains: FakeGainNode[] = [];
  readonly sources: FakeMediaElementSource[] = [];

  resume(): Promise<void> {
    this.resumeCount += 1;
    this.setState("running");
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closed = true;
    this.setState("closed");
    return Promise.resolve();
  }

  createGain() {
    const gain = new FakeGainNode();
    this.gains.push(gain);
    return gain;
  }

  createMediaElementSource(element: FakeAudioElement) {
    const source = new FakeMediaElementSource(element);
    this.sources.push(source);
    return source;
  }

  /** Changes state as the browser does on its own, an iPhone suspending a backgrounded page. */
  setState(state: FakeAudioContext["state"]) {
    if (this.state === state) return;
    this.state = state;
    this.emit("statechange");
  }

  /** The gain node `element` is routed through, or null before it is routed. */
  gainOf(element: FakeAudioElement): FakeGainNode | null {
    const source = this.sources.find((s) => s.mediaElement === element);
    const gain = source?.connections.find((node) => node instanceof FakeGainNode);
    return (gain as FakeGainNode | undefined) ?? null;
  }
}

/** HAVE_NOTHING and HAVE_METADATA, an element's readyState before and after its file's length is known. */
const HAVE_NOTHING = 0;
const HAVE_METADATA = 1;

export class FakeAudioElement extends FakeEventTarget {
  crossOrigin: string | null = null;
  preload = "";
  loop = false;
  volume = 1;
  paused = true;
  duration = NaN;
  readyState = HAVE_NOTHING;
  /** Every play, pause and load, in order. */
  readonly calls: ("play" | "pause" | "load")[] = [];
  /** Every time currentTime was set, in order. */
  readonly seeks: number[] = [];
  /** Set to make the next play() reject with this error, as a browser that refuses it does. */
  playError: Error | null = null;
  private time = 0;
  private source = "";

  get src() {
    return this.source;
  }

  /** A new file: its length is unknown again until loadMetadata(). */
  set src(url: string) {
    this.source = url;
    this.duration = NaN;
    this.readyState = HAVE_NOTHING;
    this.time = 0;
  }

  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }

  load() {
    this.calls.push("load");
  }

  get currentTime() {
    return this.time;
  }

  set currentTime(seconds: number) {
    this.time = seconds;
    this.seeks.push(seconds);
  }

  play(): Promise<void> {
    this.calls.push("play");
    const error = this.playError;
    if (error) {
      this.playError = null;
      return Promise.reject(error);
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.calls.push("pause");
    this.paused = true;
  }

  count(call: "play" | "pause" | "load") {
    return this.calls.filter((c) => c === call).length;
  }

  /** Forgets the calls and seeks recorded so far, so a test sees only what comes next. */
  forget() {
    this.calls.length = 0;
    this.seeks.length = 0;
  }

  /** The file's length has been read: the element can seek and play. */
  loadMetadata(duration: number) {
    this.duration = duration;
    this.readyState = HAVE_METADATA;
    this.emit("loadedmetadata");
  }

  /** Time passing while it plays, which is not a seek. */
  advance(seconds: number) {
    if (!this.paused) this.time += seconds;
  }

  /** Reached the end of its file, not looping. */
  end() {
    this.paused = true;
    this.emit("ended");
  }

  /** The file could not be fetched or decoded. */
  fail() {
    this.paused = true;
    this.emit("error");
  }
}

/** An error named as the browser names its own: NotAllowedError, AbortError. */
export function domError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

/** Where the fake clock starts. */
export const FAKE_NOW = Date.parse("2026-01-01T12:00:00Z");

/** An ISO time `seconds` before the fake clock's start, for a startedAt. */
export function secondsAgo(seconds: number, now = FAKE_NOW): string {
  return new Date(now - seconds * 1000).toISOString();
}

/** The contexts and elements the fakes have made, and the lookups a test asks of them. */
class FakeAudioRecord {
  readonly contexts: FakeAudioContext[] = [];
  readonly elements: FakeAudioElement[] = [];

  /** The newest context, or null before one is made (the engine makes it on unlock). */
  get context(): FakeAudioContext | null {
    return this.contexts.at(-1) ?? null;
  }

  /** The element now holding `url`. Throws when none does. */
  element(url: string): FakeAudioElement {
    const element = this.elements.find((e) => e.src === url);
    if (!element) throw new Error(`No audio element is holding ${url}.`);
    return element;
  }

  /** The gain on the element holding `url`, or null before the engine routed it. */
  gain(url: string): number | null {
    return this.context?.gainOf(this.element(url))?.gain.value ?? null;
  }

  /** Every element holding a file whose length is not yet known reports `duration`. */
  loadMetadata(duration: number) {
    for (const element of this.elements) {
      if (element.src && element.readyState === HAVE_NOTHING) element.loadMetadata(duration);
    }
  }

  /** Every element forgets its recorded calls and seeks. */
  forget() {
    for (const element of this.elements) element.forget();
  }
}

/**
 * An AudioEngine wired to the fakes, with a clock that only moves when the
 * test moves it. `advance` moves the clock and every playing element's time
 * together, as real playback would, so neither reads as drift.
 */
export class FakeAudioHarness extends FakeAudioRecord {
  private clock: number;
  readonly engine: AudioEngine;

  constructor({ now = FAKE_NOW }: { now?: number } = {}) {
    super();
    this.clock = now;
    this.engine = new AudioEngine({
      createContext: () => {
        const context = new FakeAudioContext();
        this.contexts.push(context);
        return context as unknown as AudioContext;
      },
      createElement: () => {
        const element = new FakeAudioElement();
        this.elements.push(element);
        return element as unknown as HTMLAudioElement;
      },
      now: () => this.clock,
    });
  }

  now() {
    return this.clock;
  }

  advance(ms: number) {
    this.clock += ms;
    for (const element of this.elements) element.advance(ms / 1000);
  }
}

/** A FakeAudioHarness: an engine on the fakes with a clock the test moves. */
export function fakeAudioEngine(options?: { now?: number }) {
  return new FakeAudioHarness(options);
}

/**
 * The fakes put where the engine's defaults look (window.AudioContext and
 * window.Audio), for a test that renders a component which makes its own
 * engine: an AudioPlayerProvider inside a table. The clock is the real one.
 * Call restore() in after or afterEach.
 */
export class InstalledFakeAudio extends FakeAudioRecord {
  private readonly target = window as unknown as Record<string, unknown>;
  private readonly previous = { AudioContext: this.target.AudioContext, Audio: this.target.Audio };

  constructor() {
    super();
    const { contexts, elements } = this;
    this.target.AudioContext = class extends FakeAudioContext {
      constructor() {
        super();
        contexts.push(this);
      }
    };
    this.target.Audio = class extends FakeAudioElement {
      constructor() {
        super();
        elements.push(this);
      }
    };
  }

  restore() {
    this.target.AudioContext = this.previous.AudioContext;
    this.target.Audio = this.previous.Audio;
  }
}

/** Installs the fakes on window: an InstalledFakeAudio, to restore() afterwards. */
export function installFakeAudio() {
  return new InstalledFakeAudio();
}
