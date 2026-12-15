import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { elements, sceneElements } from "@/db/schema";
import { currentScene, sceneLink, sceneLinksOf, sceneLinksShowing } from "@/db/scene-items";
import { storyTemplate } from "@/db/stat-block-systems";
import { readPlaybackInfo, type PublicAudio } from "@/lib/audio";
import { SCENE_ELEMENT_HIDDEN } from "@/lib/scene-elements";
import {
  toHiddenAudio,
  toPlayerAudio,
  toPublicElement,
  toPublicSceneElement,
  type ScenePulseCustom,
} from "./events";
import { publishStoryEvent } from "./publish";

// What the storyteller's table tells the players' table after each change it
// writes. Each helper re-reads the rows as committed rather than taking what
// the action had in hand, so what goes out is what the database holds, and
// only for the scene the session is on: a change to any other scene is
// preparation, which the players are not told about.

const stamp = () => new Date().toISOString();

/** Whether the scene is the one the story's playing session is on. */
async function isCurrent(idStory: number, idStoryScene: number): Promise<boolean> {
  const current = await currentScene(idStory);
  return current !== null && current.idStoryScene === idStoryScene;
}

/**
 * A link's sound as the players may hear it while they cannot see the link
 * (toHiddenAudio), or null for none. Spelled out key by key, as the public
 * rows are, since the topic is one every player reads: the link's ids and
 * the sound, never anything of the element.
 */
async function publishSceneAudio(
  idStory: number,
  idStoryScene: number,
  idSceneElement: number,
  audio: PublicAudio | null,
): Promise<void> {
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene_audio.changed",
    idStoryScene,
    idSceneElement,
    audio,
  });
}

/**
 * What an audio.state pulse carries to say a link's sound has stopped for
 * good: the keys every audio.state has (PublicAudio), naming no file and
 * nothing of the element. A players' table holds a stopped pulse for a link
 * it cannot see as nothing to play, and forgets one for a shown link whose
 * file it does not match (usePlayAudio), so either way the link falls
 * silent.
 */
const STOPPED_AUDIO: PublicAudio = {
  url: "",
  mode: "EFFECT",
  startedAt: null,
  position: 0,
  loop: false,
  volume: 100,
};

/**
 * Stops an effect a players' table may hold by pulse for a link: a stopped
 * audio.state, with the ids given, since the link may be gone and there is
 * no row to check it against (publishSceneElementPulse checks one). Only
 * for a link whose sound has gone for good (taken out of the scene, its
 * element deleted, changed from Audio, its file or mode changed, or its
 * scene completed): hiding
 * a link must not stop its effect, so publishSceneElement never sends one.
 */
async function publishAudioStopped(
  idStory: number,
  idStoryScene: number,
  idElement: number,
  idSceneElement: number,
): Promise<void> {
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene_element.custom",
    idStoryScene,
    idElement,
    idSceneElement,
    custom: { action: "audio.state", audio: STOPPED_AUDIO },
  });
}

/**
 * A link of the current scene as the players may now see it: the element
 * and the link whole, or, for a link that is INVISIBLE, a `removed` with its
 * ids alone, so nothing hidden ever goes over the topic. Links are named by
 * their own id, since an element may be in a scene more than once. Nothing
 * when the scene is not the current one, or the link is gone (a deletion
 * says so itself, publishSceneElementRemoved).
 *
 * An Audio element's link says its sound too, on scene_audio.changed: a
 * hidden link's playing background track there (toHiddenAudio), and null
 * for a shown link, whose sound rides on its own message. The order keeps a
 * track playing through a hide or a show, since the players' table plays a
 * link while either message names it: hidden, the sound is sent before the
 * link is removed; shown, the link is sent before the hidden list lets go
 * of it. A link of any other kind says nothing of sound, so the topic
 * carries no more for it than before there was audio; the writes that
 * change an element from Audio to another kind say its sound is gone
 * themselves (publishElementAudioGone), so a track that played hidden stops.
 */
export async function publishSceneElement(
  idStory: number,
  idStoryScene: number,
  idSceneElement: number,
): Promise<void> {
  if (!(await isCurrent(idStory, idStoryScene))) return;
  const row = await sceneLink(idStory, idSceneElement);
  if (row === null || row.link.idStoryScene !== idStoryScene) return;
  const isAudio = row.element.kind === "AUDIO";

  if (row.link.status === SCENE_ELEMENT_HIDDEN) {
    if (isAudio) {
      const audio = toHiddenAudio(row.element, row.link, row.audioUrl);
      await publishSceneAudio(idStory, idStoryScene, idSceneElement, audio);
    }
    await publishStoryEvent(idStory, {
      v: 1,
      at: stamp(),
      idStory,
      type: "scene_element.removed",
      idStoryScene,
      idElement: row.element.idElement,
      idSceneElement,
    });
    return;
  }

  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene_element.upserted",
    element: toPublicElement(row.element, row.imageUrl, row.link.showInfo, row.fogCovered),
    sceneElement: toPublicSceneElement(
      row.link,
      await storyTemplate(idStory),
      toPlayerAudio(row.element, row.link, row.audioUrl),
    ),
  });
  if (isAudio) await publishSceneAudio(idStory, idStoryScene, idSceneElement, null);
}

/**
 * A pulse about one link of the current scene (the storyteller's tack
 * opening its picture on the players' table, say): sent as given, since
 * nothing was written for it and there is no row to re-read. Whether the
 * action is one the players answer is the caller's to check. Nothing when
 * the scene is not the current one, or the link is not in it.
 */
export async function publishSceneElementPulse(
  idStory: number,
  idStoryScene: number,
  idSceneElement: number,
  custom: ScenePulseCustom,
): Promise<void> {
  if (!(await isCurrent(idStory, idStoryScene))) return;
  const [link] = await db
    .select({ idElement: sceneElements.idElement })
    .from(sceneElements)
    .where(
      and(
        eq(sceneElements.idSceneElement, idSceneElement),
        eq(sceneElements.idStoryScene, idStoryScene),
      ),
    )
    .limit(1);
  if (!link) return;
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene_element.custom",
    idStoryScene,
    idElement: link.idElement,
    idSceneElement,
    custom,
  });
}

/**
 * A link's own pictures changed (the attachment actions, which know the
 * link only by its id): the link as the players may now see it. Nothing for
 * a link that is gone.
 */
export async function publishSceneElementPictures(
  idStory: number,
  idSceneElement: number,
): Promise<void> {
  const [link] = await db
    .select({ idStoryScene: sceneElements.idStoryScene })
    .from(sceneElements)
    .where(eq(sceneElements.idSceneElement, idSceneElement))
    .limit(1);
  if (link) await publishSceneElement(idStory, link.idStoryScene, idSceneElement);
}

/**
 * An element changed in the story itself (its fields, status or picture),
 * which shows in the current scene through each of its links there. Nothing
 * when it has none, or when no scene is being played.
 */
export async function publishElementChanged(idStory: number, idElement: number): Promise<void> {
  const current = await currentScene(idStory);
  if (current === null || current.idStoryScene === null) return;
  for (const idSceneElement of await sceneLinksOf(current.idStoryScene, idElement)) {
    await publishSceneElement(idStory, current.idStoryScene, idSceneElement);
  }
}

/**
 * A scene completed while its sound played, its links paused with the move
 * (pauseSceneAudio answers them as `paused`): each of those links as the
 * players may now see it (publishSceneElement, which also says a hidden
 * one's sound is gone), and a stopped pulse (publishAudioStopped) for each
 * of the scene's effects that plays for the players. An effect's playing is
 * held only at the tables, and a scene.changed for the same scene keeps
 * what they heard, so nothing else would stop a looping one. Nothing when
 * the scene is not the current one.
 */
export async function publishSceneSilenced(
  idStory: number,
  idStoryScene: number,
  paused: number[],
): Promise<void> {
  if (!(await isCurrent(idStory, idStoryScene))) return;
  for (const idSceneElement of paused) {
    await publishSceneElement(idStory, idStoryScene, idSceneElement);
  }
  const effects = await db
    .select({
      idSceneElement: sceneElements.idSceneElement,
      idElement: sceneElements.idElement,
      playbackInfo: sceneElements.playbackInfo,
    })
    .from(sceneElements)
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idStoryScene, idStoryScene),
        eq(elements.idStory, idStory),
        eq(elements.kind, "AUDIO"),
        eq(elements.audioMode, "EFFECT"),
      ),
    )
    .orderBy(sceneElements.idSceneElement);
  for (const effect of effects) {
    if (!readPlaybackInfo(effect.playbackInfo).forPlayers) continue;
    await publishAudioStopped(idStory, idStoryScene, effect.idElement, effect.idSceneElement);
  }
}

/**
 * The sound an element's links had at the players' tables is gone: the
 * element stopped being Audio (its kind changed), or its file or its mode
 * changed and its links were stopped at the start. Each of its links in the
 * current scene says so on scene_audio.changed, and with a stopped pulse
 * (publishAudioStopped). The first is needed because publishSceneElement
 * says nothing of sound for a link of any other kind, and a hidden track the
 * players' table holds in its hidden audio would otherwise play on; the
 * second because an effect the table holds by pulse for a link it cannot
 * see plays on, looping, until a stopped pulse comes. Nothing when no scene
 * is being played.
 */
export async function publishElementAudioGone(idStory: number, idElement: number): Promise<void> {
  const current = await currentScene(idStory);
  if (current === null || current.idStoryScene === null) return;
  for (const idSceneElement of await sceneLinksOf(current.idStoryScene, idElement)) {
    await publishSceneAudio(idStory, current.idStoryScene, idSceneElement, null);
    await publishAudioStopped(idStory, current.idStoryScene, idElement, idSceneElement);
  }
}

/**
 * A picture changed in a way the players see wherever an element shows it
 * (its drawing turned on or off, or a new players' copy of it): every link
 * of the current scene that may show it, as the players may now see it.
 * Nothing when no scene is being played.
 */
export async function publishPictureChanged(idStory: number, idAttachment: number): Promise<void> {
  const current = await currentScene(idStory);
  if (current === null || current.idStoryScene === null) return;
  for (const idSceneElement of await sceneLinksShowing(current.idStoryScene, idAttachment)) {
    await publishSceneElement(idStory, current.idStoryScene, idSceneElement);
  }
}

/**
 * A link deleted from the current scene, said with the ids the deletion
 * returned, since the row is gone. An Audio element's link says its sound
 * is gone too, on scene_audio.changed and with a stopped pulse
 * (publishAudioStopped), since a hidden link's track would otherwise play
 * on in the players' hidden audio, and an effect the players' table held by
 * pulse would turn into a hidden track that plays on; a link of any other
 * kind says nothing of sound, as publishSceneElement does. The sound is
 * named by the link, so a removal with no link id has none to say. Nothing
 * when the scene is not the current one.
 */
export async function publishSceneElementRemoved(
  idStory: number,
  idStoryScene: number,
  idElement: number,
  idSceneElement: number | null,
): Promise<void> {
  if (!(await isCurrent(idStory, idStoryScene))) return;
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene_element.removed",
    idStoryScene,
    idElement,
    idSceneElement,
  });
  if (idSceneElement === null) return;
  // The link is gone but its element is read for its kind, which it usually
  // outlives. One that went too (deleted with its links) has no kind left to
  // go by, and the stop is sent anyway: it can only take away a sound the
  // players' table may hold, never start one or name anything.
  const [element] = await db
    .select({ kind: elements.kind })
    .from(elements)
    .where(and(eq(elements.idElement, idElement), eq(elements.idStory, idStory)))
    .limit(1);
  if (element === undefined || element.kind === "AUDIO") {
    await publishSceneAudio(idStory, idStoryScene, idSceneElement, null);
    await publishAudioStopped(idStory, idStoryScene, idElement, idSceneElement);
  }
}

/**
 * The table moved to another scene, or the scene's stacks or status changed,
 * or the session itself did: the players' table reloads the scene whole.
 * Said even when nothing is being played (idStoryScene null), so a table
 * open when the session ends hears that it has.
 */
export async function publishSceneChanged(idStory: number): Promise<void> {
  const current = await currentScene(idStory);
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "scene.changed",
    idStoryScene: current?.idStoryScene ?? null,
  });
}

/**
 * A story resource was shared with the players, stopped being shared, or
 * went: a table's resources menu reads the list again.
 */
export async function publishResourcesChanged(idStory: number): Promise<void> {
  await publishStoryEvent(idStory, { v: 1, at: stamp(), idStory, type: "resources.changed" });
}

/** The session was renamed in the header. */
export async function publishSessionUpdated(
  idStory: number,
  idStorySession: number,
  title: string | null,
): Promise<void> {
  await publishStoryEvent(idStory, {
    v: 1,
    at: stamp(),
    idStory,
    type: "session.updated",
    idStorySession,
    title,
  });
}
