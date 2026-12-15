"use client";

import { Volume2, VolumeX } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { useAudioPlayer } from "./audio-player";

/**
 * The run screen's speaker: silences every sound on this device without
 * changing what the table hears, for a run screen that shares a computer
 * with a display table, where each track would otherwise sound twice. Kept
 * in this browser alone (useAudioPlayer's deviceMuted). A toggle, so its
 * name stays the same and aria-pressed says which way it is.
 *
 * A press is a click on the page, so it also unlocks sound, inside the
 * click as the browser asks: a storyteller who opened the run screen while
 * background audio was already playing hears it from then on.
 */
export function DeviceMuteButton() {
  const { locked, unlock, deviceMuted, setDeviceMuted } = useAudioPlayer();
  return (
    <IconButtonWithTooltip
      label="Mute this device"
      tooltip={deviceMuted ? "Sound is off on this device" : "Mute sound on this device"}
      aria-pressed={deviceMuted}
      onClick={() => {
        if (locked) unlock();
        setDeviceMuted(!deviceMuted);
      }}
    >
      {deviceMuted ? <VolumeX /> : <Volume2 />}
    </IconButtonWithTooltip>
  );
}
