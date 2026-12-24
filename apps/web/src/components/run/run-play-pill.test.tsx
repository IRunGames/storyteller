import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { useState, type ReactNode } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, pause, settle } from "@/test/act";
import { sceneItemsStub } from "@/test/scene-items";
import { currentUser, mockNavigation } from "@/test/mocks";
import { Toaster } from "@/components/ui/toaster";
import { SceneItemsProvider } from "@/components/table-shell/scene-items-context";
import { useSceneItems } from "@/components/table-shell/use-scene-items";
import { AudioPlayerProvider } from "@/components/audio/audio-player";
import { installFakeAudio } from "@/test/fake-audio";
import { RunAudioProvider } from "./run-audio-context";
import type { Attachment } from "@/lib/attachments";
import type { ElementPanelDetail } from "@/lib/run";
import type { PictureUp, SceneItem } from "@/lib/scene-elements";
import type { StatusOption } from "@/lib/status";
import {
  carriedGroups,
  evaluateStatBlock,
  type StatBlock,
  type StatBlockDefinition,
} from "@/lib/stat-blocks";
import type { SetElementTagsResult } from "@/components/elements/actions";
import type {
  PulseSceneElementResult,
  SceneAudioChange,
  SetSceneElementAudioResult,
  SetSceneElementShowingResult,
  SetSceneElementShowInfoResult,
  SetSceneElementStatusResult,
} from "@/components/scene-elements/actions";

const sa_setSceneElementStatus = mock.fn(
  async (
    _story: number,
    _scene: number,
    _element: number,
    status: string,
  ): Promise<SetSceneElementStatusResult> => ({ ok: true, status }),
);

const sa_setSceneElementShowInfo = mock.fn(
  async (
    _story: number,
    _scene: number,
    _element: number,
    showInfo: boolean,
  ): Promise<SetSceneElementShowInfoResult> => ({ ok: true, showInfo }),
);

const sa_pulseSceneElement = mock.fn(
  async (
    _story: number,
    _scene: number,
    _element: number,
    _custom: { action: string },
  ): Promise<PulseSceneElementResult> => ({ ok: true }),
);

// An Audio element's controls: the link's sound as the server settles it.
const sa_setSceneElementAudio = mock.fn(
  async (
    _story: number,
    _scene: number,
    _element: number,
    change: SceneAudioChange,
  ): Promise<SetSceneElementAudioResult> => ({
    ok: true,
    audio: {
      url: "https://blob.test/rain.mp3",
      mode: "BACKGROUND",
      startedAt: change.playing ? new Date().toISOString() : null,
      position: change.position ?? 0,
      loop: change.loop ?? false,
      volume: change.volume ?? 100,
      forPlayers: change.forPlayers ?? true,
    },
  }),
);

const sa_setSceneElementShowing = mock.fn(
  async (
    _story: number,
    _scene: number,
    _element: number,
    showing: string,
  ): Promise<SetSceneElementShowingResult> => ({
    ok: true,
    showing: showing as "initial_name" | "name" | "title",
  }),
);

const detail: ElementPanelDetail = {
  element: {
    idElement: 5,
    kind: "PERSON",
    name: "Dafydd",
    initialName: "A hooded figure",
    title: "Shell seller",
    description: "Sells shells.\nKnows the tides.",
    notes: null,
    privateNotes: null,
    imageUrl: null,
    // Pending, so its pill reads apart from the link's Ready.
    status: "PENDING",
    tags: ["harbour"],
    url: null,
    urlText: null,
  },
  link: {
    idSceneElement: 9,
    status: "READY",
    tags: ["scene"],
    showInfo: true,
    url: null,
    urlText: null,
    label: null,
    privateNotes: null,
    createdAt: new Date("2026-10-08T12:00:00Z"),
  },
};
// The annotator and the pictures' Annotate for players. The drawing is
// never loaded here: the annotator's own suite draws in it.
const sa_setAnnotated = mock.fn(async (_picture: number, _on: boolean) => ({
  ok: true as const,
  annotation: null,
}));
const sa_getAnnotation = mock.fn(async (_picture: number) => null);
const sa_openAnnotation = mock.fn(async (_picture: number) => ({
  ok: false as const,
  error: "Not here.",
}));
// The picture read back after a change; none unless a case says.
type ReadBack = {
  idAttachment: number;
  shownUrl: string | null;
  canAnnotate: boolean;
  hasDrawing: boolean;
  isAnnotated: boolean;
  fogCovered: boolean;
  fogActive: boolean;
  behind: boolean;
};
const sa_getPictureState = mock.fn(async (_picture: number): Promise<ReadBack | null> => null);
// The picture behind the pill, as its preview finds it.
const scenePicture = {
  idAttachment: 77,
  shownUrl: "https://x.test/9.png",
  canAnnotate: true,
  hasDrawing: false,
  isAnnotated: false,
  fogCovered: false,
  fogActive: false,
};
const sa_getScenePicture = mock.fn(
  async (_story: number, _link: number): Promise<typeof scenePicture | null> => scenePicture,
);
const sa_getElementDetail = mock.fn(
  async (_story: number, _element: number, _scene: number | null, _link: number | null) => detail,
);

// Keyed by the element and its link, as linkedItem keys a pill (playItemKey).
const linked = (sceneStatus: string): SceneItem => ({
  key: "PERSON:5:9",
  kind: "PERSON",
  label: "A hooded figure",
  detail: "Shell seller",
  imageUrl: null,
  sceneTags: ["scene"],
  sceneStatus,
  idSceneElement: 9,
  showInfo: true,
  fields: { initial_name: "A hooded figure", name: "Dafydd", title: "Shell seller", label: null },
  showing: "initial_name",
});

// Every status may move to any other, as both workflows allow.
const options = (keys: string[]): StatusOption[] =>
  keys.map((key) => ({
    key,
    label: key.charAt(0) + key.slice(1).toLowerCase(),
    description: null,
    from: null,
  }));
const sa_listStatusOptions = mock.fn(async (table: string) =>
  table === "scene_elements"
    ? options(["READY", "INVISIBLE", "TAPPED", "DISABLED"])
    : options(["PENDING", "READY", "INACTIVE"]),
);
const sa_setRowStatus = mock.fn(async (_table: string, _id: number, status: string) => ({
  ok: true as const,
  status,
}));

// Zag only selects the highlighted item, and opens with its input modality
// "virtual", so a lone synthetic hover is ignored: the nudge loop
// status-pill.test.tsx uses, moving the pointer until the highlight shows.
async function choose(user: ReturnType<typeof userEvent.setup>, item: HTMLElement) {
  let step = 0;
  await waitFor(async () => {
    step += 1;
    await user.pointer({ target: item, coords: { clientX: step, clientY: step } });
    expect(item).toHaveAttribute("data-highlighted");
  });
  await user.click(item);
}

const sa_updateSceneElement = mock.fn(
  async (_story: number, _scene: number, _element: number, values: Record<string, string>) => ({
    ok: true as const,
    item: {
      ...linked(values.sceneStatus),
      label: values.initialName || values.name,
      detail: values.title || null,
      fields: {
        initial_name: values.initialName || null,
        name: values.name,
        title: values.title || null,
      },
    },
    copies: [] as SceneItem[],
  }),
);

const sa_moveSceneElement = mock.fn(
  async (_story: number, _scene: number, _element: number, _from: string | null, to: string) => ({
    ok: true as const,
    item: { ...linked("READY"), sceneTags: [to] },
  }),
);

const picture = (
  idAttachment: number,
  fileName: string,
  kind: "STORY" | "STORY_SCENE" | "SCENE_ELEMENT" | "ELEMENT",
) => ({
  idAttachment,
  idStory: -4,
  kind,
  idExternal: { STORY: -4, STORY_SCENE: -15, SCENE_ELEMENT: 9, ELEMENT: 5 }[kind],
  idAttachmentUse: kind === "STORY" ? null : idAttachment,
  status: "READY",
  url: `https://x.test/${idAttachment}.png`,
  isUploaded: true,
  fileName,
  isCover: false,
  tags: [],
  createdAt: null,
  updatedAt: null,
});
// The link's own pictures for this scene, which the panel's Cover and Other
// images read; a test that changes them puts the list as the database would
// then have it. The scene's pictures are what the + for a cover lists under
// Scene.
let linkRows: Attachment[] = [picture(42, "Lantern.png", "SCENE_ELEMENT")];
// The element's own pictures, which the story part's thumbnail opens; none
// unless a case says.
let elementRows: Attachment[] = [];
const sa_listAttachments = mock.fn(async (kind: string, _id: number) =>
  kind === "STORY"
    ? [picture(30, "Hooded figure.png", "STORY"), picture(31, "Harbour.png", "STORY")]
    : kind === "STORY_SCENE"
      ? [picture(40, "Stall.png", "STORY_SCENE")]
      : kind === "ELEMENT"
        ? elementRows
        : linkRows,
);
const sa_searchAttachments = mock.fn(async (_kind: string, _id: number, _q: string) => [31]);
// A picture the link already uses is only tagged; another is added, tagged.
const sa_attachAsCover = mock.fn(async (_kind: string, _holder: number, idAttachment: number) => {
  const held = linkRows.some((row) => row.idAttachment === idAttachment);
  linkRows = [
    ...linkRows.map((row) => ({ ...row, isCover: row.idAttachment === idAttachment })),
    ...(held ? [] : [{ ...picture(idAttachment, "Cover.png", "SCENE_ELEMENT"), isCover: true }]),
  ];
  return { ok: true as const, url: `https://x.test/${idAttachment}.png` };
});
const sa_setAttachmentCover = mock.fn(
  async (kind: string, _holder: number, idAttachment: number, isCover: boolean) => {
    // A holder has one cover: making one takes it from the rest.
    const covered = (rows: Attachment[]) =>
      rows.map((row) =>
        row.idAttachment === idAttachment
          ? { ...row, isCover }
          : { ...row, isCover: isCover ? false : row.isCover },
      );
    if (kind === "ELEMENT") elementRows = covered(elementRows);
    else linkRows = covered(linkRows);
  },
);
const sa_setAttachmentFileName = mock.fn(async (_id: number, _fileName: string) => {});
const sa_detachFromHolder = mock.fn(async (_kind: string, _holder: number, ids: number[]) => {
  linkRows = linkRows.filter((row) => !ids.includes(row.idAttachment));
  return { ok: true as const, detached: ids };
});
const sa_attachToHolder = mock.fn(async (_kind: string, _holder: number, ids: number[]) => {
  linkRows = [...linkRows, ...ids.map((id) => picture(id, `Added ${id}.png`, "SCENE_ELEMENT"))];
  return { ok: true as const, attached: ids };
});
// A typed link, READY at once, which the link's pictures then list first.
const sa_createAttachment = mock.fn(async (input: { url?: string }) => {
  const row = { ...picture(50, "", "SCENE_ELEMENT"), url: input.url ?? null, isUploaded: false };
  linkRows = [{ ...row, fileName: null }, ...linkRows];
  return { idAttachment: 50, status: "READY", isCover: false };
});
// An Audio element's file, as its panel's audio field reads and changes it.
const sa_getElementAudio = mock.fn(async (_element: number) => ({
  idAttachment: 41,
  fileName: "rain.mp3",
  url: "https://blob.test/rain.mp3",
}));
const sa_setElementAudio = mock.fn(async (_element: number, _attachment: number | null) => ({
  ok: true as const,
}));

const sa_setElementImage = mock.fn(
  async (_story: number, _element: number, idAttachment: number | null) => ({
    ok: true as const,
    imageUrl: idAttachment === null ? null : `https://x.test/${idAttachment}.png`,
  }),
);

const sa_unlinkSceneElement = mock.fn(async (_story: number, _scene: number, _element: number) => ({
  ok: true as const,
}));

const sa_setElementTags = mock.fn(
  async (_story: number, _element: number, tags: string[]): Promise<SetElementTagsResult> => ({
    ok: true,
    tags,
  }),
);

let RunPlayPill: typeof import("./run-play-pill").RunPlayPill;
let useRunAudio: typeof import("./use-run-audio").useRunAudio;

// jsdom lays nothing out, so a line never overflows on its own: the widths
// are stubbed so that only a title longer than the pill is wider than its
// box. Restored after each use.
function withOverflowingTitle(run: () => Promise<void>) {
  const scroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")!;
  const client = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 100 });
  Object.defineProperty(Element.prototype, "scrollWidth", {
    configurable: true,
    get(this: Element) {
      return (this.textContent?.length ?? 0) > 30 ? 400 : 50;
    },
  });
  return run().finally(() => {
    Object.defineProperty(Element.prototype, "scrollWidth", scroll);
    Object.defineProperty(Element.prototype, "clientWidth", client);
  });
}

// A one-group template, for the element's own block: the panel folds it
// under the rows and offers to copy it to the link.
const statDefinition: StatBlockDefinition = {
  groups: [
    {
      name: "combat",
      label: "Combat",
      keyedBy: "",
      rollAll: false,
      canHaveMultiples: false,
      stats: [
        {
          name: "hp",
          label: "HP",
          type: "pool",
          rack: [],
          computedAs: "",
          visible: true,
          format: "number",
          description: "",
          sticky: false,
          static: false,
          roll: "",
          global: false,
          upDown: true,
          leftRight: false,
          initialRoll: "",
          initialFrom: "",
        },
      ],
    },
  ],
};
const blockOf = (block: StatBlock) => ({
  idSystem: -90,
  label: "Palladium",
  definition: statDefinition,
  stored: true,
  block,
  carried: carriedGroups(statDefinition, block).map((group) => group.name),
  groups: evaluateStatBlock(statDefinition, block),
});
// The element's own blocks and the link's copy, when a test gives them some.
let elementBlocks: ReturnType<typeof blockOf>[] = [];
let linkBlocks: ReturnType<typeof blockOf>[] = [];
const sa_getStatBlocks = mock.fn(async (holder: { idElement?: number }) =>
  holder.idElement !== undefined ? elementBlocks : linkBlocks,
);
const sa_copyStatBlocksFromElement = mock.fn(async (_holder: unknown) => ({
  ok: true as const,
  blocks: elementBlocks,
}));

describe("RunPlayPill", () => {
  before(async () => {
    // The element panel's rows load the element's stat blocks as they mount.
    mock.module("@/components/stat-blocks/actions", {
      namedExports: {
        sa_getStatBlocks,
        sa_setStat: mock.fn(),
        sa_rollStat: mock.fn(),
        sa_copyStatBlocksFromElement,
      },
    });
    mock.module("@/components/scene-elements/actions", {
      namedExports: {
        sa_setSceneElementStatus,
        sa_setSceneElementShowInfo,
        sa_pulseSceneElement,
        sa_setSceneElementShowing,
        sa_setSceneElementAudio,
        sa_updateSceneElement,
        sa_moveSceneElement,
        sa_unlinkSceneElement,
      },
    });
    // The + for a picture lists the story's and the scene's attachments;
    // the panel's In this scene card reads and changes the link's own.
    mock.module("@/components/uploads/actions", {
      namedExports: {
        sa_listAttachments,
        sa_searchAttachments,
        sa_attachAsCover,
        sa_detachFromHolder,
        sa_attachToHolder,
        sa_createAttachment,
        sa_setAttachmentCover,
        sa_setAttachmentFileName,
        sa_getElementAudio,
        sa_setElementAudio,
      },
    });
    mock.module("@/components/elements/actions", {
      namedExports: {
        sa_getElementDetail,
        sa_updateStoryElement: mock.fn(),
        sa_setElementImage,
        sa_setElementTags,
        sa_listElementHistory: mock.fn(async () => ({ rows: [], hasMore: false })),
      },
    });
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions, sa_setRowStatus },
    });
    mock.module("@/components/annotations/actions", {
      namedExports: {
        sa_openAnnotation,
        sa_getPictureState,
        sa_setAnnotated,
        sa_getAnnotation,
        sa_saveAnnotation: mock.fn(),
        sa_refreshPlayersCopy: mock.fn(async () => ({ ok: true })),
        sa_getScenePicture,
      },
    });
    // The Pictures popover is the Pictures card's field, whose uploads are
    // the signed-in user's and whose cover refreshes the page.
    mockNavigation();
    const user = currentUser();
    mock.module("@/components/auth/user-provider", {
      namedExports: {
        useUser: () => user,
        useOptionalUser: () => user,
        UserProvider: ({ children }: { children: ReactNode }) => children,
      },
    });
    ({ RunPlayPill } = await import("./run-play-pill"));
    ({ useRunAudio } = await import("./use-run-audio"));
  });

  beforeEach(() => {
    sa_setSceneElementStatus.mock.resetCalls();
    sa_setSceneElementShowInfo.mock.resetCalls();
    sa_pulseSceneElement.mock.resetCalls();
    sa_setSceneElementShowing.mock.resetCalls();
    sa_setSceneElementAudio.mock.resetCalls();
    sa_getElementDetail.mock.resetCalls();
    sa_setRowStatus.mock.resetCalls();
    sa_updateSceneElement.mock.resetCalls();
    sa_moveSceneElement.mock.resetCalls();
    sa_setElementImage.mock.resetCalls();
    sa_listAttachments.mock.resetCalls();
    sa_attachAsCover.mock.resetCalls();
    sa_setAttachmentCover.mock.resetCalls();
    sa_setAttachmentFileName.mock.resetCalls();
    sa_detachFromHolder.mock.resetCalls();
    sa_attachToHolder.mock.resetCalls();
    sa_createAttachment.mock.resetCalls();
    sa_setElementTags.mock.resetCalls();
    sa_setAnnotated.mock.resetCalls();
    sa_getAnnotation.mock.resetCalls();
    sa_getScenePicture.mock.resetCalls();
    sa_getScenePicture.mock.restore();
    sa_openAnnotation.mock.resetCalls();
    sa_getPictureState.mock.resetCalls();
    sa_getPictureState.mock.restore();
    linkRows = [picture(42, "Lantern.png", "SCENE_ELEMENT")];
    elementRows = [];
  });

  afterEach(clearToasts);

  // The pill as the table holds it: in the table's own play space
  // (useSceneItems), so the status menu's change shows. Given more than one
  // item, a pill for each, as a stack draws them.
  function Holder({
    start,
    idStoryScene,
    otherStacks,
  }: {
    start: SceneItem | SceneItem[];
    idStoryScene: number | null;
    otherStacks: string[];
  }) {
    const sceneItems = useSceneItems(Array.isArray(start) ? start : [start]);
    // The table's audio, as the run table mounts it around its play space.
    const audio = useRunAudio({ idStory: -4, idStoryScene, local: false, items: sceneItems.items });
    // Which pill has its picture up is the table's state, not the item's.
    const [pictureUp, setPictureUp] = useState<PictureUp | null>(null);
    return (
      <SceneItemsProvider value={sceneItems}>
        <AudioPlayerProvider tracks={audio.tracks}>
          <RunAudioProvider value={audio}>
            {sceneItems.items.map((item) => (
              <RunPlayPill
                key={item.key}
                idStory={-4}
                idStoryScene={idStoryScene}
                item={item}
                stackTag="scene"
                sceneStacks={["scene", ...otherStacks]}
                pictureUp={pictureUp}
                onPictureUpChange={(key, up) =>
                  setPictureUp((current) => up ?? (current?.key === key ? null : current))
                }
              />
            ))}
          </RunAudioProvider>
        </AudioPlayerProvider>
      </SceneItemsProvider>
    );
  }

  const render = (
    item: SceneItem | SceneItem[],
    idStoryScene: number | null = -15,
    otherStacks: string[] = ["assets"],
  ) =>
    renderWithProviders(
      <>
        <Holder start={item} idStoryScene={idStoryScene} otherStacks={otherStacks} />
        <Toaster />
      </>,
    );

  // A background track on the same link the panel's detail reads.
  const audioLinked = (): SceneItem => ({
    ...linked("READY"),
    key: "AUDIO:5:9",
    kind: "AUDIO",
    audio: {
      url: "https://blob.test/rain.mp3",
      mode: "BACKGROUND",
      startedAt: null,
      position: 0,
      loop: false,
      volume: 100,
      forPlayers: true,
    },
  });

  it("draws an Audio element's controls under its name, and plays it for the table", async () => {
    const fakes = installFakeAudio();
    try {
      const u = userEvent.setup();
      const { container } = render(audioLinked());
      await u.click(within(container).getByRole("button", { name: "Play" }));
      expect(sa_setSceneElementAudio.mock.calls.map((call) => call.arguments)).toEqual([
        [-4, -15, 9, { playing: true, position: 0 }],
      ]);
      // The press unlocked sound on this device, inside the click.
      expect(fakes.context?.resumeCount).toBe(1);
    } finally {
      fakes.restore();
    }
  });

  it("offers an Audio element's Play for players in its panel, the switch its pill keeps by its volume", async () => {
    const fakes = installFakeAudio();
    try {
      const u = userEvent.setup();
      const { container } = render(audioLinked());
      await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
      const region = await screen.findByRole("region", { name: "About A hooded figure" });
      const forPlayers = await within(region).findByRole("switch", { name: "Play for players" });
      expect(forPlayers).toBeChecked();
      await u.click(forPlayers);
      // Paused, so the switch goes alone.
      expect(sa_setSceneElementAudio.mock.calls.map((call) => call.arguments)).toEqual([
        [-4, -15, 9, { forPlayers: false }],
      ]);
      await waitFor(() => expect(forPlayers).not.toBeChecked());

      await u.click(within(container).getByRole("button", { name: "Volume" }));
      const panel = await screen.findByRole("dialog", { name: "Volume" });
      expect(within(panel).getByRole("switch", { name: "Play for players" })).not.toBeChecked();
    } finally {
      fakes.restore();
    }
  });

  it("follows a file taken off or chosen in its panel's audio field, with no reload", async () => {
    const fakes = installFakeAudio();
    sa_getElementDetail.mock.mockImplementation(async () => ({
      ...detail,
      element: { ...detail.element, kind: "AUDIO", audioMode: "BACKGROUND" as const },
    }));
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "STORY"
        ? [
            {
              ...picture(45, "storm.mp3", "STORY"),
              url: "https://blob.test/storm.mp3",
              contentType: "audio/mpeg",
            },
          ]
        : linkRows,
    );
    try {
      const u = userEvent.setup();
      const { container } = render(audioLinked());
      const play = within(container).getByRole("button", { name: "Play" });
      expect(play).toHaveAttribute("aria-disabled", "false");
      await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
      const region = await screen.findByRole("region", { name: "About A hooded figure" });
      const field = await within(region).findByRole("group", { name: "Audio file" });

      await u.click(await within(field).findByRole("button", { name: "Remove audio" }));
      const ask = await screen.findByRole("dialog");
      await u.click(within(ask).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(play).toHaveAttribute("aria-disabled", "true"));

      await u.click(within(field).getByRole("button", { name: "Choose from the story" }));
      await u.click(await within(field).findByRole("button", { name: "Use storm.mp3" }));
      await waitFor(() => expect(play).toHaveAttribute("aria-disabled", "false"));
      expect(sa_setElementAudio.mock.calls.map((call) => call.arguments)).toEqual([
        [5, null],
        [5, 45],
      ]);
      // The pill's sound is the new file, at rest.
      expect(fakes.element("https://blob.test/storm.mp3").paused).toBe(true);
    } finally {
      fakes.restore();
      sa_getElementDetail.mock.restore();
      sa_listAttachments.mock.restore();
    }
  });

  it("draws no audio controls on another kind's pill", async () => {
    const { container } = render(linked("READY"));
    await settle();
    expect(within(container).queryByRole("button", { name: "Play" })).toBeNull();
    expect(within(container).queryByRole("button", { name: "Loop" })).toBeNull();
  });

  it("moves the status from the menu, whose button names and shows the status held", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    const button = within(container).getByRole("button", {
      name: "Ready: change A hooded figure's status",
    });
    await u.hover(button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Ready");
    await u.click(button);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "Ready",
      "Invisible",
      "Tapped",
      "Disabled",
    ]);
    expect(items[0]).toHaveAttribute("aria-checked", "true");

    await choose(u, items[2]);
    await waitFor(() =>
      expect(container.querySelector("[data-scene-status]")).toHaveAttribute(
        "data-scene-status",
        "TAPPED",
      ),
    );
    expect(sa_setSceneElementStatus.mock.calls[0].arguments).toEqual([-4, -15, 9, "TAPPED"]);
    expect(
      within(container).getByRole("button", { name: "Tapped: change A hooded figure's status" }),
    ).toBeInTheDocument();
  });

  it("puts the status back and says so when the menu is refused", async () => {
    const u = userEvent.setup();
    sa_setSceneElementStatus.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not in this scene.",
    }));
    const { container } = render(linked("READY"));

    await u.click(
      within(container).getByRole("button", { name: "Ready: change A hooded figure's status" }),
    );
    await choose(u, await screen.findByRole("menuitemradio", { name: "Disabled" }));

    expect(await screen.findByText("That element is not in this scene.")).toBeInTheDocument();
    expect(container.querySelector("[data-scene-status]")).toHaveAttribute(
      "data-scene-status",
      "READY",
    );
  });

  it("toggles whether the players see the element's info, and puts it back when refused", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    const toggle = within(container).getByRole("button", { name: "Showing info to users" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle.querySelectorAll("svg")).toHaveLength(1);
    await u.click(toggle);
    const off = await within(container).findByRole("button", {
      name: "Info not showing – click to show",
    });
    expect(off).toHaveAttribute("aria-pressed", "false");
    // The struck-through info: a second icon laid over the first.
    expect(off.querySelectorAll("svg")).toHaveLength(2);
    expect(sa_setSceneElementShowInfo.mock.calls[0].arguments).toEqual([-4, -15, 9, false]);

    sa_setSceneElementShowInfo.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not in this scene.",
    }));
    await u.click(off);
    expect(await screen.findByText("That element is not in this scene.")).toBeInTheDocument();
    expect(
      within(container).getByRole("button", { name: "Info not showing – click to show" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("draws a hidden element with a border and glow, and a disabled one in grey italics", async () => {
    const hidden = render(linked("INVISIBLE"));
    await settle();
    const hiddenPill = hidden.container.querySelector("[data-scene-status]");
    expect(hiddenPill).toHaveStyle({ borderWidth: "2px" });
    expect(getComputedStyle(hiddenPill!).boxShadow).toContain("run-hidden");
    hidden.unmount();

    const disabled = render(linked("DISABLED"));
    await settle();
    expect(within(disabled.container).getByText("A hooded figure").parentElement).toHaveStyle({
      fontStyle: "italic",
    });
    expect(disabled.container.querySelector("[data-scene-status]")).not.toHaveStyle({
      borderWidth: "2px",
    });
    disabled.unmount();

    // Tapped: no border, and the menu's button says so.
    const tapped = render(linked("TAPPED"));
    await settle();
    expect(
      within(tapped.container).getByRole("button", {
        name: "Tapped: change A hooded figure's status",
      }),
    ).toBeInTheDocument();
    expect(tapped.container.querySelector("[data-scene-status]")).not.toHaveStyle({
      borderWidth: "2px",
    });
  });

  it("draws a drop by the name for the link's health, white when full and dark red at none", async () => {
    const u = userEvent.setup();
    const hurt = render({ ...linked("READY"), health: 40 });
    const drop = within(hurt.container).getByRole("img", { name: "Health 40%" });
    // Mixed from white at 40% toward the template's dark red.
    expect(drop.querySelector("svg")!.getAttribute("fill")).toBe(
      "color-mix(in oklab, white 40%, var(--chakra-colors-run-health-empty))",
    );
    // The drop is beside the name's dropdown, not part of it.
    await u.click(drop);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    hurt.unmount();

    const fine = render(linked("READY"));
    await settle();
    expect(within(fine.container).queryByRole("img", { name: /^Health/ })).not.toBeInTheDocument();
  });

  it("opens the element and its place in the scene in place, from the chevron", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    const chevron = screen.getByRole("button", { name: "About A hooded figure" });
    expect(chevron).toHaveAttribute("aria-expanded", "false");
    await u.click(chevron);

    // Under the pill, not in a dialog over it.
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    expect(container.contains(popover)).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    expect(within(popover).getByRole("heading", { name: "Dafydd" })).toBeInTheDocument();
    expect(await within(popover).findByText("Person")).toBeInTheDocument();
    // Opened from a pill, the panel shows the scene element's own stat blocks.
    await waitFor(() =>
      expect(sa_getStatBlocks.mock.calls.at(-1)?.arguments).toEqual([
        { idStory: -4, idSceneElement: 9 },
      ]),
    );
    // The scene's card first, under its SCENE pill, the element's rows under
    // a STORY pill; neither is a heading.
    const headings = within(popover).getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual(["Dafydd", "History"]);
    const card = within(popover).getByTestId("scene-card");
    expect(within(card).getByTestId("element-panel-scene")).toHaveTextContent("SCENE");
    expect(within(popover).getByTestId("element-panel-story")).toHaveTextContent("STORY");
    // The element's kind on the status line, with the pictures' thumbnail,
    // not among the rows.
    const storyPictures = within(popover).getByRole("button", { name: "Pictures of Dafydd" });
    const statusLine = storyPictures.parentElement?.parentElement as HTMLElement;
    expect(within(statusLine).getByText("Person")).toBeInTheDocument();
    expect(within(popover).queryByText("Kind")).not.toBeInTheDocument();
    // The history of the element's other scenes, closed, at the bottom.
    expect(within(popover).getByRole("button", { name: "History" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    // Whether the players see the info, the pill's toggle again on the
    // heading's line, pressed the same way.
    expect(within(popover).getByRole("button", { name: "Showing info to users" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The stack the element is in, on the heading's line, as a menu.
    expect(within(popover).getByRole("button", { name: "Stack for Dafydd" })).toHaveTextContent(
      "scene",
    );
    expect(within(popover).getByText("A hooded figure")).toBeInTheDocument();
    expect(within(popover).getByText(/Knows the tides/)).toBeInTheDocument();
    expect(within(popover).getByText("harbour")).toBeInTheDocument();
    expect(within(popover).getByText("scene")).toBeInTheDocument();
    // When it was added is the SCENE pill's tooltip, to the minute, not
    // only the day; there is no Added row.
    expect(within(popover).queryByText("Added")).not.toBeInTheDocument();
    await u.hover(within(card).getByTestId("element-panel-scene"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      /^Added Oct \d{1,2}, 2026, \d{1,2}:\d{2}\s[AP]M/,
    );
    // The link's own pictures for this scene sit behind the Pictures
    // thumbnail, read once for it as the panel opens: the one it has, and
    // under it the story's pictures to add.
    expect(sa_listAttachments.mock.calls.map((call) => call.arguments)).toEqual([
      ["SCENE_ELEMENT", 9],
    ]);
    await u.click(within(popover).getByRole("button", { name: "Pictures in this scene" }));
    const pictures = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    const tiles = await within(pictures).findByRole("list", { name: "Pictures of Dafydd" });
    expect(
      await within(tiles).findByRole("button", { name: "Preview Lantern.png" }),
    ).toBeInTheDocument();
    expect(
      await within(pictures).findByRole("button", { name: "Add Hooded figure.png" }),
    ).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Pictures in this scene" })).toBeNull(),
    );
    // The name, title and description it has are listed; it has no notes,
    // so there is no Notes row.
    expect(within(popover).getByText("Name")).toBeInTheDocument();
    expect(within(popover).getByText("Title")).toBeInTheDocument();
    expect(within(popover).getByText("Description")).toBeInTheDocument();
    expect(within(popover).queryByText("Notes")).not.toBeInTheDocument();
    expect(sa_getElementDetail.mock.calls[0].arguments).toEqual([-4, 5, -15, 9]);

    // Both statuses are pills to move: the scene element's in the scene
    // card, the element's under the STORY divider.
    const pills = within(popover)
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("data-status"));
    expect(pills.map((pill) => pill.textContent)).toEqual(["Ready", "Pending"]);
    expect(card).toContainElement(pills[0]);
    expect(card).not.toContainElement(pills[1]);
    // The element's tags, with the editor beside them.
    expect(within(popover).getByRole("button", { name: "Tags for Dafydd" })).toBeInTheDocument();

    // The chevron closes it again.
    await u.click(chevron);
    expect(screen.queryByRole("region", { name: "About A hooded figure" })).not.toBeInTheDocument();
  });

  it("shows the storyteller's private notes, the link's in the scene's card and the element's among its rows", async () => {
    const u = userEvent.setup();
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      element: { ...detail.element, privateNotes: "Owes the abbot." },
      link: { ...detail.link!, privateNotes: "Armed tonight." },
    }));
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    const card = await within(popover).findByTestId("scene-card");
    expect(within(card).getByText("Armed tonight.")).toBeInTheDocument();
    expect(within(card).queryByText("Owes the abbot.")).not.toBeInTheDocument();
    expect(within(popover).getByText("Owes the abbot.")).toBeInTheDocument();
  });

  it("closes and opens the description and each private notes from its own line, and draws no line for one left blank", async () => {
    const u = userEvent.setup();
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      element: { ...detail.element, notes: "Limps.", privateNotes: "Owes the abbot." },
      link: { ...detail.link!, privateNotes: "Armed tonight." },
    }));
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    const card = await within(popover).findByTestId("scene-card");

    // The link's notes close on the scene's card, the element's stay.
    await u.click(within(card).getByRole("button", { name: "Private notes" }));
    await waitFor(() => expect(within(card).queryByText("Armed tonight.")).toBeNull());
    expect(within(popover).getByText("Owes the abbot.")).toBeInTheDocument();
    await u.click(within(card).getByRole("button", { name: "Private notes" }));
    expect(await within(card).findByText("Armed tonight.")).toBeInTheDocument();

    await u.click(within(popover).getByRole("button", { name: "Description" }));
    await waitFor(() => expect(within(popover).queryByText(/Sells shells\./)).toBeNull());

    // The notes close alone, the private notes beside them staying.
    await u.click(within(popover).getByRole("button", { name: "Notes" }));
    await waitFor(() => expect(within(popover).queryByText("Limps.")).toBeNull());
    expect(within(popover).getByText("Owes the abbot.")).toBeInTheDocument();
  });

  it("draws no line for a description or private notes with nothing written", async () => {
    const u = userEvent.setup();
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      ...detail,
      element: { ...detail.element, description: null },
    }));
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByTestId("scene-card");
    expect(within(popover).queryByRole("button", { name: "Description" })).toBeNull();
    expect(within(popover).queryByRole("button", { name: "Notes" })).toBeNull();
    expect(within(popover).queryByRole("button", { name: "Private notes" })).toBeNull();
  });

  it("shows the link's own label in the scene's card", async () => {
    const u = userEvent.setup();
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      ...detail,
      link: { ...detail.link!, label: "Gate gargoyle" },
    }));
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    const card = await within(popover).findByTestId("scene-card");
    expect(within(card).getByText("Gate gargoyle")).toBeInTheDocument();
  });

  it("edits one of an element's two copies in the scene, and the other takes the element's name but keeps its own", async () => {
    const u = userEvent.setup();
    const fields = { initial_name: null, name: "Dafydd", title: "Shell seller", label: null };
    // The first link shows the name; its copy, its own numbered label.
    const first: SceneItem = { ...linked("READY"), label: "Dafydd", showing: "name", fields };
    const copy: SceneItem = {
      ...first,
      key: "PERSON:5:12",
      idSceneElement: 12,
      label: "Dafydd 1",
      showing: "label",
      fields: { ...fields, label: "Dafydd 1" },
    };
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      element: { ...detail.element, initialName: null },
      link: { ...detail.link!, idSceneElement: 12, label: "Dafydd 1" },
    }));
    // The server hands back the copy as edited and the first link as the
    // element's new name leaves it.
    sa_updateSceneElement.mock.mockImplementationOnce(async () => ({
      ok: true as const,
      item: {
        ...copy,
        label: "Gate guard",
        fields: { ...copy.fields!, name: "Dai", label: "Gate guard" },
      },
      copies: [{ ...first, label: "Dai", fields: { ...fields, name: "Dai" } }],
    }));
    const { container } = render([first, copy]);

    await u.click(within(container).getByRole("button", { name: "About Dafydd 1" }));
    const popover = await screen.findByRole("region", { name: "About Dafydd 1" });
    await u.click(await within(popover).findByRole("button", { name: "Edit Dafydd" }));
    const name = await within(popover).findByRole("textbox", { name: /^Name/ });
    await u.clear(name);
    await u.type(name, "Dai");
    const label = within(popover).getByRole("textbox", { name: /^Label in this scene/ });
    await u.clear(label);
    await u.type(label, "Gate guard");
    await u.click(within(popover).getByRole("button", { name: "Save element" }));

    await waitFor(() => expect(sa_updateSceneElement.mock.callCount()).toBe(1));
    expect(sa_updateSceneElement.mock.calls[0].arguments[2]).toBe(12);
    expect(
      await within(container).findByRole("button", {
        name: "Gate guard, choose what the pill shows",
      }),
    ).toBeInTheDocument();
    expect(
      within(container).getByRole("button", { name: "Dai, choose what the pill shows" }),
    ).toBeInTheDocument();
  });

  it("opens the stat blocks alone from the die, on an element whose link carries one", async () => {
    const u = userEvent.setup();
    // Without a block there is no die.
    const { unmount } = render(linked("READY"));
    expect(screen.queryByRole("button", { name: /^Stat blocks for/ })).not.toBeInTheDocument();
    unmount();

    render({ ...linked("READY"), idSceneElement: 9, hasStatBlocks: true });
    const die = screen.getByRole("button", { name: "Stat blocks for A hooded figure" });
    const chevron = screen.getByRole("button", { name: "About A hooded figure" });
    expect(die).toHaveAttribute("aria-expanded", "false");
    await u.click(die);
    const region = await screen.findByRole("region", { name: "Stat blocks for A hooded figure" });
    expect(die).toHaveAttribute("aria-expanded", "true");
    // The scene element's own blocks, and none of the rest of the panel.
    await waitFor(() =>
      expect(sa_getStatBlocks.mock.calls.at(-1)?.arguments).toEqual([
        { idStory: -4, idSceneElement: 9 },
      ]),
    );
    expect(within(region).queryByRole("heading", { name: "Dafydd" })).not.toBeInTheDocument();
    expect(sa_getElementDetail.mock.callCount()).toBe(0);

    // One or the other: the chevron takes the panel's place.
    await u.click(chevron);
    expect(
      await screen.findByRole("region", { name: "About A hooded figure" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Stat blocks for A hooded figure" }),
    ).not.toBeInTheDocument();
    expect(die).toHaveAttribute("aria-expanded", "false");
    await u.click(die);
    expect(screen.queryByRole("region", { name: "About A hooded figure" })).not.toBeInTheDocument();
    await u.click(die);
    expect(
      screen.queryByRole("region", { name: "Stat blocks for A hooded figure" }),
    ).not.toBeInTheDocument();
  });

  it("moves the scene element's status from the popover, and the pill follows", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Ready" }));
    await choose(u, await screen.findByRole("menuitem", { name: /Disabled/ }));

    await waitFor(() => expect(sa_setRowStatus.mock.callCount()).toBe(1));
    await waitFor(() =>
      expect(container.querySelector("[data-scene-status]")).toHaveAttribute(
        "data-scene-status",
        "DISABLED",
      ),
    );
    expect(sa_setRowStatus.mock.calls[0].arguments).toEqual(["scene_elements", 9, "DISABLED"]);
  });

  it("moves the element's own status from the popover", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Pending" }));
    await choose(u, await screen.findByRole("menuitem", { name: /Inactive/ }));

    await waitFor(() => expect(sa_setRowStatus.mock.callCount()).toBe(1));
    expect(sa_setRowStatus.mock.calls[0].arguments).toEqual(["elements", 5, "INACTIVE"]);
    // The scene element's pill is left as it was.
    expect(container.querySelector("[data-scene-status]")).toHaveAttribute(
      "data-scene-status",
      "READY",
    );

    // The pencil's form starts from the status just chosen, so saving it
    // does not put the old one back.
    await u.click(within(popover).getByRole("button", { name: "Edit Dafydd" }));
    expect(
      await within(popover).findByRole("button", { name: "Status: Inactive" }),
    ).toBeInTheDocument();
  });

  it("moves the element to another stack from the menu on its panel, rather than filing it under both", async () => {
    const u = userEvent.setup();
    render(linked("READY"), -15, ["assets", "weather"]);

    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByText("Person");
    // One choice, the stack it is in, among the scene's stacks.
    await u.click(within(popover).getByRole("button", { name: "Stack for Dafydd" }));
    const stacks = await screen.findAllByRole("menuitemradio");
    expect(stacks.map((stack) => stack.textContent)).toEqual(["scene", "assets", "weather"]);
    expect(stacks[0]).toHaveAttribute("aria-checked", "true");
    // Nothing at the bottom of the panel moves it any more.
    expect(within(popover).queryByRole("combobox")).toBeNull();

    await choose(u, stacks[2]);

    // Out of the pill's stack and into the one chosen, never added to it.
    await waitFor(() => expect(sa_moveSceneElement.mock.callCount()).toBe(1));
    expect(sa_moveSceneElement.mock.calls[0].arguments).toEqual([-4, -15, 9, "scene", "weather"]);
  });

  it("only names the stack when the scene has no other to move to", async () => {
    const u = userEvent.setup();
    render(linked("READY"), -15, []);

    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByText("Person");
    expect(within(popover).queryByRole("button", { name: "Stack for Dafydd" })).toBeNull();
    expect(within(popover).getAllByText("scene").length).toBeGreaterThan(0);
  });

  it("edits the element from the popover's pencil, and the pill follows", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Edit Dafydd" }));

    // The create form, filled in with the element as it is.
    const name = await within(popover).findByRole("textbox", { name: /^Name/ });
    expect(name).toHaveValue("Dafydd");
    expect(within(popover).getByRole("textbox", { name: /^Initial name/ })).toHaveValue(
      "A hooded figure",
    );
    expect(
      within(popover).getByRole("button", { name: "In this scene: Ready" }),
    ).toBeInTheDocument();
    await u.clear(within(popover).getByRole("textbox", { name: /^Initial name/ }));
    // The storyteller's own notes: the element's, and the link's among the
    // scene's fields.
    await u.type(
      within(popover).getByRole("textbox", { name: /^Private notes \(/ }),
      "Owes the abbot.",
    );
    await u.type(
      within(within(popover).getByTestId("scene-element-fields")).getByRole("textbox", {
        name: /^Private notes in this scene/,
      }),
      "Armed tonight.",
    );
    await u.click(within(popover).getByRole("button", { name: "Save element" }));

    await waitFor(() => expect(sa_updateSceneElement.mock.callCount()).toBe(1));
    expect(sa_updateSceneElement.mock.calls[0].arguments).toEqual([
      -4,
      -15,
      9,
      {
        kind: "PERSON",
        name: "Dafydd",
        initialName: "",
        title: "Shell seller",
        description: "Sells shells.\nKnows the tides.",
        notes: "",
        privateNotes: "Owes the abbot.",
        url: "",
        urlText: "",
        // Only an Audio element plays; any other kind has no mode.
        audioMode: null,
        status: "PENDING",
        sceneStatus: "READY",
        sceneUrl: "",
        sceneUrlText: "",
        sceneLabel: "",
        scenePrivateNotes: "Armed tonight.",
      },
    ]);
    // With no initial name the pill goes by the name.
    expect(
      await within(container).findByRole("button", { name: "Dafydd, choose what the pill shows" }),
    ).toBeInTheDocument();
  });

  it("bolds a field other than the name in the second highlight", async () => {
    const { container } = render(linked("READY"));
    await settle();

    const trigger = within(container).getByRole("button", {
      name: "A hooded figure, choose what the pill shows",
    });
    // jsdom leaves the weight and colour as Chakra's token variables.
    expect(getComputedStyle(trigger).fontWeight).toContain("bold");
    expect(getComputedStyle(trigger).color).toContain("run-initial-name");
  });

  it("shows the name plainly", async () => {
    const { container } = render({ ...linked("READY"), label: "Dafydd", showing: "name" });
    await settle();

    const trigger = within(container).getByRole("button", {
      name: "Dafydd, choose what the pill shows",
    });
    expect(getComputedStyle(trigger).fontWeight).toContain("medium");
    expect(getComputedStyle(trigger).color).not.toContain("run-initial-name");
  });

  it("lists each field as field:value from the name, and shows the one chosen", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(
      within(container).getByRole("button", {
        name: "A hooded figure, choose what the pill shows",
      }),
    );
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "initial_name:A hooded figure",
      "name:Dafydd",
      "title:Shell seller",
      // The link's own label, a fourth field, empty here so not offered.
      "label:—",
    ]);
    expect(items[0]).toHaveAttribute("aria-checked", "true");

    await choose(u, items[1]);
    await waitFor(() =>
      expect(
        within(container).getByRole("button", { name: "Dafydd, choose what the pill shows" }),
      ).toBeInTheDocument(),
    );
    expect(sa_setSceneElementShowing.mock.calls[0].arguments).toEqual([-4, -15, 9, "name"]);
  });

  it("puts the pill back when the action refuses the field", async () => {
    sa_setSceneElementShowing.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not in this scene.",
    }));
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(
      within(container).getByRole("button", {
        name: "A hooded figure, choose what the pill shows",
      }),
    );
    await choose(u, await screen.findByRole("menuitemradio", { name: "title:Shell seller" }));

    expect(await screen.findByText("That element is not in this scene.")).toBeInTheDocument();
    expect(
      within(container).getByRole("button", {
        name: "A hooded figure, choose what the pill shows",
      }),
    ).toBeInTheDocument();
  });

  it("lists a field the element has left empty without offering it", async () => {
    const u = userEvent.setup();
    const { container } = render({
      ...linked("READY"),
      fields: { initial_name: "A hooded figure", name: "Dafydd", title: null, label: null },
    });

    await u.click(
      within(container).getByRole("button", {
        name: "A hooded figure, choose what the pill shows",
      }),
    );
    expect(await screen.findByRole("menuitemradio", { name: "title:—" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("gives an element without a picture a + to pick one from the attachments", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    const plus = within(container).getByRole("button", { name: "Add an image to A hooded figure" });
    await u.hover(plus);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Add image (attachment)");
    await u.click(plus);

    const popover = await screen.findByRole("dialog", { name: "Image for A hooded figure" });
    expect(
      await within(popover).findByRole("button", { name: "Add Hooded figure.png" }),
    ).toBeInTheDocument();
    expect(sa_listAttachments.mock.calls[0].arguments).toEqual(["STORY", -4]);

    // The scene's own, then a search narrowing the story's.
    await u.click(within(popover).getByText("Scene"));
    expect(
      await within(popover).findByRole("button", { name: "Add Stall.png" }),
    ).toBeInTheDocument();
    expect(sa_listAttachments.mock.calls.at(-1)?.arguments).toEqual(["STORY_SCENE", -15]);
    await u.click(within(popover).getByText("Story"));
    await u.type(
      within(popover).getByRole("searchbox", { name: "Search the attachments" }),
      "harb",
    );
    // Only what the search matched, once it has answered.
    const harbour = await within(popover).findByRole("button", { name: "Add Harbour.png" });
    expect(within(popover).queryByRole("button", { name: "Add Hooded figure.png" })).toBeNull();

    await u.click(harbour);
    expect(sa_setElementImage.mock.calls[0].arguments).toEqual([-4, 5, 31]);
    // The picture takes the +'s place.
    await waitFor(() =>
      expect(
        within(container).queryByRole("button", { name: "Add an image to A hooded figure" }),
      ).not.toBeInTheDocument(),
    );
    expect(container.querySelector('img[src="https://x.test/31.png"]')).not.toBeNull();
  });

  it("opens an element's picture full size when it is pressed", async () => {
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    expect(within(preview).getByRole("img", { name: "A hooded figure" })).toHaveAttribute(
      "src",
      "https://x.test/9.png",
    );
    // The attachment's tags are not the element's, so none are shown.
    expect(within(preview).queryByText("No tags")).toBeNull();
  });

  it("opens the pill's picture with the link's pictures and the element's in a strip, each marked with where it is from", async () => {
    const u = userEvent.setup();
    linkRows = [
      picture(43, "Rope.png", "SCENE_ELEMENT"),
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
    ];
    elementRows = [{ ...picture(9, "Portrait.png", "ELEMENT"), isCover: true }];
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/42.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const shown = () => within(preview).getByRole("img", { name: "A hooded figure" });
    const source = () => within(preview).getByTestId("preview-source").textContent;
    const strip = await within(preview).findByRole("group", { name: "Pictures" });
    expect(sa_listAttachments.mock.calls.map((call) => call.arguments)).toEqual([
      ["SCENE_ELEMENT", 9],
      ["ELEMENT", 5],
    ]);
    // The link's first, since its cover is the pill's picture, then the element's.
    const thumbs = within(strip).getAllByRole("button");
    expect(thumbs.map((thumb) => thumb.getAttribute("aria-label"))).toEqual([
      "Show Lantern.png",
      "Show Rope.png",
      "Show Portrait.png",
    ]);
    expect(thumbs[0]).toHaveAttribute("aria-pressed", "true");
    expect(within(thumbs[0]).getByTestId("strip-cover")).toBeInTheDocument();
    expect(within(thumbs[2]).getByTestId("strip-cover")).toBeInTheDocument();
    // Each thumbnail says where it is from, the link's alike, the element's apart.
    const sources = thumbs.map((thumb) => within(thumb).getByTestId("strip-source").textContent);
    expect(sources[1]).toBe(sources[0]);
    expect(sources[2]).not.toBe(sources[0]);
    expect(source()).toBe(sources[0]);

    await u.click(within(preview).getByRole("button", { name: "Next picture" }));
    expect(shown()).toHaveAttribute("src", "https://x.test/43.png");
    expect(thumbs[1]).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(shown(), { key: "ArrowLeft" });
    expect(shown()).toHaveAttribute("src", "https://x.test/42.png");
    await u.click(thumbs[2]);
    expect(shown()).toHaveAttribute("src", "https://x.test/9.png");
    expect(source()).toBe(sources[2]);
  });

  it("leads with the element's pictures while the link has no cover of its own, and marks none when they all come from one place", async () => {
    const u = userEvent.setup();
    linkRows = [];
    elementRows = [
      picture(8, "Sketch.png", "ELEMENT"),
      { ...picture(9, "Portrait.png", "ELEMENT"), isCover: true },
    ];
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const strip = await within(preview).findByRole("group", { name: "Pictures" });
    expect(
      within(strip)
        .getAllByRole("button")
        .map((thumb) => thumb.getAttribute("aria-label")),
    ).toEqual(["Show Portrait.png", "Show Sketch.png"]);
    expect(within(strip).queryByTestId("strip-source")).toBeNull();
    expect(within(preview).queryByTestId("preview-source")).toBeNull();
  });

  it("shows no strip for an element whose only picture is its cover", async () => {
    const u = userEvent.setup();
    linkRows = [{ ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true }];
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/42.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBe(2));
    await settle();
    expect(within(preview).queryByRole("group", { name: "Pictures" })).toBeNull();
    expect(within(preview).queryByRole("button", { name: "Next picture" })).toBeNull();
  });

  it("pins whichever picture the preview shows up for the players, and the pill's tack and glow follow", async () => {
    const u = userEvent.setup();
    linkRows = [
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
      picture(43, "Rope.png", "SCENE_ELEMENT"),
    ];
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/42.png" });
    const frame = within(container)
      .getByRole("button", { name: "Preview A hooded figure" })
      .closest("[data-picture-up]") as HTMLElement;

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await within(preview).findByRole("group", { name: "Pictures" });
    await u.click(within(preview).getByRole("button", { name: "Next picture" }));
    await u.click(
      within(preview).getByRole("button", { name: "Show this picture to the players" }),
    );
    expect(sa_pulseSceneElement.mock.calls[0].arguments).toEqual([
      -4,
      -15,
      9,
      { action: "preview.open", idAttachment: 43 },
    ]);
    expect(
      within(preview).getByRole("button", { name: "Hide this picture from the players" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(frame).toHaveAttribute("data-picture-up", "true");
    // The pill's tack says so too, behind the preview.
    expect(
      within(container).getByRole("button", {
        name: "Hide A hooded figure's picture from the players",
        hidden: true,
      }),
    ).toBeInTheDocument();

    // Back on the pill's own picture, which is not the one up: pinned, it
    // goes up in the other's place, as the tack would put it up.
    await u.click(within(preview).getByRole("button", { name: "Previous picture" }));
    await u.click(
      within(preview).getByRole("button", { name: "Show this picture to the players" }),
    );
    expect(sa_pulseSceneElement.mock.calls[1].arguments).toEqual([
      -4,
      -15,
      9,
      { action: "preview.open" },
    ]);
    // Pressed again, it comes down.
    await u.click(
      within(preview).getByRole("button", { name: "Hide this picture from the players" }),
    );
    expect(sa_pulseSceneElement.mock.calls[2].arguments).toEqual([
      -4,
      -15,
      9,
      { action: "preview.close" },
    ]);
    expect(frame).toHaveAttribute("data-picture-up", "false");
  });

  it("counts the pictures on the thumbnail when there is more than one, and keeps count as the panel reads them", async () => {
    const u = userEvent.setup();
    linkRows = [
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
      picture(43, "Rope.png", "SCENE_ELEMENT"),
    ];
    const { container } = render({
      ...linked("READY"),
      imageUrl: "https://x.test/42.png",
      pictureCounts: { scene: 1, element: 0 },
    });
    // One picture: nothing to count.
    expect(within(container).queryByTestId("pill-picture-count")).toBeNull();

    // The panel reads the link's two, and the pill counts them.
    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    expect(await within(container).findByRole("img", { name: "2 pictures" })).toBeInTheDocument();
  });

  it("has no tack where there is no table to put the picture up on", () => {
    // A scene's edit page hands the pill no tack handler.
    renderWithProviders(
      <SceneItemsProvider value={sceneItemsStub()}>
        <RunPlayPill
          idStory={-4}
          idStoryScene={-15}
          item={{ ...linked("READY"), imageUrl: "https://x.test/9.png" }}
          stackTag="scene"
          sceneStacks={["scene"]}
        />
      </SceneItemsProvider>,
    );
    expect(screen.getByRole("button", { name: "Preview A hooded figure" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /picture to the players/ })).toBeNull();
  });

  it("has no pin in the preview where there is no table to put the picture up on", async () => {
    const u = userEvent.setup();
    renderWithProviders(
      <SceneItemsProvider value={sceneItemsStub()}>
        <RunPlayPill
          idStory={-4}
          idStoryScene={-15}
          item={{ ...linked("READY"), imageUrl: "https://x.test/9.png" }}
          stackTag="scene"
          sceneStacks={["scene"]}
        />
      </SceneItemsProvider>,
    );
    await u.click(screen.getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await settle();
    expect(within(preview).queryByRole("button", { name: /picture to the players/ })).toBeNull();
  });

  it("puts the picture up for the players from the tack over its thumbnail, and takes it down", async () => {
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    const tack = within(container).getByRole("button", {
      name: "Show A hooded figure's picture to the players",
    });
    expect(tack).toHaveAttribute("aria-pressed", "false");
    await u.hover(tack);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Show for players");
    // No glow while it is down.
    const frame = within(container)
      .getByRole("button", { name: "Preview A hooded figure" })
      .closest("[data-picture-up]") as HTMLElement;
    expect(frame).toHaveAttribute("data-picture-up", "false");
    expect(getComputedStyle(frame).boxShadow).not.toContain("run-picture-up");

    await u.click(tack);
    const up = await within(container).findByRole("button", {
      name: "Hide A hooded figure's picture from the players",
    });
    expect(up).toHaveAttribute("aria-pressed", "true");
    expect(sa_pulseSceneElement.mock.calls[0].arguments).toEqual([
      -4,
      -15,
      9,
      { action: "preview.open" },
    ]);
    // The press closed the tooltip; it opens again on a fresh hover. Zag
    // decides whether a move may open it from the value of its last render,
    // and the leave's change has not always rendered by the first move back,
    // which it then ignores (one run in thirty, on a busy machine). So keep
    // moving the pointer over the tack until the tooltip shows.
    await u.unhover(up);
    let step = 0;
    await waitFor(async () => {
      step += 1;
      await u.pointer({ target: up, coords: { clientX: step, clientY: step } });
      expect(screen.getByRole("tooltip")).toHaveTextContent("Hide for players");
    });
    // The thumbnail glows while the picture is up.
    expect(frame).toHaveAttribute("data-picture-up", "true");
    expect(getComputedStyle(frame).boxShadow).toContain("run-picture-up");

    await u.click(up);
    expect(sa_pulseSceneElement.mock.calls[1].arguments).toEqual([
      -4,
      -15,
      9,
      { action: "preview.close" },
    ]);
    expect(
      await within(container).findByRole("button", {
        name: "Show A hooded figure's picture to the players",
      }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(frame).toHaveAttribute("data-picture-up", "false");
  });

  it("takes the picture down again and says so when the tack is refused", async () => {
    const u = userEvent.setup();
    sa_pulseSceneElement.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not in this scene.",
    }));
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(
      within(container).getByRole("button", {
        name: "Show A hooded figure's picture to the players",
      }),
    );
    expect(await screen.findByText("That element is not in this scene.")).toBeInTheDocument();
    expect(
      within(container).getByRole("button", {
        name: "Show A hooded figure's picture to the players",
      }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("gives an element without a picture, or one the page alone holds, no tack", async () => {
    const { container, unmount } = render(linked("READY"));
    await settle();
    expect(within(container).queryByRole("button", { name: /picture to the players$/ })).toBeNull();
    unmount();

    render({
      key: "PERSON:5",
      kind: "PERSON",
      label: "Dafydd",
      detail: null,
      imageUrl: "https://x.test/9.png",
    });
    await settle();
    expect(screen.queryByRole("button", { name: /picture to the players$/ })).toBeNull();
  });

  it("takes the element's cover off with its star in the story part's pictures, and the placeholder and the pill's + come back", async () => {
    elementRows = [{ ...picture(9, "Portrait.png", "ELEMENT"), isCover: true }];
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      ...detail,
      element: { ...detail.element, imageUrl: "https://x.test/9.png" },
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    const thumbnail = await within(popover).findByRole("button", { name: "Pictures of Dafydd" });
    await u.click(thumbnail);
    const pictures = await screen.findByRole("dialog", { name: "Pictures of Dafydd" });
    const tiles = await within(pictures).findByRole("list", { name: "Pictures of Dafydd" });
    await u.click(within(tiles).getByRole("button", { name: "Cover Portrait.png" }));

    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual(["ELEMENT", 5, 9, false]);
    expect(
      await within(container).findByRole("button", { name: "Add an image to A hooded figure" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(within(thumbnail).queryByTestId("story-pictures-cover")).toBeNull());
  });

  it("marks an annotated picture with fog, and its preview opens the annotator", async () => {
    sa_getScenePicture.mock.mockImplementation(async () => ({
      ...scenePicture,
      hasDrawing: true,
      isAnnotated: true,
    }));
    const u = userEvent.setup();
    const { container } = render({
      ...linked("READY"),
      imageUrl: "https://x.test/9.png",
      annotated: true,
    });

    expect(within(container).getByRole("img", { name: "Annotated for players" })).toBeVisible();
    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const toggle = await within(preview).findByRole("button", { name: "FOG OF WAR ACTIVE" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    // The picture is looked up as the preview opens: the link's, else the element's.
    expect(sa_getScenePicture.mock.calls[0].arguments).toEqual([-4, 9]);

    await u.click(within(preview).getByRole("button", { name: "Open annotator" }));
    expect(
      await screen.findByRole("dialog", { name: "Annotate A hooded figure" }),
    ).toBeInTheDocument();
    expect(sa_openAnnotation.mock.calls[0].arguments).toEqual([77]);
  });

  it("annotates the pill's picture from its preview, and marks the pill", async () => {
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });
    expect(within(container).queryByRole("img", { name: "Annotated for players" })).toBeNull();

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const toggle = await within(preview).findByRole("button", { name: "FOG OF WAR OFF" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await u.click(toggle);

    expect(sa_setAnnotated.mock.calls[0].arguments).toEqual([77, true]);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(toggle).toHaveTextContent("FOG OF WAR ACTIVE");
    expect(within(preview).getByRole("button", { name: "Open annotator" })).toBeInTheDocument();

    // Closed again, the pill carries the fog mark.
    await u.click(within(preview).getByRole("button", { name: "Close preview" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "A hooded figure" })).not.toBeInTheDocument(),
    );
    expect(within(container).getByRole("img", { name: "Annotated for players" })).toBeVisible();
  });

  // Once its players' copy is rendered, the pill shows the picture as the
  // players see it.
  it("shows the pill's picture as the players see it once the copy is read back", async () => {
    const copy = "https://abc.public.blob.vercel-storage.com/annotations/77/copy.webp";
    sa_getPictureState.mock.mockImplementation(async () => ({
      ...scenePicture,
      shownUrl: copy,
      hasDrawing: true,
      isAnnotated: true,
      behind: false,
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await u.click(await within(preview).findByRole("button", { name: "FOG OF WAR OFF" }));
    await waitFor(() => expect(sa_getPictureState.mock.callCount()).toBe(1));

    await u.click(within(preview).getByRole("button", { name: "Close preview" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "A hooded figure" })).not.toBeInTheDocument(),
    );
    expect(within(container).getByRole("img", { name: "A hooded figure" })).toHaveAttribute(
      "src",
      copy,
    );
  });

  // A players' copy nothing has been revealed of is a plain block of the
  // fog's color, so the pill and its preview say what it is.
  it("says a picture covered in fog is covered, on the pill and full size", async () => {
    const u = userEvent.setup();
    const covered = render({
      ...linked("READY"),
      imageUrl: "https://x.test/copy.webp",
      annotated: true,
      fogCovered: true,
    });
    expect(within(covered.container).getByText("Image is covered in fog")).toBeInTheDocument();
    // Over the picture, the fog mark and the tack still show.
    expect(
      within(covered.container).getByRole("img", { name: "Annotated for players" }),
    ).toBeVisible();
    expect(
      within(covered.container).getByRole("button", { name: /^Show A hooded figure/ }),
    ).toBeInTheDocument();

    await u.click(
      within(covered.container).getByRole("button", { name: "Preview A hooded figure" }),
    );
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    expect(within(preview).getByText("Image is covered in fog")).toBeInTheDocument();
    covered.unmount();

    const shown = render({ ...linked("READY"), imageUrl: "https://x.test/copy.webp" });
    await settle();
    expect(within(shown.container).queryByText("Image is covered in fog")).toBeNull();
  });

  it("says the pill's picture is covered in fog once it is read back so", async () => {
    const copy = "https://abc.public.blob.vercel-storage.com/annotations/77/copy.webp";
    sa_getPictureState.mock.mockImplementation(async () => ({
      ...scenePicture,
      shownUrl: copy,
      hasDrawing: true,
      isAnnotated: true,
      fogCovered: true,
      behind: false,
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });
    expect(within(container).queryByText("Image is covered in fog")).toBeNull();

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await u.click(await within(preview).findByRole("button", { name: "FOG OF WAR OFF" }));
    await waitFor(() => expect(sa_getPictureState.mock.callCount()).toBe(1));
    await u.click(within(preview).getByRole("button", { name: "Close preview" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "A hooded figure" })).not.toBeInTheDocument(),
    );
    expect(within(container).getByText("Image is covered in fog")).toBeInTheDocument();
  });

  // The pill's preview has the annotation controls, whose fog switch says
  // whether fog is on at the bar's start, so the plain mark is left to it:
  // FOG OF WAR ACTIVE once, on the switch, and never on the pill itself.
  it("says FOG OF WAR ACTIVE once in the preview of a picture with fog on it, on its switch", async () => {
    sa_getScenePicture.mock.mockImplementation(async () => ({
      ...scenePicture,
      hasDrawing: true,
      isAnnotated: true,
      fogActive: true,
    }));
    const u = userEvent.setup();
    const { container } = render({
      ...linked("READY"),
      imageUrl: "https://x.test/copy.webp",
      annotated: true,
      fogActive: true,
    });
    expect(within(container).queryByText("FOG OF WAR ACTIVE")).toBeNull();
    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const pill = await within(preview).findByRole("button", { name: "FOG OF WAR ACTIVE" });
    expect(within(preview).getAllByText("FOG OF WAR ACTIVE")).toEqual([pill]);
  });

  it("still says FOG OF WAR ACTIVE once after the switch turns the fog on and the picture is read back", async () => {
    const copy = "https://abc.public.blob.vercel-storage.com/annotations/77/copy.webp";
    sa_getPictureState.mock.mockImplementation(async () => ({
      ...scenePicture,
      shownUrl: copy,
      hasDrawing: true,
      isAnnotated: true,
      fogActive: true,
      behind: false,
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    const toggle = await within(preview).findByRole("button", { name: "FOG OF WAR OFF" });
    await u.click(toggle);
    await waitFor(() => expect(sa_getPictureState.mock.callCount()).toBe(1));
    await waitFor(() => expect(toggle).toHaveTextContent("FOG OF WAR ACTIVE"));
    expect(within(preview).getAllByText("FOG OF WAR ACTIVE")).toHaveLength(1);
  });

  it("offers nothing to annotate in the preview of a picture that cannot be drawn on", async () => {
    sa_getScenePicture.mock.mockImplementation(async () => ({
      ...scenePicture,
      canAnnotate: false,
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "Preview A hooded figure" }));
    const preview = await screen.findByRole("dialog", { name: "A hooded figure" });
    await waitFor(() => expect(sa_getScenePicture.mock.callCount()).toBe(1));
    expect(within(preview).queryByRole("button", { name: /^FOG OF WAR / })).toBeNull();
  });

  it("annotates the element's cover for the players from the story part's pictures, and the pill follows", async () => {
    elementRows = [
      { ...picture(9, "Portrait.png", "ELEMENT"), isCover: true, drawing: { isActive: false } },
    ];
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      ...detail,
      element: { ...detail.element, imageUrl: "https://x.test/9.png" },
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Pictures of Dafydd" }));
    const pictures = await screen.findByRole("dialog", { name: "Pictures of Dafydd" });
    const tiles = await within(pictures).findByRole("list", { name: "Pictures of Dafydd" });
    const toggle = within(tiles).getByRole("button", { name: "Annotate for players" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await u.click(toggle);
    expect(sa_setAnnotated.mock.calls[0].arguments).toEqual([9, true]);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(
      await within(container).findByRole("img", { name: "Annotated for players" }),
    ).toBeVisible();
  });

  it("previews an attachment from its picture in the picker, without picking it", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));

    await u.click(
      within(container).getByRole("button", { name: "Add an image to A hooded figure" }),
    );
    const popover = await screen.findByRole("dialog", { name: "Image for A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Preview Harbour.png" }));

    const preview = await screen.findByRole("dialog", { name: "Harbour.png" });
    expect(within(preview).getByRole("img", { name: "Harbour.png" })).toHaveAttribute(
      "src",
      "https://x.test/31.png",
    );
    expect(sa_setElementImage.mock.callCount()).toBe(0);

    // Closing the preview leaves the picker open to choose from.
    await u.click(within(preview).getByRole("button", { name: "Close preview" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Harbour.png" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Image for A hooded figure" })).toBeInTheDocument();
    // Closed again, so nothing of its focus trap outlives the test.
    await u.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Image for A hooded figure" })).toBeNull(),
    );
  });

  it("shows the element's cover on the story part's thumbnail, which opens its pictures", async () => {
    elementRows = [
      { ...picture(9, "Portrait.png", "ELEMENT"), isCover: true },
      picture(8, "Sketch.png", "ELEMENT"),
    ];
    sa_getElementDetail.mock.mockImplementationOnce(async () => ({
      ...detail,
      element: { ...detail.element, imageUrl: "https://x.test/9.png" },
    }));
    const u = userEvent.setup();
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    const thumbnail = await within(popover).findByRole("button", { name: "Pictures of Dafydd" });
    expect(within(thumbnail).getByTestId("story-pictures-cover")).toHaveAttribute(
      "src",
      "https://x.test/9.png",
    );

    await u.click(thumbnail);
    const pictures = await screen.findByRole("dialog", { name: "Pictures of Dafydd" });
    const tiles = await within(pictures).findByRole("list", { name: "Pictures of Dafydd" });
    expect(
      within(tiles)
        .getAllByRole("button", { name: /^Cover / })
        .map((star) => star.getAttribute("aria-label")),
    ).toEqual(["Cover Portrait.png", "Cover Sketch.png"]);
    expect(sa_setElementImage.mock.callCount()).toBe(0);
  });

  it("edits the element's tags from the Tags row's editor", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByText("Person");

    await u.click(within(popover).getByRole("button", { name: "Tags for Dafydd" }));
    const editor = await screen.findByRole("dialog", { name: "Tags" });
    expect(
      within(within(editor).getByRole("list", { name: "Tags" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["harbour"]);
    // Focused first, and the focus waited for, then typed: in a long run,
    // type()'s own click has landed before the box was ready to take it, and
    // keys sent as the dialog settles have gone nowhere. The popover moves
    // focus into itself a frame after it opens, so a click before that frame
    // loses the box to the popover's own content: wait for the popover to
    // have taken focus, then click.
    await waitFor(() => expect(editor.contains(document.activeElement)).toBe(true));
    const box = within(editor).getByRole("textbox", { name: "New tag" });
    await u.click(box);
    await waitFor(() => expect(box).toHaveFocus());
    await u.keyboard("Docks{Enter}");

    await waitFor(() => expect(sa_setElementTags.mock.callCount()).toBe(1));
    expect(sa_setElementTags.mock.calls[0].arguments).toEqual([-4, 5, ["harbour", "docks"]]);
    // The row and the editor both say so.
    expect(await within(editor).findByText("docks")).toBeInTheDocument();
    expect(within(popover).getByText("harbour, docks")).toBeInTheDocument();

    await u.click(within(editor).getByRole("button", { name: "Remove tag harbour" }));
    await waitFor(() => expect(sa_setElementTags.mock.callCount()).toBe(2));
    expect(sa_setElementTags.mock.calls[1].arguments).toEqual([-4, 5, ["docks"]]);

    // Refused: the row keeps what it had and the editor says why.
    sa_setElementTags.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not part of this story.",
    }));
    await u.type(within(editor).getByRole("textbox", { name: "New tag" }), "quay{Enter}");
    expect(
      await within(editor).findByText("That tag could not be added. Please try again."),
    ).toBeInTheDocument();
    expect(within(container).queryByText(/quay/)).toBeNull();
  });

  it("in a complete scene, opens its panel to read and offers nothing that changes the link", async () => {
    const u = userEvent.setup();
    const { container } = renderWithProviders(
      <SceneItemsProvider value={sceneItemsStub()}>
        <RunPlayPill
          idStory={-4}
          idStoryScene={-15}
          item={{ ...linked("READY"), imageUrl: "https://x.test/9.png" }}
          stackTag="scene"
          sceneStacks={["scene", "assets"]}
          locked
          pictureUp={null}
          onPictureUpChange={() => {}}
        />
        <Toaster />
      </SceneItemsProvider>,
    );

    // The name is plain, the status is shown but not a menu, the info toggle
    // says which way it is without pressing, and there is no tack.
    expect(
      within(container).queryByRole("button", { name: /choose what the pill shows/ }),
    ).toBeNull();
    expect(within(container).getByText("A hooded figure")).toBeInTheDocument();
    expect(
      within(container).queryByRole("button", { name: /change A hooded figure's status/ }),
    ).toBeNull();
    expect(
      within(container).getByRole("button", { name: "Showing info to users" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(within(container).queryByRole("button", { name: /picture to the players$/ })).toBeNull();
    // The picture still opens full size.
    expect(
      within(container).getByRole("button", { name: "Preview A hooded figure" }),
    ).toBeInTheDocument();

    await u.click(within(container).getByRole("button", { name: "About A hooded figure" }));
    const panel = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(panel).findByText("Person");
    expect(within(panel).queryByRole("button", { name: "Remove from scene" })).toBeNull();
    expect(within(panel).getByRole("button", { name: "Showing info to users" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(panel).queryByRole("button", { name: "Stack for Dafydd" })).toBeNull();
    expect(within(panel).getByText("scene")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Edit Dafydd" })).toBeNull();
  });

  it("gives a title that overflows the pill a tooltip of the whole of it", async () => {
    const long = "Harbourmaster of the whole eastern shore and keeper of the lantern";
    await withOverflowingTitle(async () => {
      const u = userEvent.setup();
      const { container, unmount } = render({ ...linked("READY"), detail: long });
      await u.hover(within(container).getByText(long));
      expect(await screen.findByRole("tooltip")).toHaveTextContent(long);
      unmount();

      // A title that fits has none.
      const short = render(linked("READY"));
      await u.hover(within(short.container).getByText("Shell seller"));
      await pause(300);
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });

  it("shows no pictures for a link with none, only the ways to add them", async () => {
    linkRows = [];
    const u = userEvent.setup();
    render(linked("READY"));

    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    // The pictures sit behind a placeholder, with no cover to show on it.
    const thumb = await within(popover).findByRole("button", { name: "Pictures in this scene" });
    expect(thumb.querySelector("img")).toBeNull();
    await u.click(thumb);
    const pictures = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    expect(
      await within(pictures).findByRole("button", { name: "Add Hooded figure.png" }),
    ).toBeInTheDocument();
    expect(within(pictures).getByRole("button", { name: "Upload pictures" })).toBeInTheDocument();
    expect(within(pictures).queryByRole("list", { name: "Pictures of Dafydd" })).toBeNull();
  });

  it("renames one of the element's pictures from its full-size preview's name", async () => {
    linkRows = [picture(42, "Lantern.png", "SCENE_ELEMENT")];
    const u = userEvent.setup();
    render(linked("READY"));

    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(popover).findByRole("button", { name: "Pictures in this scene" }));
    const pictures = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    await u.click(await within(pictures).findByRole("button", { name: "Preview Lantern.png" }));
    const preview = await screen.findByRole("dialog", { name: "Lantern.png" });
    await u.click(within(preview).getByRole("button", { name: "Rename Lantern.png" }));
    const rename = await screen.findByRole("dialog", { name: "Rename file" });
    const input = within(rename).getByRole("textbox", { name: "File name" });
    await u.clear(input);
    await u.type(input, "Ship lantern.png{Enter}");

    await waitFor(() =>
      expect(sa_setAttachmentFileName.mock.calls[0]?.arguments).toEqual([42, "Ship lantern.png"]),
    );
    expect(await screen.findByRole("dialog", { name: "Ship lantern.png" })).toBeInTheDocument();
  });

  it("gives an element with a picture no +", async () => {
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/9.png" });
    await settle();

    expect(
      within(container).queryByRole("button", { name: /^Add an image to / }),
    ).not.toBeInTheDocument();
  });

  it("gives something the page alone holds no status, no info toggle, no chevron and no ✕", async () => {
    render({ key: "PERSON:5", kind: "PERSON", label: "Dafydd", detail: null, imageUrl: null });
    await settle();

    expect(screen.queryByRole("button", { name: /status$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /info$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^About / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
  });

  it("toggles the info from the panel, and the pill follows", async () => {
    const u = userEvent.setup();
    const { container } = render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByText("Person");

    // The panel's toggle presses the same way as the pill's, which follows:
    // both are the one button, so the pill's is the one outside the panel.
    const info = within(popover).getByRole("button", { name: "Showing info to users" });
    expect(info).toHaveAttribute("aria-pressed", "true");
    await u.click(info);
    expect(sa_setSceneElementShowInfo.mock.calls[0].arguments).toEqual([-4, -15, 9, false]);
    await waitFor(() => expect(info).toHaveAttribute("aria-pressed", "false"));
    expect(info).toHaveAccessibleName("Info not showing – click to show");
    const pillToggles = within(container)
      .getAllByRole("button", { name: "Info not showing – click to show" })
      .filter((button) => !popover.contains(button));
    expect(pillToggles).toHaveLength(1);
  });

  it("gives the element a picture for this scene from the picker, its cover since it has none, which the pill shows, and takes it off with its trashcan", async () => {
    linkRows = [];
    const u = userEvent.setup();
    const { container } = render(linked("READY"));
    // No picture of its own, so the pill offers its + for one.
    expect(
      within(container).getByRole("button", { name: "Add an image to A hooded figure" }),
    ).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });

    // The picker's Add gives the link the picture, which then leaves the
    // picker; the link has no cover, so it becomes the cover, its star
    // filled, and the pill and the panel's thumbnail show it.
    await u.click(await within(popover).findByRole("button", { name: "Add Hooded figure.png" }));
    expect(sa_attachToHolder.mock.calls[0].arguments).toEqual(["SCENE_ELEMENT", 9, [30]]);
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    await waitFor(() =>
      expect(sa_setAttachmentCover.mock.calls[0]?.arguments).toEqual([
        "SCENE_ELEMENT",
        9,
        30,
        true,
      ]),
    );
    expect(
      await within(tiles).findByRole("button", { name: "Cover Added 30.png" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(popover).queryByRole("button", { name: "Add Hooded figure.png" })).toBeNull();
    const thumbnail = await within(container).findByRole("button", {
      name: "Preview A hooded figure",
    });
    expect(thumbnail.querySelector("img")).toHaveAttribute("src", "https://x.test/30.png");
    expect(await within(region).findByTestId("scene-pictures-cover")).toHaveAttribute(
      "src",
      "https://x.test/30.png",
    );

    // The trashcan asks, then takes it off the link: the pill falls back to
    // the element's own picture, none.
    await u.click(within(tiles).getByRole("button", { name: "Remove Added 30.png" }));
    const ask = await screen.findByRole("dialog", {
      name: "Remove this picture from the element?",
    });
    await u.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(sa_detachFromHolder.mock.calls[0]?.arguments).toEqual(["SCENE_ELEMENT", 9, [30]]),
    );
    expect(
      await within(container).findByRole("button", { name: "Add an image to A hooded figure" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(popover).queryByRole("list", { name: "Pictures of Dafydd" })).toBeNull(),
    );
  });

  it("lists the cover first and moves the cover with the stars, and the pill follows", async () => {
    const u = userEvent.setup();
    linkRows = [
      picture(43, "Rope.png", "SCENE_ELEMENT"),
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
    ];
    const { container } = render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });

    // The cover first, its star filled; the other's not.
    const stars = await within(tiles).findAllByRole("button", { name: /^Cover / });
    expect(stars.map((star) => star.getAttribute("aria-label"))).toEqual([
      "Cover Lantern.png",
      "Cover Rope.png",
    ]);
    expect(stars[0]).toHaveAttribute("aria-pressed", "true");
    expect(stars[1]).toHaveAttribute("aria-pressed", "false");

    // Pressed on the other, it takes the cover's place; the pill shows it.
    await u.click(stars[1]);
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual(["SCENE_ELEMENT", 9, 43, true]);
    await waitFor(() =>
      expect(within(tiles).getByRole("button", { name: "Cover Rope.png" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(
      within(tiles)
        .getAllByRole("button", { name: /^Cover / })
        .map((star) => star.getAttribute("aria-label")),
    ).toEqual(["Cover Rope.png", "Cover Lantern.png"]);
    await waitFor(() =>
      expect(
        within(container)
          .getByRole("button", { name: "Preview A hooded figure" })
          .querySelector("img"),
      ).toHaveAttribute("src", "https://x.test/43.png"),
    );

    // Pressed on the cover, it stops being one: the link has none, and the
    // pill falls back to the element's picture, none.
    await u.click(within(tiles).getByRole("button", { name: "Cover Rope.png" }));
    expect(sa_setAttachmentCover.mock.calls[1].arguments).toEqual(["SCENE_ELEMENT", 9, 43, false]);
    expect(
      await within(container).findByRole("button", { name: "Add an image to A hooded figure" }),
    ).toBeInTheDocument();
  });

  it("gives each uploaded picture its tags, brush and trashcan, and its fog switch once it has a drawing", async () => {
    const u = userEvent.setup();
    linkRows = [
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
      { ...picture(43, "Rope.png", "SCENE_ELEMENT"), drawing: { isActive: false } },
      { ...picture(44, "Map link", "SCENE_ELEMENT"), isUploaded: false },
    ];
    render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    const list = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    const tiles = within(list).getAllByRole("listitem");
    const [lantern, rope, link] = tiles;

    for (const tile of tiles) {
      expect(within(tile).getByRole("button", { name: /^Tags for / })).toBeInTheDocument();
      expect(within(tile).getByRole("button", { name: /^Remove / })).toBeInTheDocument();
    }
    // No drawing yet: the brush alone. A drawing, shown or not: its switch too.
    expect(within(lantern).getByRole("button", { name: "Open annotator" })).toBeInTheDocument();
    expect(within(lantern).queryByRole("button", { name: "Annotate for players" })).toBeNull();
    expect(within(rope).getByRole("button", { name: "Annotate for players" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // A typed link is drawn on by no one.
    expect(within(link).queryByRole("button", { name: "Open annotator" })).toBeNull();
  });

  it("opens the link input and dropzone from Upload, which closes them again", async () => {
    const u = userEvent.setup();
    render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });

    expect(within(popover).queryByRole("textbox", { name: "Link" })).toBeNull();
    await u.click(await within(popover).findByRole("button", { name: "Upload pictures" }));
    expect(await within(popover).findByRole("textbox", { name: "Link" })).toBeInTheDocument();
    await u.click(within(popover).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(within(popover).queryByRole("textbox", { name: "Link" })).toBeNull(),
    );
  });

  // The link's own pictures for this scene, as the panel's scene card shows
  // them and hands the pill the one it should show.
  it("says the link's picture for this scene is covered in fog, in its panel and on the pill once it is the cover", async () => {
    const u = userEvent.setup();
    const copy = "https://abc.public.blob.vercel-storage.com/annotations/43/copy.webp";
    // Annotated, with its players' copy rendered and nothing revealed.
    const fogged = { drawing: { isActive: true }, shownUrl: copy, fogCovered: true };
    linkRows = [
      { ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true },
      { ...picture(43, "Rope.png", "SCENE_ELEMENT"), ...fogged },
    ];
    const { container } = render({ ...linked("READY"), imageUrl: "https://x.test/42.png" });
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    const trigger = await within(region).findByRole("button", { name: "Pictures in this scene" });
    expect(within(trigger).queryByText("Image is covered in fog")).toBeNull();
    await u.click(trigger);
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    expect(within(tiles).getByText("Image is covered in fog")).toBeInTheDocument();
    expect(within(container).queryByText("Image is covered in fog")).toBeNull();

    // Made the cover, the pill, the card's thumbnail and its cover row say so.
    await u.click(within(popover).getByRole("button", { name: "Cover Rope.png" }));
    const thumbnail = within(container).getByRole("button", { name: "Preview A hooded figure" });
    await waitFor(() => expect(thumbnail).toHaveTextContent("Image is covered in fog"));
    expect(thumbnail.querySelector("img")).toHaveAttribute("src", copy);
    await waitFor(() => expect(trigger).toHaveTextContent("Image is covered in fog"));
    expect(
      await within(popover).findByRole("button", { name: "Preview Rope.png" }),
    ).toHaveTextContent("Image is covered in fog");
  });

  it("adds a picture of the scene's to the element for this scene from the picker's Scene", async () => {
    const u = userEvent.setup();
    render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });

    await u.click(await within(popover).findByRole("radio", { name: "Scene" }));
    await u.click(await within(popover).findByRole("button", { name: "Add Stall.png" }));

    expect(sa_attachToHolder.mock.calls[0].arguments).toEqual(["SCENE_ELEMENT", 9, [40]]);
    // The link's pictures are read again, and now show it.
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    expect(
      await within(tiles).findByRole("button", { name: "Preview Added 40.png" }),
    ).toBeInTheDocument();
  });

  it("makes a picture added to a link with pictures but no cover its cover, leaving those it had", async () => {
    const u = userEvent.setup();
    render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });
    const before = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });

    // The Lantern was there before, with no cover: it is left so.
    expect(
      await within(before).findByRole("button", { name: "Cover Lantern.png" }),
    ).toHaveAttribute("aria-pressed", "false");
    await u.click(await within(popover).findByRole("button", { name: "Add Harbour.png" }));
    await waitFor(() =>
      expect(sa_setAttachmentCover.mock.calls.map((call) => call.arguments)).toEqual([
        ["SCENE_ELEMENT", 9, 31, true],
      ]),
    );
    // The field is read again once the picture is given, so its list is new.
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    expect(
      await within(tiles).findByRole("button", { name: "Cover Added 31.png" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("leaves the cover where it is when a picture is added to a link that has one", async () => {
    const u = userEvent.setup();
    linkRows = [{ ...picture(42, "Lantern.png", "SCENE_ELEMENT"), isCover: true }];
    render({ ...linked("READY"), imageUrl: "https://x.test/42.png" });
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });

    await u.click(await within(popover).findByRole("button", { name: "Add Harbour.png" }));
    const tiles = await within(popover).findByRole("list", { name: "Pictures of Dafydd" });
    expect(
      await within(tiles).findByRole("button", { name: "Cover Added 31.png" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(within(tiles).getByRole("button", { name: "Cover Lantern.png" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(sa_setAttachmentCover.mock.callCount()).toBe(0);
  });

  it("makes the first picture given to a link by a typed link its cover, as the pill shows", async () => {
    const u = userEvent.setup();
    linkRows = [];
    const { container } = render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const region = await screen.findByRole("region", { name: "About A hooded figure" });
    await u.click(await within(region).findByRole("button", { name: "Pictures in this scene" }));
    const popover = await screen.findByRole("dialog", { name: "Pictures in this scene" });

    await u.click(await within(popover).findByRole("button", { name: "Upload pictures" }));
    await u.type(
      await within(popover).findByRole("textbox", { name: "Link" }),
      "https://x.test/map.png{Enter}",
    );
    await waitFor(() =>
      expect(sa_setAttachmentCover.mock.calls[0]?.arguments).toEqual([
        "SCENE_ELEMENT",
        9,
        50,
        true,
      ]),
    );
    await waitFor(() =>
      expect(
        within(container)
          .getByRole("button", { name: "Preview A hooded figure" })
          .querySelector("img"),
      ).toHaveAttribute("src", "https://x.test/map.png"),
    );
  });

  it("folds the link's stat blocks and the element's own under one counted line, and copies the element's to the link", async () => {
    const u = userEvent.setup();
    elementBlocks = [blockOf({ combat: { hp: { value: 7, min: 0, max: 9 } } })];
    linkBlocks = [blockOf({ combat: { hp: { value: 5, min: 0, max: 9 } } })];
    try {
      renderWithProviders(
        <SceneItemsProvider value={sceneItemsStub()}>
          <RunPlayPill
            idStory={-4}
            idStoryScene={-15}
            item={linked("READY")}
            stackTag="scene"
            sceneStacks={["scene"]}
            pictureUp={null}
            onPictureUpChange={() => {}}
          />
          <Toaster />
        </SceneItemsProvider>,
      );
      await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
      const popover = await screen.findByRole("region", { name: "About A hooded figure" });

      // One line counting the link's copy and the element's own, closed to
      // start and opened from it.
      const fold = await within(popover).findByRole("button", {
        name: "Stat blocks Scene: 1 Story: 1",
      });
      expect(fold).toHaveAttribute("aria-expanded", "false");
      const folded = within(popover).getByTestId("element-stat-blocks-fold");
      expect(within(folded).queryByTestId("stat-hp")).toBeNull();
      await u.click(fold);
      // In this scene, the link's copy, to change in place.
      const sceneBlocks = await within(folded).findByTestId("element-stat-blocks");
      expect(within(sceneBlocks).getByTestId("stat-hp")).toHaveValue("5");
      // Under Story, the element's own block, to read and not to change.
      const own = within(folded)
        .getAllByTestId("stat-hp")
        .filter((stat) => !sceneBlocks.contains(stat));
      expect(own.map((stat) => stat.textContent)).toEqual(["7"]);
      expect(within(folded).getAllByRole("button", { name: "HP up" })).toHaveLength(1);

      // The paste beside the block's pencil writes the element's blocks over
      // the link's, which show as they come back. The link carries stats of
      // its own, so it asks first.
      await u.click(
        within(sceneBlocks).getByRole("button", { name: "Copy stats from the element" }),
      );
      await screen.findByRole("dialog", { name: "Overwrite the stats in this scene?" });
      expect(sa_copyStatBlocksFromElement.mock.callCount()).toBe(0);
      await u.click(screen.getByRole("button", { name: "Overwrite" }));
      await waitFor(() => expect(sa_copyStatBlocksFromElement.mock.callCount()).toBe(1));
      expect(sa_copyStatBlocksFromElement.mock.calls[0].arguments).toEqual([
        { idStory: -4, idSceneElement: 9 },
      ]);
      expect(await screen.findByText("Stats copied from the element")).toBeInTheDocument();
      await waitFor(() => expect(within(sceneBlocks).getByTestId("stat-hp")).toHaveValue("7"));
    } finally {
      elementBlocks = [];
      linkBlocks = [];
    }
  });

  it("offers no copy from an element with no stat block", async () => {
    const u = userEvent.setup();
    render(linked("READY"));
    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByText("Person");
    expect(
      within(popover).queryByRole("button", { name: "Copy stats from the element" }),
    ).toBeNull();
    expect(
      within(popover).queryByRole("button", { name: /stat blocks? on the element/ }),
    ).toBeNull();
  });

  it("removes an element from the scene with the trashcan beside the pencil, asking first", async () => {
    const sceneItems = sceneItemsStub();
    const u = userEvent.setup();
    renderWithProviders(
      <SceneItemsProvider value={sceneItems}>
        <RunPlayPill
          idStory={-4}
          idStoryScene={-15}
          item={linked("READY")}
          stackTag="scene"
          sceneStacks={["scene"]}
          pictureUp={null}
          onPictureUpChange={() => {}}
        />
        <Toaster />
      </SceneItemsProvider>,
    );

    await u.click(screen.getByRole("button", { name: "About A hooded figure" }));
    const popover = await screen.findByRole("region", { name: "About A hooded figure" });
    await within(popover).findByTestId("scene-card");
    const trash = within(popover).getByRole("button", { name: "Remove from scene" });
    await u.hover(trash);
    expect(await screen.findByRole("tooltip", { name: "Remove from scene" })).toBeInTheDocument();
    await u.click(trash);
    // Nothing goes until the question is answered.
    expect(sa_unlinkSceneElement.mock.callCount()).toBe(0);
    // Removing asks first, as every delete does.
    await u.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() => expect(sa_unlinkSceneElement.mock.callCount()).toBe(1));
    expect(sa_unlinkSceneElement.mock.calls[0].arguments).toEqual([-4, -15, 9]);
    // The link leaves the play space by its id, so the pill goes.
    await waitFor(() => expect(sceneItems.removeLink.mock.calls[0]?.arguments).toEqual([9]));
    expect(await screen.findByText("Removed from the scene")).toBeInTheDocument();
  });
});
