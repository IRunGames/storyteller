"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { audioPositionAt, type PublicAudio } from "@/lib/audio";
import type { AudioTrack, TrackProgress } from "@/lib/audio-engine";
import { CHANGE_FAILED } from "@/lib/messages";
import { elementIdOf, type LibraryItem, type SceneItem } from "@/lib/scene-elements";
import {
  sa_setSceneElementAudio,
  type SceneAudioChange,
} from "@/components/scene-elements/actions";
import type { AudioControlsProps } from "@/components/audio/audio-controls";

/** One audio element's sound as the run screen holds it: PublicAudio with the Play for players switch. */
export type RunAudioState = PublicAudio & { forPlayers: boolean };

/** Everything AudioControls takes but its size, which the pill or the card chooses. */
export type RunAudioControls = Omit<AudioControlsProps, "size">;

export type RunAudio = {
  /** Every track the run screen has, playing or not, for its AudioPlayerProvider. */
  tracks: AudioTrack[];
  /** The track an item's controls command, or null for an item that is not audio. */
  keyOf: (item: SceneItem | LibraryItem) => string | null;
  /**
   * An item's controls, given where the player has its track (useTrackProgress
   * on keyOf's key), or null for an item that is not audio.
   */
  controlsFor: (
    item: SceneItem | LibraryItem,
    progress: TrackProgress | null,
  ) => RunAudioControls | null;
  /**
   * Stops every track, each held as paused where it stood: the session was
   * suspended or ended, and the server has paused the story's sound.
   */
  stopAll: () => void;
  /**
   * Whether what is played here reaches the table: a scene is on it, not
   * complete, and its session is being played. Otherwise every sound is an
   * audition.
   */
  reachesTable: boolean;
};

/** The key prefix of a sound that reaches no one: an audition. */
const LOCAL = "local:";

/**
 * How far apart, in seconds, the run screen's own start and the server's
 * answer may be and still be the same moment: the engine's drift allowance.
 * Within it the run screen keeps its own, so an answer never makes it seek.
 */
const SAME_MOMENT_SECONDS = 1;

type Held = ReadonlyMap<string, RunAudioState>;
const NOTHING_HELD: Held = new Map();
const NO_ERRORS: ReadonlyMap<string, string> = new Map();

/** The map with `key` set to `value`, or taken out for undefined. */
function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | undefined) {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

/** The link an item stands for; a library row has none. */
function linkOf(item: SceneItem | LibraryItem): number | undefined {
  return "idSceneElement" in item ? item.idSceneElement : undefined;
}

/** A track as the engine takes it. The storyteller hears a hidden element too, so none is hidden here. */
function trackOf(key: string, state: RunAudioState): AudioTrack {
  const { url, mode, startedAt, position, loop, volume } = state;
  return { key, hidden: false, audio: { url, mode, startedAt, position, loop, volume } };
}

/**
 * What the run screen holds once the server has answered a change. The
 * settings are the server's. Where the track stands is the run screen's
 * own for an effect, whose playing the server does not keep, and for
 * background audio whose answer is the same moment to within a second;
 * otherwise the server's.
 */
function settled(ours: RunAudioState, answer: RunAudioState, nowMs: number): RunAudioState {
  const kept = { ...answer, startedAt: ours.startedAt, position: ours.position };
  if (answer.mode === "EFFECT") return kept;
  const own = audioPositionAt(ours, nowMs, null);
  const told = audioPositionAt(answer, nowMs, null);
  const same =
    own.playing === told.playing && Math.abs(own.position - told.position) < SAME_MOMENT_SECONDS;
  return same ? kept : answer;
}

/** An item's sound: what is held for it, with the item's file and mode, or else the item's own; an audition starts paused. */
function stateFrom(
  own: RunAudioState | undefined,
  audio: RunAudioState,
  audition: boolean,
): RunAudioState {
  if (own) return { ...own, url: audio.url, mode: audio.mode };
  return audition ? { ...audio, startedAt: null } : audio;
}

/** The file an item plays and how. */
type Sound = Pick<PublicAudio, "url" | "mode">;

/**
 * What each item in the play space plays, by its sound's key: its file and
 * mode, null for no file, undefined when it is not audio.
 */
type Files = ReadonlyMap<string, Sound | null | undefined>;

/** An item's entry in Files. */
function soundOf(audio: SceneItem["audio"]): Sound | null | undefined {
  return audio ? { url: audio.url, mode: audio.mode } : audio;
}

function sameSound(a: Sound | null | undefined, b: Sound | null | undefined): boolean {
  return a === b || (!!a && !!b && a.url === b.url && a.mode === b.mode);
}

function sameFiles(a: Files, b: Files): boolean {
  if (a.size !== b.size) return false;
  for (const [key, sound] of a) if (!b.has(key) || !sameSound(b.get(key), sound)) return false;
  return true;
}

/**
 * What is held, after the items' files or modes changed from `was` to `now`
 * by something other than these controls: a link whose file changed keeps
 * its loop, volume and Play for players, and is stopped at the start of the
 * new file; so is one changed between Effect and Background, as the server
 * stops it (stopElementAudio); one whose file was taken off is stopped there
 * too, and its controls are disabled meanwhile, since the item has none; one
 * that is no longer audio, or no longer in the play space, is dropped.
 */
function followFiles(held: Held, was: Files, now: Files): Held {
  let next = held;
  for (const [key, before] of was) {
    const after = now.get(key);
    const own = next.get(key);
    if (sameSound(after, before) || !own) continue;
    next =
      after === undefined
        ? withEntry(next, key, undefined)
        : withEntry(next, key, { ...own, ...after, startedAt: null, position: 0 });
  }
  return next;
}

/**
 * Every link of the play space with a file, held paused at the position its
 * item last saved, keyed by the link, as a link that reaches the table is.
 * Where the server paused it is not known here; the next play sends where
 * the player holds it, so every table starts from there.
 */
function pausedLinks(items: SceneItem[]): Held {
  const held = new Map<string, RunAudioState>();
  for (const item of items) {
    const link = linkOf(item);
    if (item.kind === "ATTACHMENT" || link === undefined || !item.audio) continue;
    held.set(String(link), { ...item.audio, startedAt: null });
  }
  return held;
}

const ignore = () => {};

/**
 * The run screen's audio, held for the table: each audio element's sound in
 * memory, seeded from the item (SceneItem.audio), changed at once when a
 * control is pressed, and settled by sa_setSceneElementAudio's answer, or
 * put back, with the refusal said in place under the controls. An effect's
 * playing lives only here, since the server keeps nothing of it. Every
 * audio item with a file has a track, playing or not, and the engine
 * decides what sounds; the run screen plays what it commands whatever Play
 * for players says, which decides only whether the players hear it.
 *
 * Nothing reaches the table, and the action is never called, where the
 * page plays for no one: `local` (the live-edit page, a complete scene, a
 * story with no session being played), no scene on the table, or a library
 * row of an element not in the scene. A
 * row of an element in the scene is its first link's controls (standsFor),
 * so the two never sound side by side. Those sounds are auditions, keyed `local:<idElement>`, seeded
 * paused, and kept here alone; an audition from the library goes on when
 * its row goes out of view, as a pill's sound does, until it ends or the
 * table moves on. A link's own key is its idSceneElement, and its sound
 * stops when the link leaves the scene. Another scene drops everything held
 * (the server pauses what the table left: pauseSceneAudio, as the scene
 * selector moves the table), and so does `local` changing. What is held
 * also follows the items' files when they change underneath it (followFiles):
 * a new file, or a change between Effect and Background, is stopped at its
 * start, a file taken off disables the
 * controls, and an element no longer audio loses what was held. stopAll,
 * which the table calls when its session is suspended or ended, holds every
 * track as paused where it stands, as the server writes the story's sound.
 *
 * How a change goes to the server follows from what the player says of the
 * track (`progress`), not from what is held, since a track may have ended
 * here unseen. Under way, any setting or seek is sent with `playing: true`
 * and the position the track has reached, so every table starts again from
 * one agreed moment and no table plays past the end; the run screen keeps
 * its own start, so it does not seek. Paused, only the setting goes. A track
 * held as playing that is silent here has ended only when the clock puts it
 * past a length the player knows and it does not loop: it is then settled
 * as stopped where it stands with the change, so the button reads Play
 * again and the next press starts it afresh, and the server, which cannot
 * know the file's length, never thinks it still plays. One silent here for
 * any other reason (its file failed to load on this device, or it lost its
 * element to a seventh sound) still plays at the table, so its setting goes
 * alone, as a paused track's does, and stops nothing there.
 *
 * useOptimisticAction does not fit here: it holds one value per call, and
 * this holds one per element, and it toasts a refusal, which the controls
 * show in place.
 */
export function useRunAudio({
  idStory,
  idStoryScene,
  local,
  items,
}: {
  idStory: number;
  /** The scene the table is on; null for none, when every sound is an audition. */
  idStoryScene: number | null;
  /**
   * Nothing here reaches the table: the live-edit page, a complete scene, or
   * a story whose session is not being played (none, suspended or ended).
   */
  local: boolean;
  /** The play space's items, whose audio seeds what is held. */
  items: SceneItem[];
}): RunAudio {
  const [held, setHeld] = useState<Held>(NOTHING_HELD);
  const [errors, setErrors] = useState(NO_ERRORS);
  // The latest change sent for each key: an answer to an older one, arriving
  // late, neither settles nor puts back what a newer change set.
  const sent = useRef(new Map<string, number>());
  // What a key held before a volume drag began, to put back if the drag's
  // save is refused, since every step of it was already held.
  const dragFrom = useRef(new Map<string, RunAudioState | undefined>());

  const isLocal = useCallback(
    (item: SceneItem | LibraryItem) => local || idStoryScene === null || linkOf(item) === undefined,
    [local, idStoryScene],
  );

  // The key an item's sound has, whether or not the item is audio now, so a
  // change of kind is seen as one of the same sound.
  const soundKey = useCallback(
    (item: SceneItem | LibraryItem) =>
      isLocal(item) ? `${LOCAL}${elementIdOf(item)}` : String(linkOf(item)),
    [isLocal],
  );

  // Each element's first link to the scene in the play space, the lowest
  // link id, as the element panel opened from the library shows (an
  // element may be in the scene more than once).
  const firstLinks = useMemo(() => {
    const byElement = new Map<number, SceneItem>();
    for (const item of items) {
      const link = linkOf(item);
      if (item.kind === "ATTACHMENT" || link === undefined || item.audio === undefined) continue;
      const known = byElement.get(elementIdOf(item));
      if (!known || link < linkOf(known)!) byElement.set(elementIdOf(item), item);
    }
    return byElement;
  }, [items]);

  // What an item's controls command. A library row stands for its element,
  // not a link, so a row of an element in the scene is its first link's
  // controls: its sound, its state and its action, as the element panel
  // opened from the row shows that link. Otherwise the row would start a
  // second sound of the same file beside the link's. Only a row of an
  // element not in the scene is an audition of its own.
  const standsFor = useCallback(
    (item: SceneItem | LibraryItem): SceneItem | LibraryItem =>
      item.kind === "ATTACHMENT" || linkOf(item) !== undefined
        ? item
        : (firstLinks.get(elementIdOf(item)) ?? item),
    [firstLinks],
  );

  const keyOf = useCallback(
    (item: SceneItem | LibraryItem) => {
      const target = standsFor(item);
      return target.audio === undefined ? null : soundKey(target);
    },
    [soundKey, standsFor],
  );

  const stateOf = useCallback(
    (item: SceneItem | LibraryItem, key: string, audio: RunAudioState) =>
      stateFrom(held.get(key), audio, isLocal(item)),
    [held, isLocal],
  );

  // The items' files and modes, by key. What is held follows them when they
  // change underneath (an edit, the panel's audio field, a reload, another
  // kind or mode): only the file and the mode count, so the same server
  // value read again into a new item leaves a change on its way alone.
  const files = useMemo(() => {
    const byKey = new Map<string, Sound | null | undefined>();
    for (const item of items) {
      if (item.kind === "ATTACHMENT") continue;
      byKey.set(soundKey(item), soundOf(item.audio));
    }
    return byKey as Files;
  }, [items, soundKey]);
  const [seenFiles, setSeenFiles] = useState(files);

  // Another scene drops everything, and so does the scene starting or
  // stopping reaching the table (completed or taken off Complete, its
  // session suspended, ended or resumed), since what was held was for the
  // other audience. Both this and following the files happen during render,
  // as React asks for state that follows a prop, so no frame plays the old
  // sound.
  const audience = `${idStoryScene}:${local}`;
  const [heldFor, setHeldFor] = useState(audience);
  if (heldFor !== audience) {
    setHeldFor(audience);
    // The same scene reaching the table again holds every link paused
    // (pausedLinks): nothing was sent while it reached no one, a resumed
    // session's start paused the story's sound on the server
    // (pauseStoryAudio), and what the page loaded may say a track plays that
    // the table holds paused. Silence until the storyteller presses play.
    // Another scene's items were read afresh and start as they say.
    const reachingAgain = !local && heldFor === `${idStoryScene}:true`;
    setHeld(reachingAgain ? pausedLinks(items) : NOTHING_HELD);
    setErrors(NO_ERRORS);
    setSeenFiles(files);
  } else if (!sameFiles(seenFiles, files)) {
    setSeenFiles(files);
    setHeld(followFiles(held, seenFiles, files));
  }

  const tracks = useMemo(() => {
    const byKey = new Map<string, AudioTrack>();
    for (const item of items) {
      const key = keyOf(item);
      if (key === null || !item.audio) continue;
      byKey.set(key, trackOf(key, stateOf(item, key, item.audio)));
    }
    // Auditions from the library, whose rows are not in the play space.
    for (const [key, state] of held) {
      if (key.startsWith(LOCAL) && !byKey.has(key)) byKey.set(key, trackOf(key, state));
    }
    return [...byKey.values()];
  }, [items, held, keyOf, stateOf]);

  const controlsFor = useCallback(
    (row: SceneItem | LibraryItem, progress: TrackProgress | null): RunAudioControls | null => {
      const item = standsFor(row);
      const key = keyOf(item);
      if (key === null) return null;
      const error = errors.get(key) ?? null;
      if (!item.audio) {
        // An Audio element with no file yet: drawn, and nothing to do.
        return {
          progress: null,
          loop: false,
          volume: 100,
          disabled: true,
          error,
          onPlayPause: ignore,
          onSeek: ignore,
          onLoop: ignore,
          onVolume: ignore,
          onVolumeEnd: ignore,
        };
      }
      const audition = isLocal(item);
      const link = linkOf(item);
      const own = held.get(key);
      const state = stateOf(item, key, item.audio);
      const underWay = progress?.playing === true;
      const at = progress?.position ?? state.position;
      // Held as playing, silent here, and ended: the clock puts it past a
      // length the player knows, and it does not loop. Silent for any other
      // reason (its file failed to load on this device, or it lost its
      // element to a seventh sound), it still plays at the table.
      const ended =
        !underWay &&
        state.startedAt !== null &&
        progress !== null &&
        progress.duration !== null &&
        !audioPositionAt(state, Date.now(), progress.duration).playing;

      const change = (asked: SceneAudioChange, next: RunAudioState, before = own) => {
        setErrors((current) => withEntry(current, key, undefined));
        setHeld((current) => withEntry(current, key, next));
        if (audition || idStoryScene === null || link === undefined) return;
        const attempt = (sent.current.get(key) ?? 0) + 1;
        sent.current.set(key, attempt);
        const latest = () => sent.current.get(key) === attempt;
        // An answer about a file the link no longer plays, changed in the
        // panel while this was on its way, is out of date either way.
        const sameFile = (current: Held) => current.get(key)?.url === next.url;
        // A refusal of a change a newer one has replaced says nothing: what
        // is shown is the newer one's.
        const refused = (message: string) => {
          if (!latest()) return;
          setErrors((current) => withEntry(current, key, message));
          setHeld((current) => (sameFile(current) ? withEntry(current, key, before) : current));
        };
        sa_setSceneElementAudio(idStory, idStoryScene, link, asked).then(
          (result) => {
            if (!result.ok) {
              refused(result.error);
              return;
            }
            if (!latest()) return;
            setHeld((current) =>
              sameFile(current)
                ? withEntry(current, key, settled(current.get(key)!, result.audio, Date.now()))
                : current,
            );
          },
          () => refused(CHANGE_FAILED),
        );
      };

      // Loop, volume and Play for players, sent as the comment above says.
      const setting = (
        asked: Pick<SceneAudioChange, "loop" | "volume" | "forPlayers">,
        before = own,
      ) => {
        const next = { ...state, ...asked };
        if (underWay) change({ ...asked, playing: true, position: at }, next, before);
        else if (ended) {
          change(
            { ...asked, playing: false, position: at },
            { ...next, startedAt: null, position: at },
            before,
          );
        } else change(asked, next, before);
      };

      const now = () => new Date().toISOString();
      return {
        progress,
        loop: state.loop,
        volume: state.volume,
        error,
        onPlayPause: () =>
          underWay
            ? change({ playing: false, position: at }, { ...state, startedAt: null, position: at })
            : change({ playing: true, position: at }, { ...state, startedAt: now(), position: at }),
        onSeek: (seconds) => {
          if (underWay) {
            change(
              { playing: true, position: seconds },
              { ...state, startedAt: now(), position: seconds },
            );
          } else {
            // A paused track's seek is the position alone, as is one silent
            // here that still plays at the table; one that has ended is
            // settled as stopped there.
            change(ended ? { playing: false, position: seconds } : { position: seconds }, {
              ...state,
              startedAt: null,
              position: seconds,
            });
          }
        },
        onLoop: (loop) => setting({ loop }),
        // Heard at once, through what is held; saved when the drag ends.
        onVolume: (volume) => {
          if (!dragFrom.current.has(key)) dragFrom.current.set(key, own);
          setHeld((current) => withEntry(current, key, { ...state, volume }));
        },
        onVolumeEnd: (volume) => {
          const before = dragFrom.current.has(key) ? dragFrom.current.get(key) : own;
          dragFrom.current.delete(key);
          setting({ volume }, before);
        },
        forPlayers: audition
          ? undefined
          : { value: state.forPlayers, onChange: (value) => setting({ forPlayers: value }) },
      };
    },
    [standsFor, keyOf, errors, isLocal, held, stateOf, idStory, idStoryScene],
  );

  const stopAll = useCallback(() => {
    const nowMs = Date.now();
    const keys = items.map(keyOf).filter((key): key is string => key !== null);
    // An answer still on its way would start again what this stops.
    for (const key of [...keys, ...held.keys()]) {
      sent.current.set(key, (sent.current.get(key) ?? 0) + 1);
    }
    setHeld((current) => {
      let next = current;
      const stop = (key: string, state: RunAudioState) => {
        if (state.startedAt === null) return;
        // Where it stands by the clock, unwrapped, as the server pauses it
        // (pauseStoryAudio); the player wraps or holds it to the file.
        const { position } = audioPositionAt(state, nowMs, null);
        next = withEntry(next, key, { ...state, startedAt: null, position });
      };
      for (const item of items) {
        const key = keyOf(item);
        if (key !== null && item.audio)
          stop(key, stateFrom(current.get(key), item.audio, isLocal(item)));
      }
      // Auditions from the library, whose rows are not in the play space.
      for (const [key, state] of current) if (!keys.includes(key)) stop(key, state);
      return next;
    });
  }, [items, keyOf, held, isLocal]);

  const reachesTable = !local && idStoryScene !== null;
  return useMemo(
    () => ({ tracks, keyOf, controlsFor, stopAll, reachesTable }),
    [tracks, keyOf, controlsFor, stopAll, reachesTable],
  );
}
