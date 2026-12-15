import { describe, it } from "node:test";
import { expect } from "expect";

import {
  isScenePulse,
  parseStoryEvent,
  pulsedAudioOf,
  storyEventTitle,
  toPublicAudio,
  toPublicElement,
  toPublicSceneElement,
  type ElementRow,
  type SceneElementRow,
} from "./events";
import type { PublicAudio } from "@/lib/audio";

const when = new Date("2026-10-13T10:00:00Z");

const element: ElementRow = {
  idElement: 5,
  idStory: 7,
  kind: "PERSON",
  audioMode: null,
  status: "READY",
  initialName: "A hooded figure",
  name: "Zed",
  title: "Harbourmaster",
  description: "Keeps the docks.",
  notes: "Secretly the villain.",
  privateNotes: "Dies in the third scene.",
  url: "https://example.com/zed",
  urlText: "Zed's ledger",
  tags: ["docks"],
  searchText: "READY A hooded figure Zed Harbourmaster",
  activityLog: [{ at: "x" }],
  statBlocks: {},
  pendingAt: null,
  readyAt: when,
  inactiveAt: null,
  createdAt: when,
  updatedAt: when,
  idCreatedByUser: "u1",
  idUpdatedByUser: "u1",
};

const link: SceneElementRow = {
  idSceneElement: 11,
  idStoryScene: 3,
  idElement: 5,
  status: "READY",
  tags: ["scene"],
  elementShowing: "initial_name",
  label: null,
  showInfo: true,
  showImage: false,
  statBlocks: {},
  playbackInfo: null,
  url: null,
  urlText: null,
  privateNotes: "Bribed, in this scene.",
  activityLog: [{ at: "x" }],
  readyAt: when,
  invisibleAt: null,
  tappedAt: null,
  disabledAt: null,
  createdAt: when,
  updatedAt: when,
  idCreatedByUser: "u1",
  idUpdatedByUser: "u1",
};

describe("public rows", () => {
  it("keeps the players' notes, and drops the database's own columns from an element", () => {
    const pub = toPublicElement(element, "https://blob/zed.png", true, false);

    expect(pub.notes).toBe("Secretly the villain.");
    expect(pub).not.toHaveProperty("searchText");
    expect(pub).not.toHaveProperty("activityLog");
    expect(pub).not.toHaveProperty("idCreatedByUser");
    expect(pub).toMatchObject({
      idElement: 5,
      name: "Zed",
      initialName: "A hooded figure",
      imageUrl: "https://blob/zed.png",
      readyAt: "2026-10-13T10:00:00.000Z",
      pendingAt: null,
    });
  });

  it("never carries the storyteller's private notes, an element's or a link's", () => {
    const pub = toPublicElement(element, null, true, false);
    expect(pub).not.toHaveProperty("privateNotes");
    expect(JSON.stringify(pub)).not.toContain("Dies in the third scene.");
    const linked = toPublicSceneElement(link, null);
    expect(linked).not.toHaveProperty("privateNotes");
    expect(JSON.stringify(linked)).not.toContain("Bribed, in this scene.");
  });

  it("keeps the description and the links back while the link does not show its info", () => {
    expect(toPublicElement(element, null, true, false)).toMatchObject({
      description: "Keeps the docks.",
      url: "https://example.com/zed",
      urlText: "Zed's ledger",
    });
    expect(toPublicElement(element, null, false, false)).toMatchObject({
      description: null,
      url: null,
      urlText: null,
    });
    const linked = { ...link, url: "https://example.com/docks", urlText: "Here" };
    expect(toPublicSceneElement(linked, null)).toMatchObject({ url: "https://example.com/docks" });
    expect(toPublicSceneElement({ ...linked, showInfo: false }, null)).toMatchObject({
      url: null,
      urlText: null,
    });
  });

  it("drops the activity log from a link", () => {
    const pub = toPublicSceneElement(link, null);

    expect(pub).not.toHaveProperty("activityLog");
    expect(pub).toMatchObject({
      idSceneElement: 11,
      elementShowing: "initial_name",
      label: null,
      showInfo: true,
      tappedAt: null,
    });
    expect(pub).not.toHaveProperty("showImage");
  });
});

describe("a link's health for the players", () => {
  const template = {
    idSystem: 4,
    definition: {
      healthIndicator: "life.hp",
      groups: [
        {
          name: "life",
          label: "",
          keyedBy: "",
          rollAll: false,
          canHaveMultiples: false,
          stats: [
            {
              name: "hp",
              label: "Hit Points",
              type: "pool" as const,
              rack: [],
              computedAs: "",
              visible: true,
              format: "number" as const,
              description: "",
              sticky: false,
              static: false,
              roll: "",
              global: false,
              upDown: false,
              leftRight: false,
              initialRoll: "",
              initialFrom: "",
            },
          ],
        },
      ],
    },
  };
  const hurt = { ...link, statBlocks: { "4": { life: { hp: { value: 6, min: 0, max: 8 } } } } };

  it("gives the level alone, never the stat's numbers", () => {
    const pub = toPublicSceneElement(hurt, template);
    expect(pub.health).toBe(75);
    expect(pub).not.toHaveProperty("statBlocks");
    expect(JSON.stringify(pub)).not.toMatch(/max|"hp"/);
  });

  it("gives none with no template, or a link that does not carry the indicator", () => {
    expect(toPublicSceneElement(hurt, null).health).toBeNull();
    expect(toPublicSceneElement(link, template).health).toBeNull();
  });

  it("reads back a level, and a message from before there was one", () => {
    const event = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.upserted",
      element: toPublicElement(element, null, true, false),
      sceneElement: toPublicSceneElement(hurt, template),
    };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
    const { health: _gone, ...older } = event.sceneElement;
    expect(parseStoryEvent({ ...event, sceneElement: older })).not.toBeNull();
  });
});

describe("a link's audio for the players", () => {
  const RAIN = "https://blob/rain.mp3";
  const playing = {
    startedAt: when.toISOString(),
    position: 12.5,
    loop: true,
    volume: 40,
    forPlayers: true,
  };
  const AUDIO_KEYS = ["loop", "mode", "position", "startedAt", "url", "volume"];

  it("gives background audio's saved playback, and never the Play for players switch", () => {
    const audio = toPublicAudio({ ...link, playbackInfo: playing }, "BACKGROUND", RAIN);
    expect(audio).toEqual({
      url: RAIN,
      mode: "BACKGROUND",
      startedAt: when.toISOString(),
      position: 12.5,
      loop: true,
      volume: 40,
    });
    expect(Object.keys(audio).sort()).toEqual(AUDIO_KEYS);
  });

  it("reads a link never played as the defaults", () => {
    expect(toPublicAudio(link, "BACKGROUND", RAIN)).toEqual({
      url: RAIN,
      mode: "BACKGROUND",
      startedAt: null,
      position: 0,
      loop: false,
      volume: 100,
    });
  });

  // An effect's playing is never saved, so a read never finds one under way,
  // whatever the column holds; its loop and volume are its settings and stay.
  it("gives an effect as not playing, from the start, with its settings", () => {
    expect(toPublicAudio({ ...link, playbackInfo: playing }, "EFFECT", RAIN)).toEqual({
      url: RAIN,
      mode: "EFFECT",
      startedAt: null,
      position: 0,
      loop: true,
      volume: 40,
    });
  });

  it("puts the audio on the link only when it is given", () => {
    const audio = toPublicAudio(link, "BACKGROUND", RAIN);
    expect(toPublicSceneElement(link, null, audio).audio).toEqual(audio);
    expect(toPublicSceneElement(link, null, null)).not.toHaveProperty("audio");
    expect(toPublicSceneElement(link, null)).not.toHaveProperty("audio");
  });

  it("reads back a link with its audio, and one from before there was any", () => {
    const event = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.upserted",
      element: toPublicElement(element, null, true, false),
      sceneElement: toPublicSceneElement(link, null, toPublicAudio(link, "BACKGROUND", RAIN)),
    };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
    const { audio: _gone, ...older } = event.sceneElement;
    expect(parseStoryEvent({ ...event, sceneElement: older })).not.toBeNull();
  });

  // The topic is one every player reads, and a hidden link's audio goes over
  // it: what the message holds is the link's ids and the sound, and not a
  // word of the element (its name above all) or of the storyteller's switch.
  it("reads word of a hidden link's audio, which carries the ids and the sound alone", () => {
    const changed = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_audio.changed",
      idStoryScene: 3,
      idSceneElement: 11,
      audio: toPublicAudio({ ...link, playbackInfo: playing }, "BACKGROUND", RAIN),
    };
    const parsed = parseStoryEvent(JSON.parse(JSON.stringify(changed)));
    expect(parsed).toEqual(changed);
    expect(Object.keys(parsed!).sort()).toEqual(
      ["at", "audio", "idSceneElement", "idStory", "idStoryScene", "type", "v"].sort(),
    );
    expect(Object.keys(changed.audio).sort()).toEqual(AUDIO_KEYS);
    expect(JSON.stringify(parsed)).not.toContain("Zed");
    // Anything more a message says is not kept.
    const said = parseStoryEvent({ ...changed, name: "Zed", forPlayers: true });
    expect(said).toEqual(changed);
    // The audio gone: the link no longer plays for the players.
    const gone = { ...changed, audio: null };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(gone)))).toEqual(gone);
    expect(parseStoryEvent({ ...changed, audio: { ...changed.audio, volume: 101 } })).toBeNull();
    const { idSceneElement: _id, ...unnamed } = changed;
    expect(parseStoryEvent(unnamed)).toBeNull();
  });
});

describe("parseStoryEvent", () => {
  // The players' copy of a picture nothing has been revealed of is a plain
  // block of the fog's color, so the pill that shows it says what it is.
  it("says whether the players' picture is covered in fog, and reads a message from before it did", () => {
    const event = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.upserted",
      element: toPublicElement(element, "https://blob/zed-copy.webp", true, true),
      sceneElement: toPublicSceneElement(link, null),
    };
    expect(event.element.imageFogCovered).toBe(true);
    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
    const { imageFogCovered: _gone, ...older } = event.element;
    expect(parseStoryEvent({ ...event, element: older })).not.toBeNull();
  });

  // The mark in the storyteller's full-size preview is for the storyteller's
  // own reads: a broadcast never carries it unless it is asked to.
  it("carries imageFogActive only when asked, so the players' broadcast never has it", () => {
    const copy = "https://blob/zed-copy.webp";
    expect(toPublicElement(element, copy, true, false)).not.toHaveProperty("imageFogActive");
    expect(toPublicElement(element, copy, true, true, false)).not.toHaveProperty("imageFogActive");
    const active = toPublicElement(element, copy, true, false, true);
    expect(active.imageFogActive).toBe(true);
    const event = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.upserted",
      element: active,
      sceneElement: toPublicSceneElement(link, null),
    };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it("reads back what the publisher wrote", () => {
    const event = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.upserted",
      element: toPublicElement(element, null, true, false),
      sceneElement: toPublicSceneElement(link, null),
    };

    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it("reads a pulse, whatever its action, and keeps what else it carries", () => {
    const pulse = {
      v: 1,
      at: when.toISOString(),
      idStory: 7,
      type: "scene_element.custom",
      idStoryScene: 3,
      idElement: 5,
      idSceneElement: 11,
      custom: { action: "preview.open" },
    };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(pulse)))).toEqual(pulse);
    // A later pulse may say more than this build knows; it is read, not refused.
    const later = { ...pulse, custom: { action: "dice.roll", sides: 20 } };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(later)))).toEqual(later);
    expect(parseStoryEvent({ ...pulse, custom: {} })).toBeNull();
  });

  it("reads word that the shared resources changed, which carries nothing else", () => {
    const event = { v: 1, at: when.toISOString(), idStory: 7, type: "resources.changed" };
    expect(parseStoryEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it("knows which pulses this build answers", () => {
    expect(isScenePulse("preview.open")).toBe(true);
    expect(isScenePulse("preview.close")).toBe(true);
    expect(isScenePulse("audio.state")).toBe(true);
    expect(isScenePulse("dice.roll")).toBe(false);
  });

  it("reads the playback an effect's pulse carries, and nothing it cannot read", () => {
    const audio: PublicAudio = {
      url: "https://blob/bell.mp3",
      mode: "EFFECT",
      startedAt: when.toISOString(),
      position: 0,
      loop: false,
      volume: 80,
    };
    expect(pulsedAudioOf({ action: "audio.state", audio })).toEqual(audio);
    expect(pulsedAudioOf({ action: "audio.state" })).toBeNull();
    expect(pulsedAudioOf({ action: "audio.state", audio: { ...audio, volume: 101 } })).toBeNull();
    expect(pulsedAudioOf({ action: "audio.state", audio: { ...audio, mode: "LOUD" } })).toBeNull();
  });

  it("refuses a message that is not one of ours", () => {
    expect(parseStoryEvent({ type: "scene_element.upserted" })).toBeNull();
    expect(parseStoryEvent("hello")).toBeNull();
    expect(parseStoryEvent({ v: 2, at: "", idStory: 7, type: "scene.changed" })).toBeNull();
  });
});

describe("storyEventTitle", () => {
  it("names the element an upsert carries and the status it is in", () => {
    const title = storyEventTitle({
      v: 1,
      at: "",
      idStory: 7,
      type: "scene_element.upserted",
      element: toPublicElement(element, null, true, false),
      sceneElement: toPublicSceneElement(link, null),
    });
    expect(title).toBe("scene_element.upserted · Zed (READY)");
  });

  it("names the element and the action of a pulse", () => {
    expect(
      storyEventTitle({
        v: 1,
        at: "",
        idStory: 7,
        type: "scene_element.custom",
        idStoryScene: 3,
        idElement: 5,
        idSceneElement: 11,
        custom: { action: "preview.open" },
      }),
    ).toBe("scene_element.custom · element 5 (preview.open)");
  });

  it("names the link whose audio changed, and whether it plays", () => {
    const changed = {
      v: 1 as const,
      at: "",
      idStory: 7,
      type: "scene_audio.changed" as const,
      idStoryScene: 3,
      idSceneElement: 11,
    };
    const audio = toPublicAudio(link, "BACKGROUND", "https://blob/rain.mp3");
    expect(storyEventTitle({ ...changed, audio: { ...audio, startedAt: "x" } })).toBe(
      "scene_audio.changed · link 11 (playing)",
    );
    expect(storyEventTitle({ ...changed, audio })).toBe("scene_audio.changed · link 11 (stopped)");
    expect(storyEventTitle({ ...changed, audio: null })).toBe(
      "scene_audio.changed · link 11 (none)",
    );
  });

  it("says when the table is on no scene", () => {
    expect(
      storyEventTitle({ v: 1, at: "", idStory: 7, type: "scene.changed", idStoryScene: null }),
    ).toBe("scene.changed · scene none");
  });
});
