"use client";

import { chakra, Menu, Portal, Text } from "@chakra-ui/react";
import { ChevronDown } from "lucide-react";
import { ELEMENT_SHOWING, type SceneItem } from "@/lib/scene-elements";

type Props = {
  item: SceneItem;
  /** The link may be changed: the name is then the dropdown of what it shows. */
  live: boolean;
  /** Switched off in the scene: no highlight over the grey italics. */
  isDisabled: boolean;
  /** The name shown is not the element's name proper (pillText). */
  highlighted: boolean;
  /** A field was chosen from the dropdown. */
  onPick: (field: string) => void;
};

/**
 * The name on the storyteller's pill and on its card: plain where nothing
 * can be changed or the page alone holds the item, and otherwise the
 * trigger of a dropdown of the element's fields.
 */
export function RunPillName({ item, live, isDisabled, highlighted, onPick }: Props) {
  const fields = item.fields;
  return (
    <>
      {!live || !fields ? (
        <Text
          fontWeight={highlighted ? "bold" : "medium"}
          color={highlighted && !isDisabled ? "run.initialName" : undefined}
          truncate
        >
          {item.label}
        </Text>
      ) : (
        // The name is the dropdown's trigger: it lists each of the
        // element's fields as field:value, and the one chosen is what the
        // pill shows in this scene. Anything but the name proper is bold
        // in the second highlight, so the storyteller sees at a glance the
        // players know it by something else. Only as wide as the name, so
        // the empty end of the pill does not open it.
        <Menu.Root positioning={{ placement: "bottom-start" }}>
          <Menu.Trigger asChild>
            <chakra.button
              type="button"
              display="flex"
              alignItems="center"
              gap="1"
              minW="0"
              maxW="full"
              alignSelf="flex-start"
              textAlign="start"
              cursor="pointer"
              color={highlighted && !isDisabled ? "run.initialName" : undefined}
              fontWeight={highlighted ? "bold" : "medium"}
              rounded="sm"
              aria-label={`${item.label}, choose what the pill shows`}
              _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
            >
              <Text as="span" truncate>
                {item.label}
              </Text>
              {/* The caret says the name is a select. It never shrinks, so
                      a long name truncates before the caret is pushed off. */}
              <chakra.span display="inline-flex" flexShrink="0" aria-hidden>
                <ChevronDown size={14} />
              </chakra.span>
            </chakra.button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                <Menu.RadioItemGroup value={item.showing} onValueChange={(e) => onPick(e.value)}>
                  {ELEMENT_SHOWING.map((field) => (
                    // A field the element has left empty cannot be shown,
                    // so it is listed but not offered.
                    <Menu.RadioItem key={field} value={field} disabled={!fields[field]}>
                      <Menu.ItemIndicator />
                      <Menu.ItemText>
                        {field}:{fields[field] || "—"}
                      </Menu.ItemText>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioItemGroup>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      )}
    </>
  );
}
