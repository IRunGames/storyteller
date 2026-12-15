"use client";

import { useMemo, useState } from "react";
import type { AudioTrack } from "@/lib/audio-engine";
import { AudioControls, type AudioControlsProps } from "./audio-controls";
import { AudioPlayerProvider, useAudioPlayer, useTrackProgress } from "./audio-player";

/** The one track an audition's player holds. */
export const AUDITION = "audition";

/** Where an audition stands: playing from `position` since `startedAt`, or paused there. */
export type Audition = { startedAt: string | null; position: number; volume: number };

/** Where an audition starts: paused at the start, at the full level. */
export const AT_REST: Audition = { startedAt: null, position: 0, volume: 100 };

/** An audition's one track, for the player that holds it (AudioPlayerProvider). */
export function auditionTrack(url: string, audition: Audition): AudioTrack {
  return { key: AUDITION, hidden: false, audio: { url, mode: "EFFECT", loop: false, ...audition } };
}

/**
 * One file played here alone, to hear it where nothing reaches a table: the
 * Prep Work board's element form, whose element may be in no scene. Its own
 * player (AudioPlayerProvider) holds the one track, and the controls
 * (AuditionControls) offer play or pause and a volume, nothing else, and send
 * nothing anywhere. Kept apart from any table's player, so an audition
 * never stops or changes what a table plays. The caller keys it by the
 * file, so another file starts at rest.
 *
 * The resources menu mounts the same parts itself (auditionTrack,
 * AuditionControls), since there a row outside the controls starts the
 * sound.
 */
export function AudioAudition({ url }: { url: string }) {
  const [audition, setAudition] = useState<Audition>(AT_REST);
  const tracks = useMemo(() => [auditionTrack(url, audition)], [url, audition]);
  return (
    <AudioPlayerProvider tracks={tracks}>
      <AuditionControls audition={audition} onChange={setAudition} />
    </AudioPlayerProvider>
  );
}

/**
 * The audition's controls, inside its player. Play starts the file where the
 * player has it (the start again once it has ended) and pause holds it
 * there. A press of play is the click the browser waits for before it plays
 * anything on the page, so it unlocks sound first, inside the click.
 */
export function AuditionControls({
  audition,
  onChange,
  size,
}: {
  audition: Audition;
  onChange: (audition: Audition) => void;
  size?: AudioControlsProps["size"];
}) {
  const progress = useTrackProgress(AUDITION);
  const { locked, unlock } = useAudioPlayer();
  const position = progress?.position ?? audition.position;
  return (
    <AudioControls
      size={size}
      progress={progress}
      loop={false}
      volume={audition.volume}
      onPlayPause={() => {
        if (locked) unlock();
        onChange(
          progress?.playing
            ? { ...audition, startedAt: null, position }
            : { ...audition, startedAt: new Date().toISOString(), position },
        );
      }}
      onVolume={(volume) => onChange({ ...audition, volume })}
    />
  );
}
