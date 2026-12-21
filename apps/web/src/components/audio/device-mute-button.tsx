"use client";

import { Button } from "@chakra-ui/react";
import { Volume2, VolumeX } from "lucide-react";
import { NAV_DRAWER_BUTTON, useNavDrawer } from "@/components/nav/nav-drawer-context";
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
 *
 * It sits in the middle of the run table's header, after the panel
 * toggles, so it is their size and takes their accent tint while sound is
 * off; where they are listed by name (useNavDrawer) it is a named row too.
 */
export function DeviceMuteButton() {
  const { locked, unlock, deviceMuted, setDeviceMuted } = useAudioPlayer();
  const drawer = useNavDrawer();
  const toggle = () => {
    if (locked) unlock();
    setDeviceMuted(!deviceMuted);
  };
  const icon = deviceMuted ? <VolumeX /> : <Volume2 />;

  // Listed by name, as the panel toggles beside it are, in the hamburger's
  // drawer and behind the run table's Panels button.
  if (drawer) {
    return (
      <Button
        {...NAV_DRAWER_BUTTON}
        aria-label="Mute this device"
        aria-pressed={deviceMuted}
        color={deviceMuted ? "nav.accent" : "nav.icon"}
        bg={deviceMuted ? "nav.accentTint" : undefined}
        onClick={toggle}
      >
        {icon}
        Mute this device
      </Button>
    );
  }

  return (
    <IconButtonWithTooltip
      label="Mute this device"
      tooltip={deviceMuted ? "Sound is off on this device" : "Mute sound on this device"}
      aria-pressed={deviceMuted}
      boxSize="11"
      rounded="10px"
      color={deviceMuted ? "nav.accent" : "nav.icon"}
      bg={deviceMuted ? "nav.accentTint" : undefined}
      onClick={toggle}
    >
      {icon}
    </IconButtonWithTooltip>
  );
}
