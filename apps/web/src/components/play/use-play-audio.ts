"use client";

import { useCallback, useMemo, useState } from "react";
import type { PublicAudio } from "@/lib/audio";
import type { AudioTrack } from "@/lib/audio-engine";
import type { PlayScene, PlaySceneItem } from "@/lib/play-scene";
import { pulsedAudioOf } from "@/lib/realtime/events";
import type { ScenePulseEvent } from "./use-play-scene";

/** The effects heard by pulse, by the link each is about: the last audio.state for it. */
type Heard = ReadonlyMap<number, PublicAudio>;
const NOTHING_HEARD: Heard = new Map();

/**
 * What is heard, less the pulses of shown links they no longer fit: a link
 * whose sound the players are no longer given (its Play for players
 * switched off, its file taken away), that is no longer an effect, or that
 * plays another file now. Each is forgotten rather than set aside, so it
 * does not start again from where it was if the link's sound comes back. A
 * link that is not shown keeps its pulse: hiding an effect does not stop it.
 */
function stillHeard(heard: Heard, items: PlaySceneItem[]): Heard {
  let kept: Map<number, PublicAudio> | null = null;
  for (const { sceneElement } of items) {
    const pulsed = heard.get(sceneElement.idSceneElement);
    if (!pulsed) continue;
    const { audio } = sceneElement;
    if (audio?.mode === "EFFECT" && audio.url === pulsed.url) continue;
    kept ??= new Map(heard);
    kept.delete(sceneElement.idSceneElement);
  }
  return kept ?? heard;
}

/**
 * One track per link, keyed by it, so a link keeps its track whichever of
 * the scene's lists names it: a link's key never changes as it is hidden or
 * shown, which is what lets the player carry on without a stop or a
 * restart. A shown link's sound comes first, then a hidden one's, then an
 * effect heard for a link that is not shown; for a moment while a link is
 * hidden or shown it is in two of these, and is one track all the same.
 */
function tracksOf(
  items: PlaySceneItem[],
  hiddenAudio: PlayScene["hiddenAudio"],
  heard: Heard,
): AudioTrack[] {
  const byKey = new Map<string, AudioTrack>();
  const add = (idSceneElement: number, audio: PublicAudio, hidden: boolean) => {
    const key = String(idSceneElement);
    if (!byKey.has(key)) byKey.set(key, { key, audio, hidden });
  };
  const shown = new Set<number>();
  for (const { sceneElement } of items) {
    shown.add(sceneElement.idSceneElement);
    const { audio } = sceneElement;
    if (!audio) continue;
    // An effect read from the scene is never playing (toPublicAudio): only
    // a pulse says it is.
    const pulsed = audio.mode === "EFFECT" ? heard.get(sceneElement.idSceneElement) : undefined;
    add(sceneElement.idSceneElement, pulsed ?? audio, false);
  }
  for (const { idSceneElement, audio } of hiddenAudio) add(idSceneElement, audio, true);
  // A stopped effect the players cannot see has nothing left to play.
  for (const [idSceneElement, audio] of heard) {
    if (!shown.has(idSceneElement) && audio.startedAt !== null) add(idSceneElement, audio, true);
  }
  return [...byKey.values()];
}

/**
 * The tracks a players' table should be sounding: shown links' audio, hidden audio, and effects heard by pulse.
 *
 * A shown link with sound for the players (its sceneElement.audio) is a
 * track, and so is each of the scene's hidden audio (PlayScene.hiddenAudio),
 * hidden: the player mutes those together, and the track carries the link's
 * id and its sound, nothing of the element. Both follow the scene as
 * usePlayScene keeps it.
 *
 * An effect's playing is never saved, so the scene never says one is
 * playing; the storyteller's audio.state pulses do, and are held here,
 * handed in through `onPulse`, which ignores every other pulse. A pulse for
 * a shown effect is what its track plays, a stopped one holding it where it
 * stopped; one for a link the players cannot see is a hidden track while it
 * plays, and none once a stopped pulse comes. What has been heard is kept
 * while the table stays on the scene, through scene.changed for that same
 * scene (its stacks, its view, its status, its text, each read afresh) and
 * through a link being hidden or shown; it is dropped when the table moves
 * to another scene, whose sound is that scene's alone, and a shown link's is
 * forgotten when its sound changes underneath it (stillHeard). Pulses about
 * another scene never arrive: usePlayScene hands on only the scene's own.
 *
 * The tracks are memoised on the scene's items, its hidden audio and what
 * has been heard, so a change to anything else (the scene's text, say)
 * hands the player the same array. A change to a pill (its notes, say)
 * does rebuild the items and so the array, and the player syncs its engine
 * on it; the engine's sync leaves a track whose values have not changed as
 * it is, so nothing is heard of it.
 */
export function usePlayAudio(scene: PlayScene): {
  tracks: AudioTrack[];
  onPulse: (event: ScenePulseEvent) => void;
} {
  const idStoryScene = scene.scene?.idStoryScene ?? null;
  const [heard, setHeard] = useState<Heard>(NOTHING_HEARD);

  // Dropped and forgotten during render, as React asks for state that
  // follows a prop, so no frame plays the other scene's sound or the sound
  // a link no longer has.
  const [heardIn, setHeardIn] = useState(idStoryScene);
  const moved = heardIn !== idStoryScene;
  const current = moved ? NOTHING_HEARD : stillHeard(heard, scene.items);
  if (moved) setHeardIn(idStoryScene);
  if (current !== heard) setHeard(current);

  const onPulse = useCallback((event: ScenePulseEvent) => {
    if (event.custom.action !== "audio.state") return;
    const audio = pulsedAudioOf(event.custom);
    if (audio === null) return;
    setHeard((held) => new Map(held).set(event.idSceneElement, audio));
  }, []);

  const { items, hiddenAudio } = scene;
  const tracks = useMemo(
    () => tracksOf(items, hiddenAudio, current),
    [items, hiddenAudio, current],
  );
  return useMemo(() => ({ tracks, onPulse }), [tracks, onPulse]);
}
