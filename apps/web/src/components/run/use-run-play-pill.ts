"use client";

import { useState } from "react";
import {
  DEFAULT_ELEMENT_SHOWING,
  elementIdOf,
  isElementShowing,
  pillText,
  SCENE_ELEMENT_DISABLED,
  SCENE_ELEMENT_HIDDEN,
  SCENE_ELEMENT_SHOWN,
  SCENE_ELEMENT_TAPPED,
  withShowing,
  type ElementShowing,
  type PictureUp,
  type SceneItem,
  type SceneElementStatus,
} from "@/lib/scene-elements";
import {
  sa_pulseSceneElement,
  sa_setSceneElementShowing,
  sa_setSceneElementShowInfo,
  sa_setSceneElementStatus,
} from "@/components/scene-elements/actions";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { useSceneItemsContext } from "@/components/table-shell/scene-items-context";
import { CHANGE_FAILED } from "@/lib/messages";
import type { PictureState } from "@/lib/annotations";

/** What the storyteller's pill and its card are both given. */
export type RunPlayPillProps = {
  idStory: number;
  /** The scene the table is on; null for none. */
  idStoryScene: number | null;
  item: SceneItem;
  /** The tag of the stack this pill is drawn in; null for the Default stack. */
  stackTag: string | null;
  /** Every stack of the scene, in order, which the panel's stacks menu offers. */
  sceneStacks: string[];
  /**
   * Which of this pill's pictures the storyteller last put up on the
   * players' table, if one is: the thumbnail's glow and tack show it, and
   * the pin in the full-size preview while that picture is shown. The
   * table's state, not the item's: a pulse is not written anywhere
   * (sa_pulseSceneElement), and one picture is up at a time, so the table
   * keeps the one.
   */
  pictureUp?: PictureUp | null;
  /**
   * The tack or the pin was pressed: one of the pill's pictures goes up, or
   * what is up comes down (null), or goes back after a refusal. Left out
   * where there is no table to put it up on, such as a scene's edit page,
   * and the pill then has neither.
   */
  onPictureUpChange?: (key: string, up: PictureUp | null) => void;
  /**
   * The scene is complete: the pill is there to read. Its name is plain,
   * its info toggle only says which way it is, it has no status menu, tack
   * or +, and its panel opens locked, with nothing that edits.
   */
  locked?: boolean;
};

/** The pill with its picture marked annotated, or not. */
export function withAnnotated(item: SceneItem, annotated: boolean): SceneItem {
  const { annotated: _was, ...rest } = item;
  return annotated ? { ...rest, annotated: true } : rest;
}

/**
 * The pill with its picture as read back by its annotation controls: shown
 * as the players see it once its copy is rendered, saying so when that copy
 * shows nothing or has fog on it anywhere, and marked annotated.
 */
export function withPicture(item: SceneItem, picture: PictureState): SceneItem {
  const { fogCovered: _was, fogActive: _wasActive, ...rest } = item;
  return withAnnotated(
    {
      ...rest,
      imageUrl: picture.shownUrl ?? item.imageUrl,
      ...(picture.fogCovered ? { fogCovered: true } : {}),
      ...(picture.fogActive ? { fogActive: true } : {}),
    },
    picture.isAnnotated,
  );
}

/**
 * Everything the storyteller's pill knows and does about its item, apart
 * from how it is drawn: what the item's scene status makes of it, what is
 * open under or beside it, and each change it can make to its link, shown
 * at once and put back if the action refuses. The pill (RunPlayPill) and
 * the portrait card (RunPlayCard) both draw from it, so the two views of an
 * element offer the same things and behave alike.
 */
export function useRunPlayPill({
  idStory,
  idStoryScene,
  item,
  pictureUp = null,
  onPictureUpChange,
  locked = false,
}: RunPlayPillProps) {
  const { replace, setImage, setStatus } = useSceneItemsContext();
  const status = item.sceneStatus;
  const linked = status !== undefined && idStoryScene !== null;
  // What may be pressed to change the link: linked, and the scene not complete.
  const live = linked && !locked;
  const isHidden = status === SCENE_ELEMENT_HIDDEN;
  const isDisabled = status === SCENE_ELEMENT_DISABLED;
  const isTapped = status === SCENE_ELEMENT_TAPPED;
  // The column's default, for a link the page holds without having read it.
  const showInfo = item.showInfo ?? true;
  // What is open under the pill: the whole panel, its stat blocks, or nothing.
  const [open, setOpen] = useState<"about" | "stats" | null>(null);
  const toggle = (which: "about" | "stats") =>
    setOpen((current) => (current === which ? null : which));
  const rolls = item.hasStatBlocks === true && item.idSceneElement !== undefined;
  // The link the pill stands for, with everything its actions name: an
  // element may be in the scene more than once, so the actions name the
  // link, not the element. Null for an element the page alone holds, whose
  // handlers below do nothing.
  const link =
    status !== undefined && idStoryScene !== null && item.idSceneElement !== undefined
      ? { idStoryScene, idSceneElement: item.idSceneElement, status }
      : null;
  function linkIds(): [idStoryScene: number, idSceneElement: number] {
    if (!link) throw new Error("The element is not linked to the scene.");
    return [link.idStoryScene, link.idSceneElement];
  }

  // Every change to the link is shown at once and goes back if the action
  // refuses (useOptimisticAction); the table owns the item, so each tells
  // the play space what to show rather than keeping a copy here.
  // What of this pill is up on the players' table: the picture it shows
  // (idAttachment null) or another of the element's, from the preview's pin.
  const up = pictureUp?.key === item.key ? pictureUp : null;
  const [, chooseUp] = useOptimisticAction<PictureUp | null>(
    up,
    (next) =>
      sa_pulseSceneElement(
        idStory,
        ...linkIds(),
        !next
          ? { action: "preview.close" }
          : next.idAttachment === null
            ? { action: "preview.open" }
            : { action: "preview.open", idAttachment: next.idAttachment },
      ),
    {
      onShow: (shown) => onPictureUpChange?.(item.key, shown),
      failed: "That could not be sent. Try again.",
    },
  );
  // The tack: the pill's picture goes up, or whatever of it is up comes down.
  function toggleImage() {
    if (!link || !onPictureUpChange) return;
    chooseUp(up ? null : { key: item.key, idAttachment: null });
  }
  // The pin over the preview: the picture shown goes up, or comes down if it is the one up.
  function togglePinned(idAttachment: number | null) {
    if (!link || !onPictureUpChange) return;
    chooseUp(up?.idAttachment === idAttachment ? null : { key: item.key, idAttachment });
  }

  const [, chooseStatus] = useOptimisticAction<string>(
    link?.status ?? SCENE_ELEMENT_SHOWN,
    async (next) => {
      const result = await sa_setSceneElementStatus(idStory, ...linkIds(), next);
      return result.ok ? { ok: true, value: result.status } : result;
    },
    { onShow: (next) => setStatus(item.key, next), failed: CHANGE_FAILED },
  );
  function pickStatus(next: SceneElementStatus) {
    if (!link || next === link.status) return;
    chooseStatus(next);
  }

  const [, chooseInfo] = useOptimisticAction(
    showInfo,
    (next) => sa_setSceneElementShowInfo(idStory, ...linkIds(), next),
    { onShow: (next) => replace({ ...item, showInfo: next }), failed: CHANGE_FAILED },
  );
  function toggleInfo() {
    if (!link) return;
    chooseInfo(!showInfo);
  }

  // The name's dropdown: which of the element's fields the pill shows.
  const [, chooseShowing] = useOptimisticAction<ElementShowing>(
    item.showing ?? DEFAULT_ELEMENT_SHOWING,
    (next) => sa_setSceneElementShowing(idStory, ...linkIds(), next),
    { onShow: (next) => replace(withShowing(item, next)), failed: CHANGE_FAILED },
  );
  function pickShowing(next: string) {
    if (!link || !isElementShowing(next) || next === item.showing) return;
    chooseShowing(next);
  }

  // The element's own picture, picked from the + of a pill that shows
  // none: the element's, so every pill of it shows it, as one given in the
  // panel's story part does (setImage).
  function pickElementPicture(imageUrl: string, picture: PictureState | null) {
    setImage(
      elementIdOf(item),
      picture?.shownUrl ?? imageUrl,
      picture?.isAnnotated === true,
      picture?.fogCovered === true,
      picture?.fogActive === true,
    );
  }

  const fields = item.fields;
  const highlighted = fields && item.showing ? pillText(fields, item.showing).highlighted : false;

  return {
    status,
    linked,
    live,
    isHidden,
    isDisabled,
    isTapped,
    showInfo,
    open,
    toggle,
    close: () => setOpen(null),
    rolls,
    up,
    canPin: onPictureUpChange !== undefined,
    toggleImage,
    togglePinned,
    pickStatus,
    toggleInfo,
    pickShowing,
    highlighted,
    pickElementPicture,
  };
}
