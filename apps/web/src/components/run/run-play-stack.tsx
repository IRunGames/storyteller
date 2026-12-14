"use client";

import { Text } from "@chakra-ui/react";
import { Maximize2, Minimize2 } from "lucide-react";
import type { PictureUp, PlayStack } from "@/lib/scene-elements";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { PlayStackFrame } from "@/components/table-shell/play-stack-frame";
import { useSceneItemsContext } from "@/components/table-shell/scene-items-context";
import { RunNewElementPopover } from "./run-new-element-popover";
import type { ElementView } from "@/lib/element-view";
import { RunPlayCard } from "./run-play-card";
import { RunPlayPill } from "./run-play-pill";

type Props = {
  idStory: number;
  stack: PlayStack;
  /** Every stack's tag, in order, for the stacks menu on each pill's panel. */
  sceneTags: string[];
  /** The scene the table is on; null for none, which leaves out the +. */
  idStoryScene: number | null;
  /** The picture the storyteller last put up on the players' table, or null. */
  pictureUp?: PictureUp | null;
  /**
   * An item's tack or pin was pressed: one of its pictures goes up, or what
   * of it is up comes down. Left out away from the table, where the pills
   * have no tack.
   */
  onPictureUpChange?: (key: string, up: PictureUp | null) => void;
  /**
   * The stack takes the width it is given rather than its own: a column of
   * the scene's edit page, where the stacks are one under another.
   */
  fullWidth?: boolean;
  /** The scene is complete: each pill is there to read, with nothing that changes it. */
  locked?: boolean;
  /** The stack is widened to the whole play space (useWideStacks). */
  wide?: boolean;
  /**
   * The expand button was pressed: the stack is to be wide, or narrow again.
   * Left out, as on the scene's edit page, there is no button.
   */
  onWideChange?: (wide: boolean) => void;
  /**
   * How the scene's elements are drawn (useElementView): pills unless it
   * says cards, and then at its size.
   */
  elementView?: ElementView;
};

/**
 * One stack of the storyteller's play space: a scene tag, the + that makes
 * a new element filed under it, and the items it holds (playStacks says
 * which), in the frame every table draws its stacks in (PlayStackFrame).
 * Each item is a pill (RunPlayPill) on the panel colour, 45% see-through,
 * or, where the scene is on cards, a portrait card (RunPlayCard).
 * The pill blurs what is behind it, so the cover shows through as colour
 * without its detail fighting the text. The button before the + widens the
 * stack to the whole play space, its pills widened with it, side by side
 * only where the play space is wide enough for two of them, and back. Which stacks are wide is
 * the scene's (story_scenes.wide_tags), so the players' and the display
 * table draw them wide too, and the scene comes back as it was left. What
 * the + makes goes into the table's play space (useSceneItemsContext).
 */
export function RunPlayStack({
  idStory,
  stack,
  sceneTags,
  idStoryScene,
  pictureUp = null,
  onPictureUpChange,
  locked = false,
  fullWidth = false,
  wide = false,
  onWideChange,
  elementView,
}: Props) {
  const { put } = useSceneItemsContext();
  const cardSize = elementView?.view === "CARD" ? elementView.size : null;

  return (
    <PlayStackFrame
      title={stack.title}
      size="table"
      wide={wide}
      fullWidth={fullWidth}
      controls={
        <>
          {!fullWidth && onWideChange && (
            <IconButtonWithTooltip
              label={wide ? `Shrink ${stack.title}` : `Expand ${stack.title}`}
              onClick={() => onWideChange(!wide)}
            >
              {wide ? <Minimize2 /> : <Maximize2 />}
            </IconButtonWithTooltip>
          )}
          {/* No + on a complete scene, which takes nothing new: the action
              would refuse it anyway. */}
          {idStoryScene !== null && !locked && (
            <RunNewElementPopover
              idStory={idStory}
              idStoryScene={idStoryScene}
              tag={stack.tag}
              title={stack.title}
              onCreated={put}
            />
          )}
        </>
      }
      empty={
        <Text fontSize="sm" color="fg.muted">
          Nothing here yet.
        </Text>
      }
      items={stack.items}
      cards={cardSize !== null}
      renderItem={(item) => {
        const pill = {
          idStory,
          idStoryScene,
          item,
          stackTag: stack.tag,
          sceneStacks: sceneTags,
          pictureUp: pictureUp?.key === item.key ? pictureUp : null,
          onPictureUpChange,
          locked,
        };
        return cardSize === null ? (
          <RunPlayPill {...pill} />
        ) : (
          <RunPlayCard {...pill} size={cardSize} />
        );
      }}
    />
  );
}
