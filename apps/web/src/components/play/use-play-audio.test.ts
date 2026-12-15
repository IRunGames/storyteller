import { describe, it } from "node:test";
import { expect } from "expect";
import { act, renderHook } from "@testing-library/react";

import type { PublicAudio } from "@/lib/audio";
import { applyStoryEvent, type PlayScene, type PlaySceneItem } from "@/lib/play-scene";
import type { StoryEvent } from "@/lib/realtime/events";
import type { ScenePulseEvent } from "./use-play-scene";
import { usePlayAudio } from "./use-play-audio";

const base = { v: 1 as const, at: "2026-12-14T10:00:00.000Z", idStory: 7 };

// Background audio under way, as the scene's read model and its messages carry it.
const rain: PublicAudio = {
  url: "https://blob.test/rain.mp3",
  mode: "BACKGROUND",
  startedAt: "2026-12-14T10:00:00.000Z",
  position: 4,
  loop: true,
  volume: 70,
};
// An effect as a read gives it: never playing, whatever the storyteller is doing.
const roar: PublicAudio = {
  url: "https://blob.test/roar.mp3",
  mode: "EFFECT",
  startedAt: null,
  position: 0,
  loop: false,
  volume: 90,
};
const roaring: PublicAudio = { ...roar, startedAt: "2026-12-14T10:00:05.000Z", loop: true };

/** A link the players see, with the audio they are to hear, if any. */
function shown(idSceneElement: number, name: string, audio?: PublicAudio): PlaySceneItem {
  const idElement = idSceneElement + 100;
  return {
    element: {
      idElement,
      idStory: 7,
      kind: audio ? "AUDIO" : "PERSON",
      status: "READY",
      initialName: null,
      name,
      title: null,
      description: null,
      notes: null,
      imageUrl: null,
      url: null,
      urlText: null,
      tags: [],
      pendingAt: null,
      readyAt: null,
      inactiveAt: null,
      createdAt: null,
      updatedAt: null,
    },
    sceneElement: {
      idSceneElement,
      idStoryScene: 3,
      idElement,
      status: "READY",
      tags: [],
      elementShowing: "name",
      showInfo: false,
      url: null,
      urlText: null,
      label: null,
      ...(audio ? { audio } : {}),
      readyAt: null,
      invisibleAt: null,
      tappedAt: null,
      disabledAt: null,
      createdAt: null,
      updatedAt: null,
    },
  };
}

function sceneOf(
  items: PlaySceneItem[],
  hiddenAudio: PlayScene["hiddenAudio"] = [],
  idStoryScene = 3,
): PlayScene {
  return {
    idStorySession: 2,
    scene: {
      idStoryScene,
      title: "The docks",
      status: "ACTIVE",
      text: { description: null, notes: null },
    },
    tags: [],
    coverUrl: null,
    items,
    hiddenAudio,
  };
}

/** The storyteller's audio.state pulse for a link, as usePlayScene hands it on. */
function pulse(idSceneElement: number, audio: unknown, idStoryScene = 3): ScenePulseEvent {
  return {
    ...base,
    type: "scene_element.custom",
    idStoryScene,
    idElement: idSceneElement + 100,
    idSceneElement,
    custom: { action: "audio.state", audio },
  };
}

/** The scene after each message in turn, as usePlayScene applies them. */
function after(scene: PlayScene, ...events: StoryEvent[]): PlayScene {
  return events.reduce((held, event) => applyStoryEvent(held, event).scene, scene);
}

const audioChanged = (idSceneElement: number, audio: PublicAudio | null): StoryEvent => ({
  ...base,
  type: "scene_audio.changed",
  idStoryScene: 3,
  idSceneElement,
  audio,
});
const removed = (idSceneElement: number): StoryEvent => ({
  ...base,
  type: "scene_element.removed",
  idStoryScene: 3,
  idElement: idSceneElement + 100,
  idSceneElement,
});
const upserted = (item: PlaySceneItem): StoryEvent => ({
  ...base,
  type: "scene_element.upserted",
  ...item,
});

function renderPlayAudio(scene: PlayScene) {
  return renderHook(({ scene }: { scene: PlayScene }) => usePlayAudio(scene), {
    initialProps: { scene },
  });
}

type View = ReturnType<typeof renderPlayAudio>;
const trackOf = (view: View, key: string) =>
  view.result.current.tracks.find((track) => track.key === key);
const hear = (view: View, event: ScenePulseEvent) => act(() => view.result.current.onPulse(event));

describe("usePlayAudio", () => {
  it("makes a track of each shown link's audio, keyed by the link, and none for a link without", () => {
    const view = renderPlayAudio(sceneOf([shown(9, "Dafydd"), shown(21, "Rain", rain)]));
    expect(view.result.current.tracks).toEqual([{ key: "21", audio: rain, hidden: false }]);
  });

  it("plays the hidden audio of links the players cannot see, hidden", () => {
    const view = renderPlayAudio(sceneOf([], [{ idSceneElement: 22, audio: rain }]));
    expect(view.result.current.tracks).toEqual([{ key: "22", audio: rain, hidden: true }]);
  });

  it("keeps a playing link's key when it is hidden, the track hidden and carrying nothing of the element", () => {
    const start = sceneOf([shown(21, "Rain on the roof", rain)]);
    const view = renderPlayAudio(start);

    // Hiding sends the sound apart first, then takes the link away: for a
    // moment the link is in both, and is still one track, still shown.
    const moving = after(start, audioChanged(21, rain));
    view.rerender({ scene: moving });
    expect(view.result.current.tracks).toEqual([{ key: "21", audio: rain, hidden: false }]);

    const hidden = after(moving, removed(21));
    view.rerender({ scene: hidden });
    expect(view.result.current.tracks).toEqual([{ key: "21", audio: rain, hidden: true }]);
    expect(JSON.stringify(view.result.current.tracks)).not.toContain("Rain on the roof");

    // Shown again: the same key, the same sound.
    const back = after(
      hidden,
      upserted(shown(21, "Rain on the roof", rain)),
      audioChanged(21, null),
    );
    view.rerender({ scene: back });
    expect(view.result.current.tracks).toEqual([{ key: "21", audio: rain, hidden: false }]);
  });

  it("adds an effect on its pulse for a link the players cannot see, and takes it away on a stopped one", () => {
    const view = renderPlayAudio(sceneOf([shown(9, "Dafydd")]));
    expect(view.result.current.tracks).toEqual([]);

    hear(view, pulse(30, roaring));
    expect(view.result.current.tracks).toEqual([{ key: "30", audio: roaring, hidden: true }]);

    hear(view, pulse(30, { ...roaring, startedAt: null, position: 2 }));
    expect(view.result.current.tracks).toEqual([]);
  });

  it("plays a shown effect from its last pulse, and holds it paused where a stopped pulse left it", () => {
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    // Not heard yet: the read's, which is never playing.
    expect(trackOf(view, "23")).toEqual({ key: "23", audio: roar, hidden: false });

    hear(view, pulse(23, roaring));
    expect(trackOf(view, "23")).toEqual({ key: "23", audio: roaring, hidden: false });

    const stopped = { ...roaring, startedAt: null, position: 2 };
    hear(view, pulse(23, stopped));
    expect(trackOf(view, "23")).toEqual({ key: "23", audio: stopped, hidden: false });
  });

  it("ignores every other pulse, and an audio.state it cannot read", () => {
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    const before = view.result.current.tracks;

    hear(view, { ...pulse(23, roaring), custom: { action: "preview.open" } });
    hear(view, pulse(23, { url: "https://blob.test/roar.mp3", volume: "loud" }));
    hear(view, pulse(31, undefined));
    expect(view.result.current.tracks).toBe(before);
  });

  it("keeps the effects it has heard when the scene is read again for the same scene", () => {
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    hear(view, pulse(23, roaring));
    hear(view, pulse(30, roaring));

    // What a reload after scene.changed for the same scene gives (its stacks,
    // view or status changed): a new scene, the effect read as not playing.
    view.rerender({ scene: sceneOf([shown(23, "Roar", roar)]) });
    expect(view.result.current.tracks).toEqual([
      { key: "23", audio: roaring, hidden: false },
      { key: "30", audio: roaring, hidden: true },
    ]);
  });

  it("drops every effect when the table moves to another scene, and brings none back on return", () => {
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    hear(view, pulse(23, roaring));
    hear(view, pulse(30, roaring));

    view.rerender({ scene: sceneOf([], [], 4) });
    expect(view.result.current.tracks).toEqual([]);

    view.rerender({ scene: sceneOf([shown(23, "Roar", roar)]) });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roar, hidden: false }]);
  });

  it("keeps an effect going while its link is hidden and shown again", () => {
    const start = sceneOf([shown(23, "Roar", roar)]);
    const view = renderPlayAudio(start);
    hear(view, pulse(23, roaring));

    const hidden = after(start, removed(23));
    view.rerender({ scene: hidden });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roaring, hidden: true }]);

    view.rerender({ scene: after(hidden, upserted(shown(23, "Roar", roar))) });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roaring, hidden: false }]);
  });

  it("forgets a shown effect's pulse once its link has no sound for the players, or another file", () => {
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    hear(view, pulse(23, roaring));

    // Play for players switched off, or the file taken away.
    view.rerender({ scene: sceneOf([shown(23, "Roar")]) });
    expect(view.result.current.tracks).toEqual([]);
    // On again: the read's, not the sound that was going before.
    view.rerender({ scene: sceneOf([shown(23, "Roar", roar)]) });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roar, hidden: false }]);

    hear(view, pulse(23, roaring));
    const howl = { ...roar, url: "https://blob.test/howl.mp3" };
    view.rerender({ scene: sceneOf([shown(23, "Roar", howl)]) });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: howl, hidden: false }]);
    view.rerender({ scene: sceneOf([shown(23, "Roar", roar)]) });
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roar, hidden: false }]);
  });

  // The storyteller turned Play for players on for an effect the players'
  // table loaded without it: its link comes again with its sound, and only
  // then does a pulse for it play.
  it("plays an effect's pulse once its shown link has gained its sound", () => {
    const start = sceneOf([shown(23, "Roar")]);
    const view = renderPlayAudio(start);
    view.rerender({ scene: after(start, upserted(shown(23, "Roar", roar))) });
    expect(trackOf(view, "23")).toEqual({ key: "23", audio: roar, hidden: false });

    hear(view, pulse(23, roaring));
    expect(trackOf(view, "23")).toEqual({ key: "23", audio: roaring, hidden: false });
  });

  // What the server sends when a link's sound goes for good (taken out of
  // the scene, its element deleted or changed): a stop naming no file.
  it("stops an effect on a stop that names no file, for a link it cannot see and one it can", () => {
    const stop: PublicAudio = { ...roar, url: "", startedAt: null };
    const view = renderPlayAudio(sceneOf([shown(23, "Roar", roar)]));
    hear(view, pulse(23, roaring));
    hear(view, pulse(30, roaring));

    hear(view, pulse(30, stop));
    hear(view, pulse(23, stop));
    expect(view.result.current.tracks).toEqual([{ key: "23", audio: roar, hidden: false }]);
  });

  it("hands the player the same tracks until something they are made from changes", () => {
    const scene = sceneOf([shown(21, "Rain", rain)]);
    const view = renderPlayAudio(scene);
    const first = view.result.current.tracks;
    view.rerender({ scene });
    expect(view.result.current.tracks).toBe(first);
  });
});
