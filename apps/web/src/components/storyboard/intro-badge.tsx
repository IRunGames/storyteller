import { Badge } from "@chakra-ui/react";
import { SCENE_KIND_INTRO, type SceneKind } from "@/lib/scenes";

type Props = {
  /** The scene's kind; nothing is drawn unless it is an introduction. */
  kind: SceneKind | undefined;
  /** The scene lists' rows take the smaller one. */
  size?: "xs" | "sm";
};

/**
 * The mark an introduction scene carries wherever scenes are shown: the
 * storyboard's card, the library's Scenes column and the scene selectors.
 * A standard scene has none.
 */
export function IntroBadge({ kind, size = "sm" }: Props) {
  if (kind !== SCENE_KIND_INTRO) return null;
  return (
    <Badge size={size} variant="solid" colorPalette="purple" flexShrink="0">
      Intro
    </Badge>
  );
}
