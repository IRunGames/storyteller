import { Button, HStack } from "@chakra-ui/react";
import { AUDIO_MODES, AUDIO_MODE_LABELS, type AudioMode } from "@/lib/audio";

type Props = {
  /** The mode chosen; null reads as none chosen, which the schema refuses for Audio. */
  value: AudioMode | null;
  onChange: (mode: AudioMode) => void;
  onBlur?: () => void;
};

/**
 * How an Audio element plays, on the board's element form and the run
 * page's: Effect or Background, as two buttons with role="radio" in a
 * radiogroup (docs/standards.md), the chosen one solid. Buttons rather than
 * a RadioGroup so the pair reads as the one choice it is, at a glance, in
 * both forms; react-hook-form holds the value through a Controller.
 */
export function AudioModeChoice({ value, onChange, onBlur }: Props) {
  return (
    <HStack role="radiogroup" aria-label="Plays as" gap="2">
      {AUDIO_MODES.map((mode) => (
        <Button
          key={mode}
          size="sm"
          role="radio"
          aria-checked={value === mode}
          variant={value === mode ? "solid" : "outline"}
          onClick={() => onChange(mode)}
          onBlur={onBlur}
        >
          {AUDIO_MODE_LABELS[mode]}
        </Button>
      ))}
    </HStack>
  );
}
