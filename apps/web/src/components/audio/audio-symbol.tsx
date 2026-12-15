"use client";

import { useSyncExternalStore } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { useAudioPlayer } from "./audio-player";

const subscribeToNothing = () => () => {};

/**
 * The speaker: asks for the unlocking click while locked; otherwise mutes and unmutes sound. Draws nothing when neither applies, unless `always`.
 *
 * Shown while the table has sound that waits on the browser's first click,
 * and then a press is that click: unlock() runs inside the handler itself,
 * as the browser asks, and starts whatever should be playing at the place
 * the clock has it, and mutes nothing. Shown, too, while hidden audio plays,
 * the sound of elements the players cannot see, which has no pill to turn it
 * down: a toggle that mutes all of it for this player, its name the same
 * either way and aria-pressed saying which, kept for the browser's session
 * (useAudioPlayer). The sound of what the players can see is left to each
 * pill's own volume. `always` keeps it there with nothing to do, for a
 * table where it is the only audio control.
 *
 * `mutes` says what the toggle mutes: "hidden", the players' table's
 * default, the hidden audio alone; or "device", for the display table, which
 * has no pills to turn anything down, all of this device's sound, as the
 * run screen's DeviceMuteButton does (kept in this browser alone).
 *
 * `look` is the button's size: "header" for the players' header bar, or
 * "toolbar" for a row of small buttons over a cover, as the display table's.
 *
 * Nothing on the server, nor while hydrating: whether sound is locked or
 * anything plays is known only to the browser's player, and its server
 * readings (locked, nothing playing) would draw a speaker that is not there.
 */
export function AudioSymbol({
  always = false,
  mutes = "hidden",
  look = "header",
}: {
  always?: boolean;
  mutes?: "hidden" | "device";
  look?: "header" | "toolbar";
}) {
  const {
    locked,
    unlock,
    playing,
    hiddenPlaying,
    hiddenMuted,
    setHiddenMuted,
    deviceMuted,
    setDeviceMuted,
  } = useAudioPlayer();
  const inBrowser = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  if (!inBrowser) return null;

  // The header's buttons share one look (docs/standards.md, UI); a toolbar's
  // are the table's small subtle ones.
  const appearance =
    look === "header"
      ? ({ boxSize: "11", rounded: "10px", color: "nav.icon" } as const)
      : ({ size: "sm", variant: "subtle" } as const);

  if (locked && playing) {
    return (
      <IconButtonWithTooltip
        label="Turn sound on"
        tooltip="The table is playing sound: press to hear it"
        {...appearance}
        onClick={unlock}
      >
        <VolumeX />
      </IconButtonWithTooltip>
    );
  }

  const device = mutes === "device";
  if (!hiddenPlaying && !always) return null;
  const muted = device ? deviceMuted : hiddenMuted;
  return (
    <IconButtonWithTooltip
      label={device ? "Mute this device" : "Mute hidden sound"}
      tooltip={
        device
          ? muted
            ? "Sound is off on this device"
            : "Mute sound on this device"
          : muted
            ? "Sound from what you cannot see is muted"
            : "Mute sound from what you cannot see"
      }
      aria-pressed={muted}
      {...appearance}
      onClick={() => {
        // Locked here only with `always` and nothing waiting; the press is
        // still the page's first click, so it unlocks for what comes later.
        if (locked) unlock();
        (device ? setDeviceMuted : setHiddenMuted)(!muted);
      }}
    >
      {muted ? <VolumeX /> : <Volume2 />}
    </IconButtonWithTooltip>
  );
}
