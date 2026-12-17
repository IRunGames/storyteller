"use client";

import { useCallback, useRef, useState } from "react";
import { useLatest } from "@/hooks/use-latest";
import { applyStoryEvent, type PlayScene } from "@/lib/play-scene";
import type { SceneText } from "@/lib/scenes";
import type { StoryEvent } from "@/lib/realtime/events";
import { sa_getPlayScene } from "@/components/play/actions";
import { useStoryChannel, type ChannelHandlers, type ChannelState } from "./use-story-channel";

/** A pulse about one element of the scene the table is on, as it came over the topic. */
export type ScenePulseEvent = Extract<StoryEvent, { type: "scene_element.custom" }>;

/**
 * The scene the players' table shows, kept up to date from the story's
 * state topic. It starts from what the page loaded, applies each message
 * as it comes (applyStoryEvent), and loads the scene afresh whenever a
 * message says more changed than it can absorb, and on every connection,
 * since a message may have gone by while it was not listening. A pulse
 * (scene_element.custom) changes nothing held; one about the scene the
 * table is on is handed to `onPulse` for the table to act on, and word that
 * the shared story resources changed (resources.changed) to
 * `onResourcesChange`, for the header's resources menu. A reload that fails
 * is handed to `onReloadFailed`, if given, and otherwise ignored: the next
 * message or connection loads it again. `loads` counts the loads kept, for a
 * panel that must read again whenever the scene was loaded, as the intro's
 * recap does: a load answers the same scene id with a fresh object, and an
 * element's event replaces the object too, so neither can say it.
 */
export function usePlayScene(
  idStory: number,
  initial: PlayScene,
  onPulse?: (event: ScenePulseEvent) => void,
  options?: Pick<ChannelHandlers, "onChat" | "onConnect"> & {
    onReloadFailed?: () => void;
    onResourcesChange?: () => void;
  },
): {
  scene: PlayScene;
  loads: number;
  channel: ChannelState;
  setSceneText: (text: SceneText) => void;
  setElementNotes: (idElement: number, notes: string | null) => void;
  setElementStatus: (idSceneElement: number, status: string) => void;
} {
  const [scene, setScene] = useState(initial);
  const [loads, setLoads] = useState(0);
  // A new story under the same table starts from that story's scene. Set
  // during render, the way React asks for state that follows a prop, so no
  // frame shows the old story's scene.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setScene(initial);
  }
  // The latest scene for the message handler, which the channel holds
  // across renders and would otherwise apply events to a stale one.
  const sceneRef = useLatest(scene);
  // Only the newest reload's answer is kept, so two in flight cannot land
  // out of order and leave the older scene showing.
  const reloads = useRef(0);

  // The latest onReloadFailed and onResourcesChange, held as onPulse is below.
  const onReloadFailedRef = useLatest(options?.onReloadFailed);
  const onResourcesChangeRef = useLatest(options?.onResourcesChange);

  const reload = useCallback(async () => {
    const number = ++reloads.current;
    let next: PlayScene | null;
    try {
      next = await sa_getPlayScene(idStory);
    } catch {
      onReloadFailedRef.current?.();
      return;
    }
    if (next && number === reloads.current) {
      setScene(next);
      setLoads((count) => count + 1);
    }
  }, [idStory, onReloadFailedRef]);

  // The latest onPulse, held the way the scene is, so the channel's handler
  // never calls a stale one.
  const onPulseRef = useLatest(onPulse);

  const onEvent = useCallback(
    (event: StoryEvent) => {
      const { scene: next, refetch } = applyStoryEvent(sceneRef.current, event);
      if (refetch) {
        void reload();
      } else if (next !== sceneRef.current) {
        setScene(next);
      }
      if (
        event.type === "scene_element.custom" &&
        event.idStoryScene === sceneRef.current.scene?.idStoryScene
      ) {
        onPulseRef.current?.(event);
      }
      if (event.type === "resources.changed") onResourcesChangeRef.current?.();
    },
    [reload, sceneRef, onPulseRef, onResourcesChangeRef],
  );

  // The chat rides on the same connection (useStoryChannel): its lines go
  // to the table's chat, and each connection reloads it beside the scene.
  const channel = useStoryChannel(idStory, {
    onEvent,
    onChat: options?.onChat,
    onConnect: () => {
      void reload();
      options?.onConnect?.();
    },
  });

  // The scene's text as the panel just saved it, kept at once rather than
  // waiting for the topic to say the scene changed.
  const setSceneText = useCallback(
    (text: SceneText) =>
      setScene((current) =>
        current.scene ? { ...current, scene: { ...current.scene, text } } : current,
      ),
    [],
  );

  // An element's notes as a pill's popover just saved them, the same way;
  // the topic's copy of the element, when it comes, says the same.
  const setElementNotes = useCallback(
    (idElement: number, notes: string | null) =>
      setScene((current) => ({
        ...current,
        items: current.items.map((item) =>
          item.element.idElement === idElement
            ? { ...item, element: { ...item.element, notes } }
            : item,
        ),
      })),
    [],
  );

  // A link's status as a pill just moved it (a card untapped), the same way;
  // by the link, since an element may be in the scene more than once.
  const setElementStatus = useCallback(
    (idSceneElement: number, status: string) =>
      setScene((current) => ({
        ...current,
        items: current.items.map((item) =>
          item.sceneElement.idSceneElement === idSceneElement
            ? { ...item, sceneElement: { ...item.sceneElement, status } }
            : item,
        ),
      })),
    [],
  );

  return { scene, loads, channel, setSceneText, setElementNotes, setElementStatus };
}
