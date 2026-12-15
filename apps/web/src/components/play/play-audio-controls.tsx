"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AudioTrack } from "@/lib/audio-engine";
import type { SceneItem } from "@/lib/scene-elements";
import { AudioControls, type AudioControlsProps } from "@/components/audio/audio-controls";
import { useAudioPlayer, useTrackProgress } from "@/components/audio/audio-player";

const PlayAudioContext = createContext<AudioTrack[] | null>(null);

/**
 * The tracks the players' table is sounding (usePlayAudio), for its pills
 * and cards to find their own among. One per table, inside its
 * AudioPlayerProvider and around its play space, as the run table's
 * RunAudioProvider is.
 */
export function PlayAudioProvider({
  tracks,
  children,
}: {
  tracks: AudioTrack[];
  children: ReactNode;
}) {
  return <PlayAudioContext.Provider value={tracks}>{children}</PlayAudioContext.Provider>;
}

/**
 * The track a shown link plays at the players' table, keyed by its link, or
 * null for one with none. Null, too, away from the table, on a scene's
 * preview or the Storyboard, which draw the same pills with no player round
 * them; so the controls are drawn only where there is one. A hidden track is
 * never a pill's.
 */
export function usePlayAudioTrack(item: SceneItem): AudioTrack | null {
  const tracks = useContext(PlayAudioContext);
  if (!tracks || item.idSceneElement == null) return null;
  const key = String(item.idSceneElement);
  return tracks.find((track) => track.key === key && !track.hidden) ?? null;
}

/**
 * A players' pill's or card's controls for its track (usePlayAudioTrack):
 * where the track is, from the table's player (useTrackProgress), whether it
 * loops, and the player's own volume. The players do not command the
 * table's sound, so there is no play button, the bar only follows, and loop
 * only shows. The volume is this device's level for the track
 * (setLocalVolume), 0 to 100 and full until moved, which the player
 * multiplies with the storyteller's; it is sent nowhere and changes what no
 * one else hears.
 */
export function PlayAudioControls({
  track,
  size,
}: {
  track: AudioTrack;
  size: NonNullable<AudioControlsProps["size"]>;
}) {
  const progress = useTrackProgress(track.key);
  const { localVolume, setLocalVolume } = useAudioPlayer();
  return (
    <AudioControls
      progress={progress}
      loop={track.audio.loop}
      volume={Math.round(localVolume(track.key) * 100)}
      size={size}
      onVolume={(volume) => setLocalVolume(track.key, volume / 100)}
    />
  );
}
