"use client";

import type { LibraryItem, SceneItem } from "@/lib/scene-elements";
import {
  AudioControls,
  PlayForPlayersSwitch,
  type AudioControlsProps,
} from "@/components/audio/audio-controls";
import { useAudioPlayer, useTrackProgress } from "@/components/audio/audio-player";
import { useRunAudioContext } from "./run-audio-context";

type Item = SceneItem | LibraryItem;

/**
 * The run screen's controls for one item, from the table's audio
 * (useRunAudioContext) and where its player has the track
 * (useTrackProgress): what useRunAudio hands out, drawn by AudioControls.
 * Drawn only for an item with audio; nothing for one without.
 *
 * A press of play or loop is the click the browser waits for before it
 * plays anything on the page, so it unlocks sound first, inside the click
 * and before the change goes anywhere (useAudioPlayer's unlock).
 */
export function RunAudioControls({
  item,
  size,
}: {
  item: Item;
  size: NonNullable<AudioControlsProps["size"]>;
}) {
  const run = useRunAudioContext();
  const key = run.keyOf(item);
  const progress = useTrackProgress(key ?? "");
  const { locked, unlock } = useAudioPlayer();
  const controls = key === null ? null : run.controlsFor(item, progress);
  if (!controls) return null;

  const unlocking =
    <A extends unknown[]>(act: ((...args: A) => void) | undefined) =>
    (...args: A) => {
      if (locked) unlock();
      act?.(...args);
    };

  return (
    <AudioControls
      {...controls}
      size={size}
      onPlayPause={unlocking(controls.onPlayPause)}
      onLoop={unlocking(controls.onLoop)}
    />
  );
}

/**
 * The element panel's Play for players switch for one link: the same
 * switch the link's card shows and its pill keeps beside its volume, held
 * in the same place (useRunAudio), so all three agree. Nothing where the
 * link plays for no one (a complete scene, the live-edit page).
 */
export function RunAudioForPlayers({ item }: { item: SceneItem }) {
  const run = useRunAudioContext();
  const key = run.keyOf(item);
  // Where the track is decides how the switch is sent (useRunAudio).
  const progress = useTrackProgress(key ?? "");
  const forPlayers = key === null ? undefined : run.controlsFor(item, progress)?.forPlayers;
  if (!forPlayers) return null;
  return <PlayForPlayersSwitch {...forPlayers} />;
}
