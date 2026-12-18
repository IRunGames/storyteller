"use client";

import { useState } from "react";
import type { AudioTrack } from "@/lib/audio-engine";
import { AT_REST, type Audition } from "@/components/audio/audio-audition";
import { AudioControls } from "@/components/audio/audio-controls";
import { useAudioPlayer, useTrackProgress } from "@/components/audio/audio-player";

/** The Audio column's one sample: which element's file, and where it stands. */
export type AudioSample = { idElement: number; url: string; audition: Audition };

/** The track's name in the column's player: one per element, so each row reads its own. */
const trackKey = (idElement: number) => `element:${idElement}`;

/** The sample as the column's player takes it; nothing while nothing is sampled. */
export function sampleTracks(sample: AudioSample | null): AudioTrack[] {
  if (!sample) return [];
  return [
    {
      key: trackKey(sample.idElement),
      hidden: false,
      audio: { url: sample.url, mode: "EFFECT", loop: false, ...sample.audition },
    },
  ];
}

type Props = {
  idElement: number;
  /** The element's audio file. */
  url: string;
  /** The column's sample, which is this row's while it names this element. */
  sample: AudioSample | null;
  /** This row starts, pauses, seeks or sets the level of its sample. */
  onSample: (sample: AudioSample) => void;
};

/**
 * An Audio element's sample on the Prep Work board, under its name: play or
 * pause, where the file is and how long it runs, and a volume, to hear the
 * file without a table. It plays here alone and saves nothing, as the
 * element form's audition does.
 *
 * The column has one player (PrepElements' AudioPlayerProvider) holding one
 * track, the row last played, so a file is fetched only once its play is
 * pressed and starting another row's stops this one's. A row that is not
 * the sample draws the same controls at rest; its volume is kept here until
 * it plays. The press of play is the click the browser waits for before it
 * plays anything, so it unlocks the player first, inside the click.
 */
export function PrepElementAudio({ idElement, url, sample, onSample }: Props) {
  const { locked, unlock } = useAudioPlayer();
  const progress = useTrackProgress(trackKey(idElement));
  const [restingVolume, setRestingVolume] = useState(AT_REST.volume);
  const own = sample?.idElement === idElement ? sample.audition : null;
  const audition = own ?? { ...AT_REST, volume: restingVolume };
  const position = own ? (progress?.position ?? own.position) : 0;
  const playing = own !== null && progress?.playing === true;

  const set = (next: Audition) => onSample({ idElement, url, audition: next });

  return (
    <AudioControls
      progress={own ? progress : null}
      loop={false}
      volume={audition.volume}
      onPlayPause={() => {
        if (locked) unlock();
        set(
          playing
            ? { ...audition, startedAt: null, position }
            : { ...audition, startedAt: new Date().toISOString(), position },
        );
      }}
      // Only the row being sampled has a file loaded to move about in.
      onSeek={
        own
          ? (seconds) =>
              set({
                ...audition,
                startedAt: playing ? new Date().toISOString() : null,
                position: seconds,
              })
          : undefined
      }
      onVolume={(volume) => {
        if (own) set({ ...audition, volume });
        else setRestingVolume(volume);
      }}
    />
  );
}
