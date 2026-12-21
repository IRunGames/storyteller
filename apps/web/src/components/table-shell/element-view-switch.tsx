"use client";

import { useId, type ReactNode } from "react";
import { Box, HStack, Menu, Portal } from "@chakra-ui/react";
import { ChevronDown, Monitor, RectangleVertical, Rows3 } from "lucide-react";
import { CARD_SIZES, type CardSize, type ElementView, type PlayerView } from "@/lib/element-view";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { useNarrowerThan } from "@/hooks/use-narrower-than";
import { glass } from "@/theme";

const VIEWS: Record<PlayerView, { label: string; icon: ReactNode }> = {
  TEXT: { label: "Big text", icon: <Monitor /> },
  PILL: { label: "Pills", icon: <Rows3 /> },
  CARD: { label: "Cards", icon: <RectangleVertical /> },
};

const SIZES: Record<CardSize, { label: string; letter: string }> = {
  SMALL: { label: "Small", letter: "S" },
  MEDIUM: { label: "Medium", letter: "M" },
  LARGE: { label: "Large", letter: "L" },
  XLARGE: { label: "Extra large", letter: "XL" },
};

// Chakra's lg: at md and below the four sizes have no room beside the
// views, and go behind a chevron.
const SIZES_FOLD_REM = 64;

type Props = {
  /** The views offered, in order: the storyteller's two, or a player's three. */
  views: readonly PlayerView[];
  /** The view in use. */
  value: PlayerView;
  /** The cards' size: the one in use on Cards, and the one Cards is chosen with from another view. */
  size: CardSize;
  /**
   * What the storyteller suggests, on a player's switch: its view is marked,
   * and its size while it is Cards, so the player sees which choice follows
   * the storyteller. Left out on the storyteller's own switch.
   */
  suggested?: ElementView;
  /** A view or a size was pressed: the view and the size to draw from now on. */
  onChange: (view: PlayerView, size: CardSize) => void;
};

/**
 * The switch in the upper right of a play space: how its elements are
 * drawn, as pills or as portrait cards, and for a player as big text too,
 * with the cards' four sizes after it while Cards is in use. The
 * storyteller's writes the scene (useElementView); a player's writes their
 * own choice for the story (usePlayerView). It only says what was pressed.
 *
 * Icon-only choices, so each group is buttons with role="radio" in a
 * radiogroup, the checked one solid (docs/standards.md). On the panel
 * colour, part see-through, as the scene's title is, since it sits over the
 * cover.
 *
 * On a window narrower than 64rem the sizes are not laid out in a row: a
 * chevron after the views opens them as a menu, the one in use checked, so
 * the switch stays the width of its views.
 */
export function ElementViewSwitch({ views, value, size, suggested, onChange }: Props) {
  const suggestedSize = suggested?.view === "CARD" ? suggested.size : null;
  const sizesFolded = useNarrowerThan(SIZES_FOLD_REM);
  const sizesTriggerId = useId();

  return (
    <HStack gap="1" flexShrink="0" rounded="full" css={glass} p="0.5">
      <HStack role="radiogroup" aria-label="View" gap="0">
        {views.map((view) => {
          const isSuggested = suggested?.view === view;
          return (
            <Box key={view} position="relative">
              <IconButtonWithTooltip
                label={VIEWS[view].label}
                tooltip={isSuggested ? `${VIEWS[view].label}, the storyteller's choice` : undefined}
                role="radio"
                aria-checked={value === view}
                variant={value === view ? "solid" : "ghost"}
                data-suggested={isSuggested ? "true" : undefined}
                onClick={() => onChange(view, size)}
              >
                {VIEWS[view].icon}
              </IconButtonWithTooltip>
              {isSuggested && <SuggestedMark />}
            </Box>
          );
        })}
      </HStack>
      {value === "CARD" && sizesFolded && (
        <Menu.Root positioning={{ placement: "bottom-end" }} ids={{ trigger: sizesTriggerId }}>
          <IconButtonWithTooltip
            label={`Card size: ${SIZES[size].label}`}
            tooltip="Card size"
            variant="ghost"
            menuTrigger={sizesTriggerId}
          >
            <ChevronDown />
          </IconButtonWithTooltip>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                <Menu.RadioItemGroup
                  value={size}
                  onValueChange={(details) => onChange("CARD", details.value as CardSize)}
                >
                  {CARD_SIZES.map((one) => (
                    <Menu.RadioItem key={one} value={one}>
                      <Menu.ItemIndicator />
                      {SIZES[one].label}
                      {suggestedSize === one && ", the storyteller's choice"}
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioItemGroup>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      )}
      {value === "CARD" && !sizesFolded && (
        <HStack role="radiogroup" aria-label="Card size" gap="0">
          {CARD_SIZES.map((one) => {
            const isSuggested = suggestedSize === one;
            return (
              <Box key={one} position="relative">
                <IconButtonWithTooltip
                  label={SIZES[one].label}
                  tooltip={
                    isSuggested ? `${SIZES[one].label}, the storyteller's choice` : undefined
                  }
                  role="radio"
                  aria-checked={size === one}
                  variant={size === one ? "solid" : "ghost"}
                  data-suggested={isSuggested ? "true" : undefined}
                  fontSize="xs"
                  fontWeight="semibold"
                  onClick={() => onChange("CARD", one)}
                >
                  {SIZES[one].letter}
                </IconButtonWithTooltip>
                {isSuggested && <SuggestedMark />}
              </Box>
            );
          })}
        </HStack>
      )}
    </HStack>
  );
}

/**
 * A dot at the corner of the option the storyteller suggests. Decoration:
 * the option's tooltip says it in words, and the pointer goes through it to
 * the button.
 */
function SuggestedMark() {
  return (
    <Box
      position="absolute"
      top="0.5"
      right="0.5"
      boxSize="1.5"
      rounded="full"
      bg="run.initialName"
      pointerEvents="none"
      aria-hidden
    />
  );
}
