import { describe, it } from "node:test";
import { expect } from "expect";
import { act, renderHook } from "@testing-library/react";
import type { PictureState } from "@/lib/annotations";
import type { ElementDetail } from "@/lib/run";
import type { SceneItem } from "@/lib/scene-elements";
import { useSceneItems } from "./use-scene-items";

const dafydd: SceneItem = {
  key: "PERSON:5:9",
  kind: "PERSON",
  label: "Dafydd",
  detail: "Shell seller",
  imageUrl: null,
  idSceneElement: 9,
  sceneStatus: "READY",
  sceneTags: ["scene"],
  showInfo: true,
  fields: { initial_name: null, name: "Dafydd", title: "Shell seller", label: null },
  showing: "name",
};
// Dafydd in the scene a second time, with his own link.
const dafyddAgain: SceneItem = {
  ...dafydd,
  key: "PERSON:5:12",
  idSceneElement: 12,
  label: "Dafydd 2",
};
const lantern: SceneItem = {
  key: "THING:6:10",
  kind: "THING",
  label: "Lantern",
  detail: null,
  imageUrl: null,
  idSceneElement: 10,
  sceneStatus: "READY",
  sceneTags: ["scene"],
};

describe("useSceneItems", () => {
  it("puts an item in once, however often it is put", () => {
    const { result } = renderHook(() => useSceneItems([]));
    act(() => {
      result.current.put(dafydd);
      result.current.put(dafydd);
      result.current.put(lantern);
    });
    expect(result.current.items.map((item) => item.key)).toEqual(["PERSON:5:9", "THING:6:10"]);
  });

  it("takes an item off by key and a link off by its id, leaving the element's other pill", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, dafyddAgain, lantern]));
    act(() => result.current.remove("THING:6:10"));
    expect(result.current.items.map((item) => item.key)).toEqual(["PERSON:5:9", "PERSON:5:12"]);
    act(() => result.current.removeLink(9));
    expect(result.current.items.map((item) => item.key)).toEqual(["PERSON:5:12"]);
  });

  it("replaces the pill of the item's link alone, leaving the element's other copy as it was", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, dafyddAgain, lantern]));
    act(() => result.current.replace({ ...dafyddAgain, label: "Dai" }));
    expect(result.current.items.map((item) => [item.key, item.label])).toEqual([
      ["PERSON:5:9", "Dafydd"],
      ["PERSON:5:12", "Dai"],
      ["THING:6:10", "Lantern"],
    ]);
  });

  it("replaces a pill whose edit changed its kind, under the new kind's key", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, dafyddAgain, lantern]));
    act(() => result.current.replace({ ...dafydd, key: "PLACE:5:9", kind: "PLACE" }));
    expect(result.current.items.map((item) => item.key)).toEqual([
      "PLACE:5:9",
      "PERSON:5:12",
      "THING:6:10",
    ]);
  });

  it("replaces something the page alone holds by its element", () => {
    const held: SceneItem = {
      key: "PERSON:7",
      kind: "PERSON",
      label: "Gwen",
      detail: null,
      imageUrl: null,
    };
    const { result } = renderHook(() => useSceneItems([held, lantern]));
    act(() => result.current.replace({ ...held, label: "Gwenllian" }));
    expect(result.current.items.map((item) => item.label)).toEqual(["Gwenllian", "Lantern"]);
  });

  it("sets a picture on every pill of the element", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, lantern]));
    act(() => result.current.setImage(5, "https://x.test/dai.png"));
    expect(result.current.items[0].imageUrl).toBe("https://x.test/dai.png");
    expect(result.current.items[1].imageUrl).toBeNull();
  });

  it("counts a link's pictures on its pill alone, and the element's on every pill of it", () => {
    const { result } = renderHook(() =>
      useSceneItems([{ ...dafydd, pictureCounts: { scene: 1, element: 1 } }, dafyddAgain, lantern]),
    );
    act(() => result.current.setPictureCount({ part: "scene", idSceneElement: 9 }, 3));
    expect(result.current.items.map((item) => item.pictureCounts)).toEqual([
      { scene: 3, element: 1 },
      undefined,
      undefined,
    ]);
    act(() => result.current.setPictureCount({ part: "element", idElement: 5 }, 2));
    expect(result.current.items.map((item) => item.pictureCounts)).toEqual([
      { scene: 3, element: 2 },
      { scene: 0, element: 2 },
      undefined,
    ]);
  });

  it("marks the element's pills annotated with its picture, and takes the mark off again", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, lantern]));
    act(() => result.current.setImage(5, "https://x.test/dai.png", true));
    expect(result.current.items[0]).toMatchObject({
      imageUrl: "https://x.test/dai.png",
      annotated: true,
    });
    expect(result.current.items[1].annotated).toBeUndefined();
    act(() => result.current.setImage(5, "https://x.test/dai.png"));
    expect(result.current.items[0].annotated).toBeUndefined();
  });

  it("says the element's pills' picture is covered in fog, and takes the note off again", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, lantern]));
    act(() => result.current.setImage(5, "https://x.test/dai-copy.webp", true, true));
    expect(result.current.items[0]).toMatchObject({
      imageUrl: "https://x.test/dai-copy.webp",
      annotated: true,
      fogCovered: true,
    });
    expect(result.current.items[1].fogCovered).toBeUndefined();
    act(() => result.current.setImage(5, "https://x.test/dai-copy.webp", true));
    expect(result.current.items[0].fogCovered).toBeUndefined();
  });

  it("says the element's pills' picture has fog active, and takes the mark off again", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, lantern]));
    act(() => result.current.setImage(5, "https://x.test/dai-copy.webp", true, false, true));
    expect(result.current.items[0]).toMatchObject({ annotated: true, fogActive: true });
    expect(result.current.items[0].fogCovered).toBeUndefined();
    expect(result.current.items[1].fogActive).toBeUndefined();
    act(() => result.current.setImage(5, "https://x.test/dai-copy.webp", true, true));
    expect(result.current.items[0].fogActive).toBeUndefined();
  });

  const edited: ElementDetail = {
    idElement: 5,
    kind: "CREATURE",
    name: "Dafydd the Shell",
    initialName: "A hooded figure",
    title: "Shell seller",
    description: null,
    notes: null,
    privateNotes: null,
    imageUrl: null,
    status: "READY",
    tags: [],
    url: null,
    urlText: null,
  };

  it("moves an edited element under its new kind's key and keeps what the pill was showing", () => {
    const { result } = renderHook(() => useSceneItems([dafydd]));
    act(() => result.current.editElement(edited));
    const [item] = result.current.items;
    expect(item.key).toBe("CREATURE:5:9");
    expect(item.kind).toBe("CREATURE");
    expect(item.label).toBe("Dafydd the Shell");
    expect(item.showing).toBe("name");
  });

  // The pill showed a fogged players' copy; the element's own picture, which
  // the edit puts in its place, says for itself whether it is one.
  it("takes the element's own picture's annotation and fog note with it when edited", () => {
    const { result } = renderHook(() => useSceneItems([dafydd]));
    act(() => result.current.setImage(5, "https://x.test/cove-copy.webp", true, true));
    act(() =>
      result.current.editElement({ ...edited, imageUrl: "https://x.test/dai.png", picture: null }),
    );
    expect(result.current.items[0].imageUrl).toBe("https://x.test/dai.png");
    expect(result.current.items[0].annotated).toBeUndefined();
    expect(result.current.items[0].fogCovered).toBeUndefined();
    expect(result.current.items[0].fogActive).toBeUndefined();

    const fogged: PictureState = {
      idAttachment: 40,
      shownUrl: "https://x.test/dai-copy.webp",
      canAnnotate: true,
      hasDrawing: true,
      isAnnotated: true,
      fogCovered: true,
      fogActive: true,
    };
    act(() =>
      result.current.editElement({
        ...edited,
        imageUrl: "https://x.test/dai-copy.webp",
        picture: fogged,
      }),
    );
    expect(result.current.items[0]).toMatchObject({
      imageUrl: "https://x.test/dai-copy.webp",
      annotated: true,
      fogCovered: true,
      fogActive: true,
    });
  });

  // The run screen plays a pill's sound from its audio, so an edit to the
  // element as the story holds it carries the kind and the mode to it.
  it("keeps an edited Audio element's sound in step with its mode, and drops it with the kind", () => {
    const rain: SceneItem = {
      ...lantern,
      key: "AUDIO:6:10",
      kind: "AUDIO",
      audio: {
        url: "https://x.test/rain.mp3",
        mode: "EFFECT",
        startedAt: null,
        position: 4,
        loop: true,
        volume: 60,
        forPlayers: true,
      },
    };
    const silent: SceneItem = { ...lantern, key: "AUDIO:7:11", idSceneElement: 11, audio: null };
    const { result } = renderHook(() => useSceneItems([rain, silent]));
    const asAudio = { ...edited, kind: "AUDIO", audioMode: "BACKGROUND" as const };
    act(() => result.current.editElement({ ...asAudio, idElement: 6 }));
    act(() => result.current.editElement({ ...asAudio, idElement: 7 }));
    expect(result.current.items.map((item) => item.audio)).toEqual([
      { ...rain.audio, mode: "BACKGROUND" },
      null,
    ]);

    act(() => result.current.editElement({ ...edited, kind: "THING", idElement: 6 }));
    expect(result.current.items[0].audio).toBeUndefined();
    expect("audio" in result.current.items[0]).toBe(false);
  });

  // An edit that says which file the element plays (ElementDetail.audioUrl).
  it("gives an element made Audio its file, and follows a changed or removed file", () => {
    const { result } = renderHook(() => useSceneItems([lantern]));
    const audio = {
      ...edited,
      idElement: 6,
      kind: "AUDIO",
      audioMode: "EFFECT" as const,
      audioUrl: "https://x.test/bell.mp3",
    };
    act(() => result.current.editElement(audio));
    expect(result.current.items[0].audio).toEqual({
      url: "https://x.test/bell.mp3",
      mode: "EFFECT",
      startedAt: null,
      position: 0,
      loop: false,
      volume: 100,
      forPlayers: true,
    });
    act(() => result.current.editElement({ ...audio, audioUrl: null }));
    expect(result.current.items[0].audio).toBeNull();
  });

  // The panel's audio field, which changes the file without an edit.
  it("puts a file chosen in the panel on every pill of the element, stopped at the start", () => {
    const rain: SceneItem = {
      ...lantern,
      key: "AUDIO:6:10",
      kind: "AUDIO",
      audio: {
        url: "https://x.test/rain.mp3",
        mode: "BACKGROUND",
        startedAt: "2026-12-14T12:00:00.000Z",
        position: 4,
        loop: true,
        volume: 60,
        forPlayers: false,
      },
    };
    const rainAgain: SceneItem = { ...rain, key: "AUDIO:6:12", idSceneElement: 12, audio: null };
    const { result } = renderHook(() => useSceneItems([rain, rainAgain, dafydd]));
    act(() => result.current.setAudio(6, "https://x.test/storm.mp3", "BACKGROUND"));
    expect(result.current.items.map((item) => item.audio)).toEqual([
      { ...rain.audio, url: "https://x.test/storm.mp3", startedAt: null, position: 0 },
      {
        url: "https://x.test/storm.mp3",
        mode: "BACKGROUND",
        startedAt: null,
        position: 0,
        loop: false,
        volume: 100,
        forPlayers: true,
      },
      undefined,
    ]);
    act(() => result.current.setAudio(6, null, "BACKGROUND"));
    expect(result.current.items.map((item) => item.audio)).toEqual([null, null, undefined]);
  });

  it("sets a status by key and patches a link by its id alone", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, dafyddAgain]));
    act(() => result.current.setStatus("PERSON:5:9", "TAPPED"));
    expect(result.current.items.map((item) => item.sceneStatus)).toEqual(["TAPPED", "READY"]);
    act(() => result.current.patchLink(12, { showInfo: false, sceneStatus: "INVISIBLE" }));
    expect(result.current.items[0].showInfo).toBe(true);
    expect(result.current.items[1]).toMatchObject({ showInfo: false, sceneStatus: "INVISIBLE" });
  });

  it("renames the stacks the pills are filed under, and loads a space afresh", () => {
    const { result } = renderHook(() => useSceneItems([dafydd, lantern]));
    act(() => result.current.renameTags((tag) => (tag === "scene" ? "the docks" : tag)));
    expect(result.current.items.every((item) => item.sceneTags?.[0] === "the docks")).toBe(true);
    act(() => result.current.load([lantern]));
    expect(result.current.items).toEqual([lantern]);
  });

  it("keeps each function's identity across renders", () => {
    const { result } = renderHook(() => useSceneItems([]));
    const before = result.current;
    act(() => result.current.put(lantern));
    expect(result.current.setStatus).toBe(before.setStatus);
    expect(result.current.put).toBe(before.put);
    expect(result.current.items).not.toBe(before.items);
  });
});
