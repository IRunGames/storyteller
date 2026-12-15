import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, renderHook } from "@testing-library/react";

import { settle } from "@/test/act";
import type { TrackProgress } from "@/lib/audio-engine";
import type { LibraryItem, SceneItem } from "@/lib/scene-elements";
import type {
  SceneAudioChange,
  SetSceneElementAudioResult,
} from "@/components/scene-elements/actions";
import type { RunAudio, RunAudioState } from "./use-run-audio";

const rain: RunAudioState = {
  url: "https://blob.test/rain.mp3",
  mode: "BACKGROUND",
  startedAt: null,
  position: 0,
  loop: false,
  volume: 100,
  forPlayers: true,
};
const roar: RunAudioState = { ...rain, url: "https://blob.test/roar.mp3", mode: "EFFECT" };

/** What the action answers a change, as the server would apply it to `stored`. */
function served(stored: RunAudioState, change: SceneAudioChange): SetSceneElementAudioResult {
  return {
    ok: true,
    audio: {
      ...stored,
      loop: change.loop ?? stored.loop,
      volume: change.volume ?? stored.volume,
      forPlayers: change.forPlayers ?? stored.forPlayers,
      startedAt:
        change.playing === true
          ? new Date().toISOString()
          : change.playing === false
            ? null
            : stored.startedAt,
      position: change.position ?? stored.position,
    },
  };
}

// What the server holds for the link, kept from one answer to the next.
let stored = rain;
const sa_setSceneElementAudio = mock.fn(
  async (
    _story: number,
    _scene: number,
    _link: number,
    change: SceneAudioChange,
  ): Promise<SetSceneElementAudioResult> => {
    const result = served(stored, change);
    if (result.ok) stored = result.audio;
    return result;
  },
);

/** An Audio element's link to the scene, keyed as linkedItem keys one. */
const link = (audio: RunAudioState | null, idSceneElement = 21, idElement = 8): SceneItem => ({
  key: `AUDIO:${idElement}:${idSceneElement}`,
  kind: "AUDIO",
  label: "Rain",
  detail: null,
  imageUrl: null,
  sceneTags: [],
  sceneStatus: "READY",
  idSceneElement,
  audio,
});

const person: SceneItem = {
  key: "PERSON:5:9",
  kind: "PERSON",
  label: "Dafydd",
  detail: null,
  imageUrl: null,
  sceneTags: [],
  sceneStatus: "READY",
  idSceneElement: 9,
};

const playingAt = (position: number): TrackProgress => ({ position, duration: 120, playing: true });
const stoppedAt = (position: number): TrackProgress => ({
  position,
  duration: 120,
  playing: false,
});

let useRunAudio: typeof import("./use-run-audio").useRunAudio;

type Props = { items: SceneItem[]; idStoryScene?: number | null; local?: boolean };

function renderRunAudio(initialProps: Props) {
  return renderHook(
    ({ items, idStoryScene = -15, local = false }: Props) =>
      useRunAudio({ idStory: -4, idStoryScene, local, items }),
    { initialProps },
  );
}

type View = { result: { current: RunAudio } };
const trackOf = (view: View, key: string) =>
  view.result.current.tracks.find((track) => track.key === key);
const controls = (
  view: View,
  item: SceneItem | LibraryItem,
  progress: TrackProgress | null = null,
) => view.result.current.controlsFor(item, progress)!;
const sent = () => sa_setSceneElementAudio.mock.calls.map((call) => call.arguments);

describe("useRunAudio", () => {
  before(async () => {
    mock.module("@/components/scene-elements/actions", {
      namedExports: { sa_setSceneElementAudio },
    });
    ({ useRunAudio } = await import("./use-run-audio"));
  });

  beforeEach(() => {
    sa_setSceneElementAudio.mock.resetCalls();
    sa_setSceneElementAudio.mock.restore();
    stored = rain;
  });

  it("plays a background link for the table, its track playing before the action answers", async () => {
    let answer!: (result: SetSceneElementAudioResult) => void;
    sa_setSceneElementAudio.mock.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    expect(trackOf(view, "21")).toMatchObject({ hidden: false, audio: { startedAt: null } });

    act(() => controls(view, item).onPlayPause!());
    expect(sent()).toEqual([[-4, -15, 21, { playing: true, position: 0 }]]);
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();

    await act(async () => answer(served(rain, { playing: true, position: 0 })));
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
    expect(controls(view, item).error).toBeNull();
  });

  it("puts a refused change back and says why in place", async () => {
    sa_setSceneElementAudio.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "Refused for the test.",
    }));
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    await settle();
    expect(trackOf(view, "21")?.audio.startedAt).toBeNull();
    expect(controls(view, item).error).toBe("Refused for the test.");

    // An action that could not be reached is put back the same way.
    sa_setSceneElementAudio.mock.mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    act(() => controls(view, item).onLoop!(true));
    await settle();
    expect(trackOf(view, "21")?.audio.loop).toBe(false);
    expect(controls(view, item).error).toEqual(expect.any(String));

    // The next change clears it.
    act(() => controls(view, item).onLoop!(true));
    expect(controls(view, item).error).toBeNull();
    await settle();
  });

  it("auditions in memory alone where nothing reaches the table, and offers no Play for players", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item], local: true });
    expect(controls(view, item).forPlayers).toBeUndefined();
    act(() => controls(view, item).onPlayPause!());
    expect(sent()).toEqual([]);
    expect(trackOf(view, "local:8")?.audio.startedAt).not.toBeNull();
    expect(trackOf(view, "21")).toBeUndefined();
  });

  it("starts paused on a page that reaches no one, whatever the table was doing", () => {
    const item = link({ ...rain, startedAt: new Date().toISOString(), position: 30 });
    const view = renderRunAudio({ items: [item], local: true });
    expect(trackOf(view, "local:8")?.audio).toMatchObject({ startedAt: null, position: 30 });
  });

  it("goes on playing for the storyteller when Play for players is turned off", async () => {
    const item = link({ ...rain, startedAt: new Date().toISOString() });
    stored = item.audio!;
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item, playingAt(3)).forPlayers!.onChange(false));
    expect(sent()).toEqual([[-4, -15, 21, { forPlayers: false, playing: true, position: 3 }]]);
    await settle();
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
    expect(controls(view, item).forPlayers?.value).toBe(false);
  });

  it("sends a change made under way with where the track stands, and a paused track's setting alone", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item, stoppedAt(0)).onLoop!(true));
    await settle();
    expect(sent()).toEqual([[-4, -15, 21, { loop: true }]]);

    sa_setSceneElementAudio.mock.resetCalls();
    const going = link({ ...rain, startedAt: new Date().toISOString() });
    stored = going.audio!;
    view.rerender({ items: [going] });
    act(() => controls(view, going, playingAt(40)).onLoop!(true));
    await settle();
    expect(sent()).toEqual([[-4, -15, 21, { loop: true, playing: true, position: 40 }]]);
    // A seek under way plays on from there; a pause stops where it stands.
    sa_setSceneElementAudio.mock.resetCalls();
    act(() => controls(view, going, playingAt(41)).onSeek!(90));
    await settle();
    act(() => controls(view, going, playingAt(91)).onPlayPause!());
    await settle();
    expect(sent()).toEqual([
      [-4, -15, 21, { playing: true, position: 90 }],
      [-4, -15, 21, { playing: false, position: 91 }],
    ]);
    expect(trackOf(view, "21")?.audio).toMatchObject({ startedAt: null, position: 91 });
  });

  it("starts an effect that has ended here from the top, and settles it as stopped on a change", async () => {
    // Started three minutes ago, a two-minute file: by the clock it has ended.
    const long = { ...roar, startedAt: new Date(Date.now() - 180_000).toISOString() };
    stored = long;
    const item = link(long);
    const view = renderRunAudio({ items: [item] });

    // The engine says it has finished: nothing is playing, back at the start.
    act(() => controls(view, item, stoppedAt(0)).onLoop!(true));
    await settle();
    act(() => controls(view, item, stoppedAt(0)).onPlayPause!());
    await settle();
    expect(sent()).toEqual([
      [-4, -15, 21, { loop: true, playing: false, position: 0 }],
      [-4, -15, 21, { playing: true, position: 0 }],
    ]);
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
  });

  // A track that failed to load here, or lost its element to a seventh
  // sound, has not ended at the table: a setting must not stop it there.
  it("sends a setting alone for a track held as playing that is silent here but has not ended", async () => {
    const going = link({ ...rain, startedAt: new Date(Date.now() - 10_000).toISOString() });
    stored = going.audio!;
    const view = renderRunAudio({ items: [going] });

    // Its file's length unknown here, as for one that failed to load.
    act(() => controls(view, going, { position: 0, duration: null, playing: false }).onLoop!(true));
    await settle();
    // Its length known, ten seconds into two minutes, but its element lost.
    act(() => controls(view, going, stoppedAt(0)).onVolumeEnd!(50));
    await settle();
    // A looping track never ends, however long ago it started.
    const looping = link({
      ...rain,
      loop: true,
      startedAt: new Date(Date.now() - 600_000).toISOString(),
    });
    view.rerender({ items: [looping] });
    act(() => controls(view, looping, stoppedAt(0)).onVolumeEnd!(40));
    await settle();

    expect(sent()).toEqual([
      [-4, -15, 21, { loop: true }],
      [-4, -15, 21, { volume: 50 }],
      [-4, -15, 21, { volume: 40 }],
    ]);
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
  });

  it("keeps an effect's place through a settings change the server knows nothing of", async () => {
    stored = roar;
    const item = link(roar);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    await settle();
    act(() => controls(view, item, playingAt(5)).onPlayPause!());
    await settle();
    expect(trackOf(view, "21")?.audio).toMatchObject({ startedAt: null, position: 5 });
    act(() => controls(view, item, stoppedAt(5)).onVolumeEnd!(30));
    await settle();
    expect(trackOf(view, "21")?.audio).toMatchObject({ startedAt: null, position: 5, volume: 30 });
  });

  it("follows a volume drag at once and sends it when the drag ends", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onVolume(60));
    act(() => controls(view, item).onVolume(40));
    expect(trackOf(view, "21")?.audio.volume).toBe(40);
    expect(sent()).toEqual([]);
    act(() => controls(view, item).onVolumeEnd!(40));
    await settle();
    expect(sent()).toEqual([[-4, -15, 21, { volume: 40 }]]);

    // Refused, the whole drag goes back.
    sa_setSceneElementAudio.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "Refused for the test.",
    }));
    act(() => controls(view, item).onVolume(70));
    act(() => controls(view, item).onVolumeEnd!(70));
    await settle();
    expect(trackOf(view, "21")?.audio.volume).toBe(40);
  });

  it("drops what it held when the table moves to another scene", async () => {
    stored = roar;
    const item = link(roar);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    await settle();
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();

    view.rerender({ items: [item], idStoryScene: -16 });
    expect(trackOf(view, "21")?.audio.startedAt).toBeNull();
  });

  it("drops what it held when the scene stops or starts reaching the table", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item], local: true });
    act(() => controls(view, item).onPlayPause!());
    expect(trackOf(view, "local:8")?.audio.startedAt).not.toBeNull();

    // A complete scene resumed: the audition stops, and the link is as the table has it.
    view.rerender({ items: [item], local: false });
    expect(trackOf(view, "local:8")).toBeUndefined();
    expect(trackOf(view, "21")?.audio.startedAt).toBeNull();
  });

  // A session resumed pauses the story's sound on the server, and the screen
  // sent nothing while it reached no one: what the page loaded may say a
  // track plays that the table holds paused.
  it("holds every link paused when the scene starts reaching the table again", () => {
    const item = link({
      ...rain,
      startedAt: new Date(Date.now() - 10_000).toISOString(),
      position: 4,
    });
    const view = renderRunAudio({ items: [item], local: true });
    expect(trackOf(view, "local:8")?.audio.startedAt).toBeNull();

    view.rerender({ items: [item], local: false });
    expect(trackOf(view, "21")?.audio).toMatchObject({ startedAt: null, position: 4 });
    expect(sent()).toEqual([]);

    // Another scene's items are read afresh, and start as the server has them.
    view.rerender({ items: [item], local: false, idStoryScene: -16 });
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
  });

  it("follows a new file from outside: stopped at the start, its settings kept", async () => {
    let answer!: (result: SetSceneElementAudioResult) => void;
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onLoop!(true));
    await settle();
    act(() => controls(view, item).onVolumeEnd!(40));
    await settle();
    // A play still on its way when the file changes in the panel.
    sa_setSceneElementAudio.mock.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    act(() => controls(view, item).onPlayPause!());
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();

    const storm = link({ ...rain, url: "https://blob.test/storm.mp3" });
    view.rerender({ items: [storm] });
    expect(trackOf(view, "21")?.audio).toMatchObject({
      url: "https://blob.test/storm.mp3",
      startedAt: null,
      position: 0,
      loop: true,
      volume: 40,
    });
    // The answer about the old file comes too late to start the new one.
    await act(async () =>
      answer(served({ ...rain, loop: true, volume: 40 }, { playing: true, position: 0 })),
    );
    expect(trackOf(view, "21")?.audio).toMatchObject({
      url: "https://blob.test/storm.mp3",
      startedAt: null,
    });
  });

  // The server stops the element's links at the start as it changes mode
  // (stopElementAudio), so the run screen does too.
  it("stops a link at the start as its element changes between Background and Effect", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onLoop!(true));
    await settle();
    act(() => controls(view, item).onPlayPause!());
    await settle();
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();

    view.rerender({ items: [link({ ...rain, mode: "EFFECT" })] });
    expect(trackOf(view, "21")?.audio).toMatchObject({
      mode: "EFFECT",
      startedAt: null,
      position: 0,
      loop: true,
    });
  });

  it("leaves a change on its way alone when the item is drawn again unchanged", async () => {
    let answer!: (result: SetSceneElementAudioResult) => void;
    sa_setSceneElementAudio.mock.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    // The same server value, read again into a new object.
    view.rerender({ items: [{ ...item, audio: { ...rain } }] });
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
    await act(async () => answer(served(rain, { playing: true, position: 0 })));
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
  });

  it("disables the controls when the file goes, and starts a file that comes back stopped", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    await settle();

    const silent = link(null);
    view.rerender({ items: [silent] });
    expect(controls(view, silent).disabled).toBe(true);
    expect(view.result.current.tracks).toEqual([]);

    view.rerender({ items: [item] });
    expect(trackOf(view, "21")?.audio).toMatchObject({ startedAt: null, position: 0 });
  });

  it("drops what it held for an element that stops being Audio", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onLoop!(true));
    await settle();

    const thing: SceneItem = { ...item, key: "THING:8:21", kind: "THING", audio: undefined };
    view.rerender({ items: [thing] });
    expect(view.result.current.controlsFor(thing, null)).toBeNull();
    expect(view.result.current.tracks).toEqual([]);

    // Audio again, as the server has it: nothing of the old held state.
    view.rerender({ items: [item] });
    expect(trackOf(view, "21")?.audio.loop).toBe(false);
  });

  it("stops every track at once, each paused where it stood, and no late answer starts one again", async () => {
    let answer!: (result: SetSceneElementAudioResult) => void;
    sa_setSceneElementAudio.mock.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const item = link(rain);
    // Playing for ten seconds as the page loaded it.
    const going = link({ ...roar, startedAt: new Date(Date.now() - 10_000).toISOString() }, 22, 9);
    const row: LibraryItem = {
      key: "AUDIO:10",
      kind: "AUDIO",
      label: "Wind",
      detail: null,
      imageUrl: null,
      audio: { ...rain, url: "https://blob.test/wind.mp3" },
    };
    const view = renderRunAudio({ items: [item, going] });
    act(() => controls(view, item).onPlayPause!());
    act(() => controls(view, row).onPlayPause!());
    expect(view.result.current.tracks.map((track) => track.audio.startedAt !== null)).toEqual([
      true,
      true,
      true,
    ]);

    act(() => view.result.current.stopAll());
    expect(view.result.current.tracks.map((track) => track.audio.startedAt)).toEqual([
      null,
      null,
      null,
    ]);
    expect(trackOf(view, "22")?.audio.position).toBeGreaterThanOrEqual(10);
    expect(sent()).toEqual([[-4, -15, 21, { playing: true, position: 0 }]]);

    await act(async () => answer(served(rain, { playing: true, position: 0 })));
    expect(trackOf(view, "21")?.audio.startedAt).toBeNull();
  });

  it("stops a link taken out of the scene", async () => {
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onPlayPause!());
    await settle();
    view.rerender({ items: [] });
    expect(view.result.current.tracks).toEqual([]);
  });

  it("auditions a library row in memory, its sound going on without the row", () => {
    const row: LibraryItem = {
      key: "AUDIO:8",
      kind: "AUDIO",
      label: "Rain",
      detail: null,
      imageUrl: null,
      audio: rain,
    };
    const view = renderRunAudio({ items: [] });
    act(() => controls(view, row).onPlayPause!());
    expect(sent()).toEqual([]);
    expect(trackOf(view, "local:8")?.audio.startedAt).not.toBeNull();
  });

  it("makes a library row of an element in the scene its first link's controls, not an audition", async () => {
    // The element is in the scene twice; its first link is the lower id, as
    // the element panel opened from the library shows.
    const second = link(rain, 23);
    const first = link(rain, 21);
    const row: LibraryItem = {
      key: "AUDIO:8",
      kind: "AUDIO",
      label: "Rain",
      detail: null,
      imageUrl: null,
      audio: { ...rain, forPlayers: false },
    };
    const view = renderRunAudio({ items: [second, first] });
    expect(view.result.current.keyOf(row)).toBe("21");
    expect(controls(view, row).forPlayers?.value).toBe(true);

    act(() => controls(view, row).onPlayPause!());
    expect(sent()).toEqual([[-4, -15, 21, { playing: true, position: 0 }]]);
    expect(trackOf(view, "local:8")).toBeUndefined();
    expect(trackOf(view, "21")?.audio.startedAt).not.toBeNull();
    expect(trackOf(view, "23")?.audio.startedAt).toBeNull();
    await settle();
  });

  it("shows no refusal of a change a newer one has replaced", async () => {
    let refuse!: (result: SetSceneElementAudioResult) => void;
    sa_setSceneElementAudio.mock.mockImplementationOnce(
      () => new Promise((resolve) => (refuse = resolve)),
    );
    const item = link(rain);
    const view = renderRunAudio({ items: [item] });
    act(() => controls(view, item).onLoop!(true));
    act(() => controls(view, item).onVolumeEnd!(40));
    await settle();
    await act(async () => refuse({ ok: false, error: "Refused for the test." }));
    expect(controls(view, item).error).toBeNull();
    // Nor is anything put back over the newer change.
    expect(trackOf(view, "21")?.audio.volume).toBe(40);
  });

  it("gives another kind no controls, and an Audio element with no file inert ones", () => {
    const silent = link(null);
    const view = renderRunAudio({ items: [person, silent] });
    expect(view.result.current.controlsFor(person, null)).toBeNull();
    const inert = controls(view, silent);
    expect(inert.disabled).toBe(true);
    act(() => inert.onPlayPause!());
    expect(sent()).toEqual([]);
    expect(view.result.current.tracks).toEqual([]);
  });
});
