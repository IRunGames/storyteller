"use client";

import { useCallback, useMemo, useState } from "react";
import {
  DEFAULT_ELEMENT_SHOWING,
  elementIdOf,
  playItemKey,
  withShowing,
  type SceneItem,
} from "@/lib/scene-elements";
import { DEFAULT_AUDIO_MODE, type AudioMode } from "@/lib/audio";
import type { ElementDetail } from "@/lib/run";

/**
 * Everything in a table's play space and every way it changes, which the
 * table hands down through SceneItemsProvider so a pill, its panel and the
 * library change the one list without being handed a callback for each
 * change (scene-items-context.tsx).
 */
export type SceneItems = {
  /** What is in the play space, in the order it was brought in. */
  items: SceneItem[];
  /** The space read afresh: what it holds now, in place of everything. */
  load: (items: SceneItem[]) => void;
  /** Something brought in; an item already in play stays where it is rather than going in twice. */
  put: (item: SceneItem) => void;
  /** An item taken off the play space, by key. */
  remove: (key: string) => void;
  /**
   * One link taken out of the scene: its pill goes, and an element in the
   * scene twice keeps its other pill.
   */
  removeLink: (idSceneElement: number) => void;
  /**
   * An item edited or moved, in place. Matched by its link rather than its
   * key, which carries the kind: an edit that changes the kind comes back
   * under a new key. A link is one pill, so the element's other copies in
   * the scene are left as they were; something the page alone holds has no
   * link and is matched by its element.
   */
  replace: (item: SceneItem) => void;
  /**
   * An element's picture changed, or whether it is annotated: its pill, if it
   * is in play, shows the new one, and opens the annotator from it while it
   * is annotated (annotated, false unless said), with "Image is covered in
   * fog" over it while it is a players' copy that shows nothing (fogCovered,
   * false unless said), and its full-size preview marked "FOG OF WAR ACTIVE"
   * while that copy has fog on it anywhere (fogActive, false unless said).
   */
  setImage: (
    idElement: number,
    imageUrl: string | null,
    annotated?: boolean,
    fogCovered?: boolean,
    fogActive?: boolean,
  ) => void;
  /**
   * How many pictures a link has of its own (`scene`, its pill alone) or an
   * element of its own (`element`, every pill of it in play), as the panel's
   * pictures last counted them (SceneItem.pictureCounts).
   */
  setPictureCount: (
    of: { part: "scene"; idSceneElement: number } | { part: "element"; idElement: number },
    count: number,
  ) => void;
  /**
   * An element edited as the story holds it: its pill, if it is in play,
   * takes the new fields and the element's picture, marked annotated,
   * covered in fog and with fog active as that picture is, keeps the field
   * it was showing, and moves under its new kind's key if the kind changed;
   * an Audio element's sound follows its mode and its file, and goes with
   * the kind.
   */
  editElement: (element: ElementDetail) => void;
  /**
   * An Audio element's file chosen, uploaded or taken off in the element
   * panel's audio field, which is no edit of the element: every pill of it
   * plays the new file, stopped at its start, or none (url null). `mode` is
   * the element's, for a pill that had no file to take it from.
   */
  setAudio: (idElement: number, url: string | null, mode: AudioMode) => void;
  /** An item's status in the scene, by key. */
  setStatus: (key: string, status: string) => void;
  /**
   * A link's status, info toggle or health changed from its panel or its
   * stats, by the link: an element may be in the scene more than once, and
   * the change is one pill's. A health of undefined takes the drop away.
   */
  patchLink: (
    idSceneElement: number,
    change: Pick<Partial<SceneItem>, "sceneStatus" | "showInfo" | "health">,
  ) => void;
  /**
   * Manage stacks saved with renames: a renamed stack takes its pills with
   * it, as the action took their links.
   */
  renameTags: (renamed: (tag: string) => string) => void;
};

/**
 * A pill's sound once its element plays the file at `url` (null for none):
 * as it was for the same file, in the mode given; for another file, that
 * file stopped at its start, keeping the link's loop, volume and Play for
 * players, which belong to the link and not the file (the defaults for a
 * pill that had no file).
 */
function withAudioFile(
  audio: SceneItem["audio"],
  url: string | null,
  mode: AudioMode,
): SceneItem["audio"] {
  if (url === null) return null;
  if (audio && audio.url === url) return { ...audio, mode };
  return {
    url,
    mode,
    startedAt: null,
    position: 0,
    loop: audio?.loop ?? false,
    volume: audio?.volume ?? 100,
    forPlayers: audio?.forPlayers ?? true,
  };
}

/**
 * A pill's sound after its element was edited as the story holds it: none
 * for an element that is not Audio, whose links the server has paused; for
 * an Audio element, the file the edit says it plays (ElementDetail.audioUrl),
 * so an element made Audio, or given another file, plays it without the
 * space being read again. An edit that does not say keeps the pill's sound,
 * in the mode it now plays in.
 */
function soundAfterEdit(
  audio: SceneItem["audio"],
  element: ElementDetail,
): Pick<SceneItem, "audio"> {
  if (element.kind !== "AUDIO") return {};
  const mode = element.audioMode ?? (audio ? audio.mode : DEFAULT_AUDIO_MODE);
  if (element.audioUrl !== undefined)
    return { audio: withAudioFile(audio, element.audioUrl, mode) };
  if (audio === undefined) return {};
  if (audio === null || !element.audioMode) return { audio };
  return { audio: { ...audio, mode: element.audioMode } };
}

/**
 * The list behind a table's play space, with the one reducer for each
 * change the tables used to write for themselves. Every function keeps its
 * identity for the life of the table, so the stats pane can hand setStatus
 * to each of its memoised rows and a provider's value changes only with the
 * items.
 */
export function useSceneItems(initial: SceneItem[]): SceneItems {
  const [items, setItems] = useState<SceneItem[]>(initial);

  const load = useCallback((next: SceneItem[]) => setItems(next), []);
  const put = useCallback(
    (item: SceneItem) =>
      setItems((current) =>
        current.some((existing) => existing.key === item.key) ? current : [...current, item],
      ),
    [],
  );
  const remove = useCallback(
    (key: string) => setItems((current) => current.filter((existing) => existing.key !== key)),
    [],
  );
  const removeLink = useCallback(
    (idSceneElement: number) =>
      setItems((current) =>
        current.filter((existing) => existing.idSceneElement !== idSceneElement),
      ),
    [],
  );
  const replace = useCallback(
    (item: SceneItem) =>
      setItems((current) =>
        current.map((existing) => {
          if (existing.kind === "ATTACHMENT") return existing;
          const same =
            item.idSceneElement === undefined
              ? existing.idSceneElement === undefined && elementIdOf(existing) === elementIdOf(item)
              : existing.idSceneElement === item.idSceneElement;
          return same ? item : existing;
        }),
      ),
    [],
  );
  const setImage = useCallback(
    (
      idElement: number,
      imageUrl: string | null,
      annotated = false,
      fogCovered = false,
      fogActive = false,
    ) =>
      setItems((current) =>
        current.map((existing) => {
          if (existing.kind === "ATTACHMENT" || elementIdOf(existing) !== idElement) {
            return existing;
          }
          const {
            annotated: _was,
            fogCovered: _wasCovered,
            fogActive: _wasActive,
            ...rest
          } = existing;
          return {
            ...rest,
            imageUrl,
            ...(annotated ? { annotated: true } : {}),
            ...(fogCovered ? { fogCovered: true } : {}),
            ...(fogActive ? { fogActive: true } : {}),
          };
        }),
      ),
    [],
  );
  const setPictureCount = useCallback(
    (
      of: { part: "scene"; idSceneElement: number } | { part: "element"; idElement: number },
      count: number,
    ) =>
      setItems((current) =>
        current.map((existing) => {
          const counted =
            existing.kind !== "ATTACHMENT" &&
            (of.part === "scene"
              ? existing.idSceneElement === of.idSceneElement
              : elementIdOf(existing) === of.idElement);
          if (!counted) return existing;
          const was = existing.pictureCounts ?? { scene: 0, element: 0 };
          if (was[of.part] === count) return existing;
          return { ...existing, pictureCounts: { ...was, [of.part]: count } };
        }),
      ),
    [],
  );
  const editElement = useCallback(
    (element: ElementDetail) =>
      setItems((current) =>
        current.map((existing) => {
          if (existing.kind === "ATTACHMENT" || elementIdOf(existing) !== element.idElement) {
            return existing;
          }
          // The pill takes the element's own picture, so whether it is
          // annotated and covered in fog is that picture's, as setImage sets
          // them; the pill's were the picture it showed before, perhaps the
          // link's own.
          const {
            annotated: _was,
            fogCovered: _wasCovered,
            fogActive: _wasActive,
            audio,
            ...rest
          } = existing;
          const moved: SceneItem = {
            ...rest,
            key: playItemKey(element.kind, element.idElement, existing.idSceneElement),
            kind: element.kind as SceneItem["kind"],
            imageUrl: element.imageUrl,
            ...(element.picture?.isAnnotated ? { annotated: true } : {}),
            ...(element.picture?.fogCovered ? { fogCovered: true } : {}),
            ...(element.picture?.fogActive ? { fogActive: true } : {}),
            ...soundAfterEdit(audio, element),
          };
          // Something the page alone holds has no fields to choose among.
          if (!existing.fields) return { ...moved, label: element.name, detail: element.title };
          return withShowing(
            {
              ...moved,
              fields: {
                initial_name: element.initialName,
                name: element.name,
                title: element.title,
                label: existing.fields.label,
              },
            },
            existing.showing ?? DEFAULT_ELEMENT_SHOWING,
          );
        }),
      ),
    [],
  );
  const setAudio = useCallback(
    (idElement: number, url: string | null, mode: AudioMode) =>
      setItems((current) =>
        current.map((existing) =>
          existing.kind === "ATTACHMENT" || elementIdOf(existing) !== idElement
            ? existing
            : { ...existing, audio: withAudioFile(existing.audio, url, mode) },
        ),
      ),
    [],
  );
  const setStatus = useCallback(
    (key: string, status: string) =>
      setItems((current) =>
        current.map((existing) =>
          existing.key === key ? { ...existing, sceneStatus: status } : existing,
        ),
      ),
    [],
  );
  const patchLink = useCallback(
    (
      idSceneElement: number,
      change: Pick<Partial<SceneItem>, "sceneStatus" | "showInfo" | "health">,
    ) =>
      setItems((current) =>
        current.map((existing) =>
          existing.idSceneElement === idSceneElement ? { ...existing, ...change } : existing,
        ),
      ),
    [],
  );
  const renameTags = useCallback(
    (renamed: (tag: string) => string) =>
      setItems((current) =>
        current.map((existing) =>
          existing.sceneTags
            ? { ...existing, sceneTags: existing.sceneTags.map(renamed) }
            : existing,
        ),
      ),
    [],
  );

  return useMemo(
    () => ({
      items,
      load,
      put,
      remove,
      removeLink,
      replace,
      setImage,
      setPictureCount,
      editElement,
      setAudio,
      setStatus,
      patchLink,
      renameTags,
    }),
    [
      items,
      load,
      put,
      remove,
      removeLink,
      replace,
      setImage,
      setPictureCount,
      editElement,
      setAudio,
      setStatus,
      patchLink,
      renameTags,
    ],
  );
}
