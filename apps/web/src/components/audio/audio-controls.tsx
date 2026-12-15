"use client";

import { useId, useState, type ReactNode } from "react";
import { HStack, Popover, Portal, Slider, Stack, Switch, Text } from "@chakra-ui/react";
import { Pause, Play, Repeat, Volume2, VolumeX } from "lucide-react";
import type { TrackProgress } from "@/lib/audio-engine";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";

export type AudioControlsProps = {
  /** Where the track is, from the table's player (useTrackProgress); null before it has one. */
  progress: TrackProgress | null;
  loop: boolean;
  /** The table's level, 0 to 100. */
  volume: number;
  /**
   * pill: one line, the volume behind a button. card: the bar on a line of
   * its own, then where it is and loop, then the volume and Play for players
   * in place. compact, a small card's: one line, as a pill's without where
   * the track is, since a small card has neither the width for that nor
   * the height for a second line.
   */
  size?: "pill" | "card" | "compact";
  /** An Audio element with no file yet: everything is drawn, and nothing does anything. */
  disabled?: boolean;
  /** Absent where the table does not command the sound (the players'): no play button. */
  onPlayPause?: () => void;
  /** Absent: the bar only follows the track. */
  onSeek?: (seconds: number) => void;
  /** Absent: loop is shown, and cannot be pressed. */
  onLoop?: (loop: boolean) => void;
  /** Every step of a volume drag, so the change is heard at once. */
  onVolume: (volume: number) => void;
  /** The drag let go, or a key pressed: where the volume came to rest. */
  onVolumeEnd?: (volume: number) => void;
  /** The run screen's Play for players switch; absent where nothing reaches the players. */
  forPlayers?: { value: boolean; onChange: (value: boolean) => void };
  /** The last change refused, said under the controls until the next. */
  error?: string | null;
};

/** Seconds as m:ss. */
function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * An audio element's controls, drawn the same on every table and in the
 * library: play or pause, the track's progress as a bar, where it is and how
 * long it runs, loop, and volume, with the run screen's Play for players
 * switch where it applies. Presentation only: whoever draws it hands in the
 * player's reading of the track (progress) and what each control does, so
 * the run screen, the players' table and the library each decide that for
 * themselves. What is left out says what a table may not do: no
 * onPlayPause, no play button; no onSeek, a bar that only follows; no
 * onLoop, a loop that only shows.
 *
 * The bar is seeked once the drag lets go, not at every step, so a drag
 * across a track is one seek at every table rather than dozens; it shows
 * where the drag is while it goes. The volume is told at every step, so it
 * is heard at once, and again where it came to rest (onVolumeEnd), for a
 * caller that saves it.
 */
export function AudioControls({
  progress,
  loop,
  volume,
  size = "pill",
  disabled = false,
  onPlayPause,
  onSeek,
  onLoop,
  onVolume,
  onVolumeEnd,
  forPlayers,
  error,
}: AudioControlsProps) {
  // Where a drag along the bar is, while it goes; null otherwise.
  const [seeking, setSeeking] = useState<number | null>(null);
  const playing = progress?.playing === true;
  const duration = progress?.duration ?? null;
  const known = duration !== null && duration > 0;
  const position = seeking ?? Math.min(progress?.position ?? 0, known ? duration : Infinity);
  const seekable = onSeek !== undefined && known && !disabled;
  // A size down on a small card, whose one line is otherwise a few pixels
  // wider than the card.
  const buttonSize = size === "compact" ? "2xs" : "xs";

  // aria-disabled rather than disabled, so a button with nothing to play
  // stays in reach and its tooltip still opens (docs/standards.md, UI);
  // each press checks and refuses.
  const playButton = onPlayPause && (
    <IconButtonWithTooltip
      label={playing ? "Pause" : "Play"}
      size={buttonSize}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onPlayPause();
      }}
    >
      {playing ? <Pause /> : <Play />}
    </IconButtonWithTooltip>
  );

  const bar = (
    <Slider.Root
      size="sm"
      flex="1"
      minW={size === "compact" ? "8" : "12"}
      min={0}
      // A track whose length is not yet known has nowhere to seek to.
      max={known ? duration : 1}
      step={1}
      value={[known ? position : 0]}
      // Read-only rather than disabled, with no file as with no onSeek, so
      // the thumb stays in reach (docs/standards.md, UI): zag drops a
      // disabled slider from the tab order.
      readOnly={!seekable}
      onValueChange={(details) => setSeeking(details.value[0])}
      onValueChangeEnd={(details) => {
        setSeeking(null);
        if (seekable) onSeek(details.value[0]);
      }}
    >
      <Slider.Label srOnly>Position</Slider.Label>
      <Slider.Control>
        <Slider.Track>
          <Slider.Range />
        </Slider.Track>
        <Slider.Thumb index={0}>
          <Slider.HiddenInput />
        </Slider.Thumb>
      </Slider.Control>
    </Slider.Root>
  );

  const time = (
    <Text
      fontSize="xs"
      color="fg.muted"
      fontVariantNumeric="tabular-nums"
      whiteSpace="nowrap"
      flexShrink="0"
    >
      {formatTime(position)} / {known ? formatTime(duration) : "-:--"}
    </Text>
  );

  const loopButton = (
    <IconButtonWithTooltip
      label="Loop"
      size={buttonSize}
      aria-pressed={loop}
      // Shown on a table that does not command the sound too, to say
      // whether it will come round again, without being pressable there.
      aria-disabled={disabled || !onLoop}
      // Solid while on, as the pill's info toggle is.
      variant={loop ? "solid" : "ghost"}
      onClick={() => {
        if (!disabled && onLoop) onLoop(!loop);
      }}
    >
      <Repeat />
    </IconButtonWithTooltip>
  );

  const VolumeIcon = volume === 0 ? VolumeX : Volume2;
  const volumeSlider = (
    <VolumeSlider
      volume={volume}
      disabled={disabled}
      onVolume={onVolume}
      onVolumeEnd={onVolumeEnd}
    />
  );

  const volumeBehindButton = (
    <VolumePopover icon={<VolumeIcon />} size={buttonSize} disabled={disabled}>
      {volumeSlider}
      {forPlayers && <PlayForPlayersSwitch {...forPlayers} />}
    </VolumePopover>
  );

  if (size === "pill") {
    return (
      <Stack gap="1" w="full">
        <HStack gap="1" w="full" minW="0">
          {playButton}
          {bar}
          {time}
          {loopButton}
          {volumeBehindButton}
        </HStack>
        <FormError message={error} size="sm" />
      </Stack>
    );
  }

  if (size === "compact") {
    // Packed close: a small card's bar is a few pixels from overflowing.
    return (
      <Stack gap="1" w="full">
        <HStack gap="0.5" w="full" minW="0">
          {playButton}
          {bar}
          {loopButton}
          {volumeBehindButton}
        </HStack>
        <FormError message={error} size="sm" />
      </Stack>
    );
  }

  // A card is narrower than a pill and taller, so its controls go on lines
  // that each fit a medium card's width.
  return (
    <Stack gap="0.5" w="full">
      <HStack gap="1" w="full" minW="0">
        {playButton}
        {bar}
      </HStack>
      <HStack gap="1" w="full" minW="0" justify="space-between">
        {time}
        {loopButton}
      </HStack>
      <HStack gap="1" w="full" minW="0" color="fg.muted">
        {/* Decoration: the slider beside it names itself. */}
        <VolumeIcon size={14} />
        {volumeSlider}
      </HStack>
      {forPlayers && <PlayForPlayersSwitch {...forPlayers} disabled={disabled} />}
      <FormError message={error} size="sm" />
    </Stack>
  );
}

/** The volume, 0 to 100: told at every step and where it came to rest. */
function VolumeSlider({
  volume,
  disabled,
  onVolume,
  onVolumeEnd,
}: Pick<AudioControlsProps, "volume" | "disabled" | "onVolume" | "onVolumeEnd">) {
  return (
    <Slider.Root
      size="sm"
      flex="1"
      minW="12"
      min={0}
      max={100}
      step={1}
      value={[volume]}
      // Read-only with no file, for the reason the bar is.
      readOnly={disabled}
      onValueChange={(details) => onVolume(details.value[0])}
      onValueChangeEnd={(details) => onVolumeEnd?.(details.value[0])}
    >
      <Slider.Label srOnly>Volume</Slider.Label>
      <Slider.Control>
        <Slider.Track>
          <Slider.Range />
        </Slider.Track>
        <Slider.Thumb index={0}>
          <Slider.HiddenInput />
        </Slider.Thumb>
      </Slider.Control>
    </Slider.Root>
  );
}

/**
 * A pill's volume button and the small panel it opens, with the volume and
 * anything else that goes with it (the run screen's Play for players). With
 * no file there is nothing to open.
 */
function VolumePopover({
  icon,
  size,
  disabled,
  children,
}: {
  icon: ReactNode;
  size: "2xs" | "xs";
  disabled: boolean;
  children: ReactNode;
}) {
  const triggerId = useId();
  if (disabled) {
    return (
      <IconButtonWithTooltip label="Volume" size={size} aria-disabled>
        {icon}
      </IconButtonWithTooltip>
    );
  }
  return (
    // Not lazyMount: zag only links the dialog to its Popover.Title when the
    // title is in the page as the machine starts (tags-popover.tsx).
    <Popover.Root ids={{ trigger: triggerId }} positioning={{ placement: "top" }}>
      <IconButtonWithTooltip label="Volume" size={size} popoverTrigger={triggerId}>
        {icon}
      </IconButtonWithTooltip>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="60">
            <Popover.Body>
              <Stack gap="3">
                <Popover.Title fontSize="sm" fontWeight="semibold">
                  Volume
                </Popover.Title>
                {children}
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/**
 * The run screen's switch for whether an audio element's controls act for
 * the players too, or for the storyteller alone: on a card, in a pill's
 * volume panel, and in the element panel.
 */
export function PlayForPlayersSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Switch.Root
      size="sm"
      checked={value}
      disabled={disabled}
      onCheckedChange={(details) => onChange(details.checked)}
    >
      {/* Chakra renders a checkbox input; role="switch" is the ARIA pattern
          for an on/off toggle and what tests query. */}
      <Switch.HiddenInput role="switch" />
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
      <Switch.Label>Play for players</Switch.Label>
    </Switch.Root>
  );
}
