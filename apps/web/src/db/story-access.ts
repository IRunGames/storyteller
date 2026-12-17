import { and, eq, inArray } from "drizzle-orm";
import type { SceneKind } from "@/lib/scenes";
import { db } from "@/db";
import type { AudioMode } from "@/lib/audio";
import type { DbUser } from "@/lib/authorize";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { HandOwner } from "@/lib/hand-schemas";
import { USER_TYPES } from "@/lib/user-types";
import {
  cards,
  deckCards,
  deckDesigns,
  decks,
  elements,
  hands,
  sceneElements,
  stories,
  storyPlayers,
  storyScenes,
  storySessions,
} from "@/db/schema";
import { currentScene } from "@/db/scene-items";
import { SCENE_LOCKED_STATUS, SESSION_PLAYING_STATUSES, SESSION_STATUS } from "@/lib/status";

/**
 * What a session or a played scene needs to know about its story to decide
 * who may read it, as the action's query selects them off the stories row.
 */
export type StoryReadership = {
  idStory: number;
  idCreatedByUser: string | null;
  isPublic: boolean;
  isLookingForPlayers: boolean;
  isActive: boolean;
};

/**
 * How the caller stands to a story: its storyteller, one of its players
 * (a seat in story_players), or a reader of a public story with neither.
 */
export type StoryAccess = "storyteller" | "player" | "public";

/**
 * The readership columns of one story, for an action that has only an id;
 * null when there is no such story.
 */
export async function storyReadership(idStory: number): Promise<StoryReadership | null> {
  const [row] = await db
    .select({
      idStory: stories.idStory,
      idCreatedByUser: stories.idCreatedByUser,
      isPublic: stories.isPublic,
      isLookingForPlayers: stories.isLookingForPlayers,
      isActive: stories.isActive,
    })
    .from(stories)
    .where(eq(stories.idStory, idStory))
    .limit(1);
  return row ?? null;
}

/**
 * Whether, and as whom, the caller may read a story, its sessions and the
 * scenes played in them: null when they may not. The storyteller and the
 * players always may; anyone signed in may when the story is public, or
 * when it is advertised as looking for players while active: the Find list
 * (sa_listLookingForPlayers) shows those cards to every signed-in user and
 * its info popover reads the story back through sa_getStory, so advertising
 * is a public read even while is_public is off. The seat is looked up only
 * when being the storyteller does not settle it. What is read is the
 * action's to decide from the answer: the session's notes are the players'
 * to read too but not a public reader's, and the unplayed scenes are the
 * storyteller's alone (sa_getStorySession, sa_getStoryScene).
 */
export async function storyAccess(
  userId: string,
  story: StoryReadership,
): Promise<StoryAccess | null> {
  if (story.idCreatedByUser === userId) return "storyteller";
  const [seat] = await db
    .select({ one: storyPlayers.idStoryPlayer })
    .from(storyPlayers)
    .where(and(eq(storyPlayers.idStory, story.idStory), eq(storyPlayers.idUser, userId)))
    .limit(1);
  if (seat) return "player";
  return story.isPublic || (story.isLookingForPlayers && story.isActive) ? "public" : null;
}

// What the storyteller's actions start with: whether the row they were asked
// to read or change is one of the caller's own story's. Each helper below is
// the one join from a row to its story's creator; the actions used to carry
// ten copies of it under ten names (ownsStory, requireOwnedStory,
// ownedSession, ownedScene, ownedSceneStatus, holderStory...), and some
// forgot the lock on a complete scene. A row that is not there and a row on
// someone else's story are one answer, null, so a stranger learns nothing
// from the difference; the caller says what that means in its own words.

/** A story the caller tells, with what the actions read off it most. */
export type OwnedStory = { idStory: number; idSystem: number | null };

/** The story when the caller is its storyteller; null otherwise, and for no such story. */
export async function ownedStory(userId: string, idStory: number): Promise<OwnedStory | null> {
  const [row] = await db
    .select({ idStory: stories.idStory, idSystem: stories.idSystem })
    .from(stories)
    .where(and(eq(stories.idStory, idStory), eq(stories.idCreatedByUser, userId)))
    .limit(1);
  return row ?? null;
}

/** A deck the caller may edit, by its id in its owner's table, with its owner. */
export type EditableDeck = { idDeck: number; owner: DeckOwner };

const isAdministrator = (user: DbUser) => user.idUserType <= USER_TYPES.administrator;

/**
 * The deck when the caller may edit it, null otherwise and for no such deck,
 * as ownedStory answers: a deck design is the administrators', and a story's
 * deck its storyteller's. The deck is looked up in the owner's own table, so
 * a story's deck asked for as another story's is no deck at all.
 */
export async function editableDeck(
  user: DbUser,
  owner: DeckOwner,
  idDeck: number,
): Promise<EditableDeck | null> {
  if ("design" in owner) {
    if (!isAdministrator(user)) return null;
    const [design] = await db
      .select({ id: deckDesigns.idDeckDesign })
      .from(deckDesigns)
      .where(eq(deckDesigns.idDeckDesign, idDeck))
      .limit(1);
    return design ? { idDeck, owner: { design: true } } : null;
  }
  const [deck] = await db
    .select({ idStory: decks.idStory })
    .from(decks)
    .where(and(eq(decks.idDeck, idDeck), eq(decks.idStory, owner.idStory)))
    .limit(1);
  if (!deck || !(await ownedStory(user.id, deck.idStory))) return null;
  return { idDeck, owner: { idStory: deck.idStory } };
}

/** Whether the caller may make and list decks of this owner: the same rule as editableDeck. */
export async function canEditDecksOf(user: DbUser, owner: DeckOwner): Promise<boolean> {
  if ("idStory" in owner) return (await ownedStory(user.id, owner.idStory)) !== null;
  return isAdministrator(user);
}

/** A card of one of the caller's stories' decks, with its deck and that story. */
export type OwnedDeckCard = { idDeckCard: number; idDeck: number; idStory: number };

/**
 * The deck card when its deck is one of a story the caller tells; null
 * otherwise, and for no such card. A deck card's story is its deck's, as
 * tr_attachment_uses_same_story reads it for the card's pictures. A design's
 * card (card_designs) is never one: a design belongs to no story.
 */
export async function ownedDeckCard(
  userId: string,
  idDeckCard: number,
): Promise<OwnedDeckCard | null> {
  const [card] = await db
    .select({ idDeck: deckCards.idDeck, idStory: decks.idStory })
    .from(deckCards)
    .innerJoin(decks, eq(decks.idDeck, deckCards.idDeck))
    .where(eq(deckCards.idDeckCard, idDeckCard))
    .limit(1);
  if (!card || !(await ownedStory(userId, card.idStory))) return null;
  return { idDeckCard, idDeck: card.idDeck, idStory: card.idStory };
}

/** A scene of a story the caller tells, as a write needs it. */
export type OwnedScene = {
  idStoryScene: number;
  idStory: number;
  title: string;
  description: string | null;
  status: string;
  tags: string[];
  /** The stacks widened to the whole play space (lib/scene-elements.ts stackKey). */
  wideTags: string[];
  /** How the scene's elements are drawn, as its columns hold it (lib/element-view.ts). */
  elementView: string;
  cardSize: string;
  idStorySession: number | null;
  kind: SceneKind;
};

/**
 * Why a scene was refused: it is not the caller's (or not the story's, or
 * not there), or it is complete (SCENE_LOCKED_STATUS) and so takes no
 * change. The two are told apart so the caller can say which, since a
 * storyteller who tries to change a finished scene deserves the real reason.
 */
export type SceneRefusal = "not-yours" | "locked";

export type OwnedSceneResult =
  { ok: true; scene: OwnedScene } | { ok: false; reason: SceneRefusal };

export type OwnedSceneOptions = {
  /** The story the caller says the scene is in; a scene of another story is then not theirs. */
  idStory?: number;
  /**
   * Whether a complete scene is answered rather than refused: for a read, and
   * for the few writes that are allowed on a finished scene (putting the
   * table on it, deleting it). Off by default, so a write refuses the lock
   * unless it says otherwise.
   */
  allowLocked?: boolean;
};

/**
 * The scene when it is a scene of a story the caller tells, and not complete
 * unless `allowLocked` says a complete one will do. The lock lives here so
 * that every write to a scene or to what is in it (its elements, their
 * stat blocks, their pictures, their statuses) refuses the same way.
 */
export async function ownedScene(
  userId: string,
  idStoryScene: number,
  options: OwnedSceneOptions = {},
): Promise<OwnedSceneResult> {
  const [row] = await db
    .select({
      idStoryScene: storyScenes.idStoryScene,
      idStory: storyScenes.idStory,
      title: storyScenes.sceneTitle,
      description: storyScenes.sceneDescription,
      status: storyScenes.status,
      tags: storyScenes.tags,
      wideTags: storyScenes.wideTags,
      elementView: storyScenes.elementView,
      cardSize: storyScenes.cardSize,
      idStorySession: storyScenes.idStorySession,
      kind: storyScenes.kind,
    })
    .from(storyScenes)
    .innerJoin(stories, eq(stories.idStory, storyScenes.idStory))
    .where(
      and(
        eq(storyScenes.idStoryScene, idStoryScene),
        eq(stories.idCreatedByUser, userId),
        options.idStory === undefined ? undefined : eq(storyScenes.idStory, options.idStory),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, reason: "not-yours" };
  if (!options.allowLocked && row.status === SCENE_LOCKED_STATUS) {
    return { ok: false, reason: "locked" };
  }
  return { ok: true, scene: row };
}

/** A session of a story the caller tells. */
export type OwnedSession = {
  idStorySession: number;
  idStory: number;
  status: string;
  title: string | null;
};

/**
 * The session when it is a session of a story the caller tells; null
 * otherwise. With `idStory`, held to that story as well.
 */
export async function ownedSession(
  userId: string,
  idStorySession: number,
  options: { idStory?: number } = {},
): Promise<OwnedSession | null> {
  const [row] = await db
    .select({
      idStorySession: storySessions.idStorySession,
      idStory: storySessions.idStory,
      status: storySessions.status,
      title: storySessions.title,
    })
    .from(storySessions)
    .innerJoin(stories, eq(stories.idStory, storySessions.idStory))
    .where(
      and(
        eq(storySessions.idStorySession, idStorySession),
        eq(stories.idCreatedByUser, userId),
        options.idStory === undefined ? undefined : eq(storySessions.idStory, options.idStory),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * An element of a story the caller tells. Its kind and its audio mode, for
 * the writes that stop an Audio element's sound when it is changed to
 * another kind or mode, or deleted.
 */
export type OwnedElement = {
  idElement: number;
  idStory: number;
  status: string;
  kind: string;
  audioMode: AudioMode | null;
};

/**
 * The element when it is an element of a story the caller tells; null
 * otherwise. With `idStory`, held to that story as well.
 */
export async function ownedElement(
  userId: string,
  idElement: number,
  options: { idStory?: number } = {},
): Promise<OwnedElement | null> {
  const [row] = await db
    .select({
      idElement: elements.idElement,
      idStory: elements.idStory,
      status: elements.status,
      kind: elements.kind,
      audioMode: elements.audioMode,
    })
    .from(elements)
    .innerJoin(stories, eq(stories.idStory, elements.idStory))
    .where(
      and(
        eq(elements.idElement, idElement),
        eq(stories.idCreatedByUser, userId),
        options.idStory === undefined ? undefined : eq(elements.idStory, options.idStory),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** An element's link to a scene of a story the caller tells. */
export type OwnedSceneElement = {
  idSceneElement: number;
  idStoryScene: number;
  idStory: number;
  idElement: number;
  status: string;
  /** The scene's status, which is what locks the link. */
  sceneStatus: string;
};

export type OwnedSceneElementResult =
  { ok: true; link: OwnedSceneElement } | { ok: false; reason: SceneRefusal };

/**
 * The link when its scene is a scene of a story the caller tells, and that
 * scene is not complete unless `allowLocked` says so: a link is part of what
 * a scene holds, so a complete scene's links take no change either. The
 * link's element is held to the story too, since nothing in the database
 * holds a link's two halves to one story. With `idStory` or `idStoryScene`,
 * held to those as well.
 */
export async function ownedSceneElement(
  userId: string,
  idSceneElement: number,
  options: OwnedSceneOptions & { idStoryScene?: number } = {},
): Promise<OwnedSceneElementResult> {
  const [row] = await db
    .select({
      idSceneElement: sceneElements.idSceneElement,
      idStoryScene: sceneElements.idStoryScene,
      idStory: storyScenes.idStory,
      idElement: sceneElements.idElement,
      status: sceneElements.status,
      sceneStatus: storyScenes.status,
    })
    .from(sceneElements)
    .innerJoin(storyScenes, eq(storyScenes.idStoryScene, sceneElements.idStoryScene))
    .innerJoin(stories, eq(stories.idStory, storyScenes.idStory))
    .innerJoin(elements, eq(elements.idElement, sceneElements.idElement))
    .where(
      and(
        eq(sceneElements.idSceneElement, idSceneElement),
        eq(stories.idCreatedByUser, userId),
        eq(elements.idStory, storyScenes.idStory),
        options.idStory === undefined ? undefined : eq(storyScenes.idStory, options.idStory),
        options.idStoryScene === undefined
          ? undefined
          : eq(sceneElements.idStoryScene, options.idStoryScene),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, reason: "not-yours" };
  if (!options.allowLocked && row.sceneStatus === SCENE_LOCKED_STATUS) {
    return { ok: false, reason: "locked" };
  }
  return { ok: true, link: row };
}

/**
 * The session being played at a story the caller tells, or null: when the
 * story is someone else's, when it has no current session, or when that
 * session is paused or finished. What a write at the table checks, since
 * nothing changes at a paused table.
 */
export async function playingSession(userId: string, idStory: number): Promise<number | null> {
  const [row] = await db
    .select({ idStorySession: storySessions.idStorySession })
    .from(stories)
    .innerJoin(storySessions, eq(storySessions.idStorySession, stories.idStorySession))
    .where(
      and(
        eq(stories.idStory, idStory),
        eq(stories.idCreatedByUser, userId),
        inArray(storySessions.status, SESSION_PLAYING_STATUSES),
      ),
    )
    .limit(1);
  return row?.idStorySession ?? null;
}

/**
 * The story's current session as the table shows it: being played or paused,
 * at a story the caller tells, with the scene it is on. Null when the story
 * is someone else's, has no current session, or that session has ended.
 * Only for reading what the table shows; a write checks playingSession.
 */
export async function shownSession(
  userId: string,
  idStory: number,
): Promise<{ idStorySession: number; idStoryScene: number | null; isPlaying: boolean } | null> {
  const [row] = await db
    .select({
      idStorySession: storySessions.idStorySession,
      idStoryScene: storySessions.idStoryScene,
      status: storySessions.status,
    })
    .from(stories)
    .innerJoin(storySessions, eq(storySessions.idStorySession, stories.idStorySession))
    .where(
      and(
        eq(stories.idStory, idStory),
        eq(stories.idCreatedByUser, userId),
        inArray(storySessions.status, [...SESSION_PLAYING_STATUSES, SESSION_STATUS.SUSPENDED]),
      ),
    )
    .limit(1);
  return row
    ? {
        idStorySession: row.idStorySession,
        idStoryScene: row.idStoryScene,
        isPlaying: SESSION_PLAYING_STATUSES.includes(row.status),
      }
    : null;
}

/**
 * Why a scene's text may not be written: the caller is not at the story's
 * table (or the scene is not the story's), the scene is complete, or, for a
 * player, it is not the scene being played.
 */
export type SceneTextRefusal = SceneRefusal | "not-being-played";

export type WritableSceneResult =
  | { ok: true; scene: OwnedScene; as: "storyteller" | "player" }
  | { ok: false; reason: SceneTextRefusal };

/**
 * Who may write up a scene's description and notes from a table, the
 * storyteller's or the players'. The storyteller may write any scene of
 * theirs (ownedScene, so the same lock), and whether that includes a
 * complete one is the caller's choice, since the pages differ on purpose:
 * the tables let the storyteller add notes to a scene once it is done
 * (`allowLocked`), while the live-edit page and the prep form, which call
 * ownedScene themselves, show a complete scene read only. A player may
 * write only the scene the session is on, and only while it is not
 * complete, which is the one scene their table shows them; `allowLocked`
 * does not reach them. A reader of a public story has no seat and may not
 * write at all.
 */
export async function writableScene(
  userId: string,
  idStory: number,
  idStoryScene: number,
  options: { allowLocked?: boolean } = {},
): Promise<WritableSceneResult> {
  const story = await storyReadership(idStory);
  const access = story === null ? null : await storyAccess(userId, story);
  if (access === null || access === "public") return { ok: false, reason: "not-yours" };

  if (access === "storyteller") {
    const owned = await ownedScene(userId, idStoryScene, { idStory, ...options });
    return owned.ok ? { ok: true, scene: owned.scene, as: "storyteller" } : owned;
  }

  const current = await currentScene(idStory);
  if (current === null || current.idStoryScene !== idStoryScene) {
    return { ok: false, reason: "not-being-played" };
  }
  const [scene] = await db
    .select({
      idStoryScene: storyScenes.idStoryScene,
      idStory: storyScenes.idStory,
      title: storyScenes.sceneTitle,
      description: storyScenes.sceneDescription,
      status: storyScenes.status,
      tags: storyScenes.tags,
      wideTags: storyScenes.wideTags,
      elementView: storyScenes.elementView,
      cardSize: storyScenes.cardSize,
      idStorySession: storyScenes.idStorySession,
      kind: storyScenes.kind,
    })
    .from(storyScenes)
    .where(and(eq(storyScenes.idStoryScene, idStoryScene), eq(storyScenes.idStory, idStory)))
    .limit(1);
  if (!scene) return { ok: false, reason: "not-being-played" };
  if (scene.status === SCENE_LOCKED_STATUS) return { ok: false, reason: "locked" };
  return { ok: true, scene, as: "player" };
}

/** What the caller may do with the hands of one owner: whose story they are in, and whether they may change them. */
export type HandAccess = { idStory: number; canEdit: boolean };

/**
 * The caller's access to the hands of an owner: those of an element of a story
 * they tell, or of a scene copy of one. A copy in a complete scene may still be
 * read but takes no change (canEdit false), as a scene's other links do.
 * Null for anyone else's, and for no such owner.
 */
export async function handOwnerAccess(
  userId: string,
  owner: HandOwner,
): Promise<HandAccess | null> {
  if ("idElement" in owner) {
    const element = await ownedElement(userId, owner.idElement);
    return element ? { idStory: element.idStory, canEdit: true } : null;
  }
  const copy = await ownedSceneElement(userId, owner.idSceneElement, { allowLocked: true });
  if (!copy.ok) return null;
  return { idStory: copy.link.idStory, canEdit: copy.link.sceneStatus !== SCENE_LOCKED_STATUS };
}

/** A hand the caller may reach, with who it belongs to. */
export type OwnedHand = HandAccess & { idHand: number; owner: HandOwner };

/** The hand when its owner's story is the caller's; null otherwise, and for no such hand. */
export async function ownedHand(userId: string, idHand: number): Promise<OwnedHand | null> {
  const [hand] = await db
    .select({ idElement: hands.idElement, idSceneElement: hands.idSceneElement })
    .from(hands)
    .where(eq(hands.idHand, idHand))
    .limit(1);
  if (!hand) return null;
  const owner: HandOwner | null =
    hand.idElement !== null
      ? { idElement: hand.idElement }
      : hand.idSceneElement !== null
        ? { idSceneElement: hand.idSceneElement }
        : null;
  if (!owner) return null;
  const granted = await handOwnerAccess(userId, owner);
  return granted ? { ...granted, idHand, owner } : null;
}

/** A dealt card the caller may reach, and the hand it is in (null in the discard pile). */
export type OwnedCard = HandAccess & { idCard: number; idHand: number | null };

/**
 * The card when it is in a hand the caller may reach, or in the discard pile of
 * a story they tell (which they may always change). Null otherwise, and for no
 * such card.
 */
export async function ownedCard(userId: string, idCard: number): Promise<OwnedCard | null> {
  const [card] = await db
    .select({ idHand: cards.idHand, idStory: cards.idStory })
    .from(cards)
    .where(eq(cards.idCard, idCard))
    .limit(1);
  if (!card) return null;
  if (card.idHand === null) {
    const story = await ownedStory(userId, card.idStory);
    return story ? { idCard, idHand: null, idStory: story.idStory, canEdit: true } : null;
  }
  const hand = await ownedHand(userId, card.idHand);
  return hand
    ? { idCard, idHand: card.idHand, idStory: card.idStory, canEdit: hand.canEdit }
    : null;
}
