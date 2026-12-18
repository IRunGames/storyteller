import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { createRequire } from "node:module";
import { useState, type ComponentProps } from "react";
import { expect } from "expect";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, settle } from "@/test/act";
import { resetSceneItemsStub, sceneItemsStub } from "@/test/scene-items";
import { SceneItemsProvider } from "@/components/table-shell/scene-items-context";
import { AudioPlayerProvider } from "@/components/audio/audio-player";
import { installFakeAudio } from "@/test/fake-audio";
import { RunAudioProvider } from "./run-audio-context";
import type { Attachment } from "@/lib/attachments";
import type { ElementKind, ElementSort, StoryElement } from "@/lib/elements";
import type { AttachmentSort, ElementDetail } from "@/lib/run";
import type { LibraryItem, RunLibrarySource, SceneItem } from "@/lib/scene-elements";
import type {
  SceneAudioChange,
  SetSceneElementAudioResult,
} from "@/components/scene-elements/actions";
import type { StatusOption } from "@/lib/status";
import { UserProvider } from "@/components/auth/user-provider";
import { Toaster } from "@/components/ui/toaster";
import { currentUser, mockNavigation } from "@/test/mocks";

const user = currentUser();

const attachment = (
  idAttachment: number,
  fileName: string,
  url: string | null = `https://x.test/${idAttachment}.png`,
): Attachment => ({
  idAttachment,
  idStory: -4,
  kind: "STORY",
  idExternal: -4,
  idAttachmentUse: null,
  status: url ? "READY" : "UPLOADING",
  url,
  isUploaded: true,
  fileName,
  // The fifth is the story's cover, which the library leaves out.
  isCover: idAttachment === 5,
  // One tag on the second, for the preview's tag list.
  tags: idAttachment === 2 ? ["map"] : [],
  // Added a day apart in id order, the half-uploaded one last, for the
  // Created sort; no updated stamp, so the Updated sort keeps the order the
  // server listed them in.
  createdAt: `2026-09-${String(Math.min(idAttachment, 30)).padStart(2, "0")}T00:00:00.000Z`,
  updatedAt: null,
});

// Twelve ready attachments and one still uploading, so the list has more
// than it shows and something it must leave out.
const attachments: Attachment[] = [
  ...Array.from({ length: 12 }, (_, i) => attachment(i + 1, `Handout ${i + 1}`)),
  attachment(99, "Half uploaded", null),
];

const people: StoryElement[] = [
  { idElement: 5, status: "ACTIVE", name: "Dafydd", title: "Shell seller", description: null },
  { idElement: 6, status: "ACTIVE", name: "Aldric", title: null, description: null },
];

// The scene's own attachments, apart from the story's.
const sceneAttachments: Attachment[] = [
  { ...attachment(70, "Docks map"), kind: "STORY_SCENE", idExternal: 15, createdAt: null },
  {
    ...attachment(71, "Tide chart"),
    kind: "STORY_SCENE",
    idExternal: 15,
    isCover: true,
    createdAt: null,
  },
];

// A file attached to the scene stays in the story's list: it is the story's.
// An element's link has no pictures of its own here.
const sa_listAttachments = mock.fn(async (kind: string, _id: number) =>
  kind === "STORY_SCENE" ? sceneAttachments : kind === "STORY" ? attachments : [],
);
const sa_attachAsCover = mock.fn(async (_kind: string, _holder: number, id: number) => ({
  ok: true as const,
  url: `https://x.test/${id}.png`,
}));
const onSceneCoverChange = mock.fn((_url: string | null) => {});
const sa_attachToHolder = mock.fn(async (_kind: string, _holder: number, ids: number[]) => ({
  ok: true as const,
  attached: ids,
}));
const sa_detachFromHolder = mock.fn(async (_kind: string, _holder: number, ids: number[]) => ({
  ok: true as const,
  detached: ids,
}));
const sa_searchAttachments = mock.fn(async (_kind: string, _id: number, _q: string) => [3, 7]);
const sa_deleteAttachment = mock.fn(async (_id: number) => {});
const sa_createAttachment = mock.fn(async (_input: unknown) => ({
  idAttachment: 50,
  status: "READY",
}));
const sa_setAttachmentCover = mock.fn(
  async (_kind: string, _idExternal: number, _id: number, _isCover: boolean) => {},
);
const sa_setAttachmentTags = mock.fn(async (_id: number, _tags: string[]) => {});
const sa_setAttachmentFileName = mock.fn(async (_id: number, _fileName: string) => {});
const sa_listStoryElements = mock.fn(
  async (_id: number, kind: ElementKind, _offset: number, _q?: string) =>
    kind === "PERSON" ? people : kind === "AUDIO" ? sounds : [],
);
// An Audio element of the story's, and the file it plays.
const sounds: StoryElement[] = [
  {
    idElement: 8,
    status: "ACTIVE",
    name: "Thunder",
    title: null,
    description: null,
    audioMode: "EFFECT",
    audioUrl: "https://x.test/Thunder.mp3",
  },
];
const thunder: ElementDetail = {
  idElement: 8,
  kind: "AUDIO",
  name: "Thunder",
  initialName: null,
  title: null,
  description: null,
  notes: null,
  privateNotes: null,
  imageUrl: null,
  status: "ACTIVE",
  tags: [],
  url: null,
  urlText: null,
  audioMode: "BACKGROUND",
};
const sa_getElementAudio = mock.fn(async (idElement: number) =>
  idElement === 8
    ? { idAttachment: 41, fileName: "Thunder.mp3", url: "https://x.test/Thunder.mp3" }
    : null,
);

const dafydd: ElementDetail = {
  idElement: 5,
  kind: "PERSON",
  name: "Dafydd",
  initialName: "A hooded figure",
  title: "Shell seller",
  description: "Sells shells.\nKnows the tides.",
  notes: null,
  privateNotes: null,
  imageUrl: null,
  status: "ACTIVE",
  tags: ["harbour"],
  url: null,
  urlText: null,
};
// Dafydd is in scene 15, the one the table is on by default.
const sa_getElementDetail = mock.fn(
  async (_story: number, idElement: number, idStoryScene: number | null) =>
    idElement === 8
      ? { element: thunder, link: null }
      : idElement === 5
        ? {
            element: dafydd,
            link:
              idStoryScene === 15
                ? {
                    idSceneElement: 9,
                    status: "READY",
                    tags: ["scene"],
                    showInfo: true,
                    label: null,
                    createdAt: null,
                  }
                : null,
          }
        : null,
);
const sa_unlinkSceneElement = mock.fn(async (_story: number, _scene: number, _link: number) => ({
  ok: true as const,
}));
// The table's play space, which the info popover's changes go to.
const sceneItems = sceneItemsStub();
const sa_updateStoryElement = mock.fn(
  async (_story: number, _element: number, values: Record<string, string>) => ({
    ok: true as const,
    element: { ...dafydd, name: values.name, title: values.title || null },
  }),
);
const sa_setElementImage = mock.fn(
  async (_story: number, _element: number, idAttachment: number | null) => ({
    ok: true as const,
    imageUrl: idAttachment === null ? null : `https://x.test/${idAttachment}.png`,
  }),
);
// Scene only: of the people, only Dafydd is in the scene.
const sa_listSceneLibraryElements = mock.fn(
  async (_story: number, _scene: number, kind: ElementKind, _q?: string) =>
    kind === "PERSON" ? people.slice(0, 1) : [],
);
const sa_listStatusOptions = mock.fn(async (_table: string): Promise<StatusOption[]> =>
  ["ACTIVE", "INACTIVE"].map((key) => ({ key, label: key, description: null, from: null })),
);

let RunLibrary: typeof import("./run-library").RunLibrary;
let useRunAudio: typeof import("./use-run-audio").useRunAudio;
// What an Audio element's row sends for the link it stands for, when its
// element is in the scene: the link's sound as the server settles it.
const sa_setSceneElementAudio = mock.fn(
  async (
    _story: number,
    _scene: number,
    _link: number,
    change: SceneAudioChange,
  ): Promise<SetSceneElementAudioResult> => ({
    ok: true,
    audio: {
      url: "https://x.test/Thunder.mp3",
      mode: "EFFECT",
      startedAt: change.playing ? new Date().toISOString() : null,
      position: change.position ?? 0,
      loop: false,
      volume: 100,
      forPlayers: true,
    },
  }),
);
let UserPreferencesProvider: typeof import("@/components/preferences/user-preferences-provider").UserPreferencesProvider;

const sa_getStatBlocks = mock.fn(async (_holder: unknown) => []);

// The + on an element tab makes its element through this.
const sa_createSceneElement = mock.fn(async (..._args: unknown[]) => ({
  ok: false as const,
  errors: { root: "Not in this test." },
}));
// The audio field's upload sends its bytes through upload(), patched on the
// require-cached module for the reason attachment-list-field.test.tsx gives.
const requireHere = createRequire(__filename);

// The attachments' annotation controls; the annotator's own suite draws in it.
const sa_setAnnotated = mock.fn(async (_picture: number, _on: boolean) => ({
  ok: true as const,
  annotation: null,
}));

describe("RunLibrary", () => {
  before(async () => {
    // The + draws the attachments field's own link input and dropzone, which
    // brings the rest of the attachment actions and the router with it.
    mock.module("@/components/uploads/actions", {
      namedExports: {
        sa_listAttachments,
        sa_searchAttachments,
        sa_createAttachment,
        sa_deleteAttachment,
        sa_markAttachmentError: mock.fn(),
        sa_markAttachmentReady: mock.fn(),
        sa_retryAttachment: mock.fn(),
        sa_setAttachmentCover,
        sa_setAttachmentTags,
        sa_setAttachmentFileName,
        sa_attachAsCover,
        sa_attachToHolder,
        sa_detachFromHolder,
        sa_getElementAudio,
        sa_setElementAudio: mock.fn(async () => ({ ok: true as const })),
      },
    });
    mockNavigation();
    mock.module("@/components/prep/actions", {
      namedExports: { sa_listStoryElements, sa_createAudioElementFromFile: mock.fn() },
    });
    // An element's info button asks for the element and its workflow.
    mock.module("@/components/elements/actions", {
      namedExports: {
        sa_listElementHistory: mock.fn(async () => ({ rows: [], hasMore: false })),
        sa_setElementTags: mock.fn(),
        sa_getElementDetail,
        sa_setElementImage,
        sa_updateStoryElement,
        sa_listSceneLibraryElements,
      },
    });
    mock.module("@/components/scene-elements/actions", {
      namedExports: {
        sa_setSceneElementAudio,
        sa_updateSceneElement: mock.fn(),
        sa_moveSceneElement: mock.fn(),
        sa_unlinkSceneElement,
        sa_createSceneElement,
      },
    });
    // The element panel's rows load the element's stat blocks as they mount.
    mock.module("@/components/stat-blocks/actions", {
      namedExports: { sa_getStatBlocks, sa_setStat: mock.fn() },
    });
    // An element tab's + reads the Add as invisible preference.
    mock.module("@/components/preferences/actions", {
      namedExports: { sa_setUserPreference: mock.fn() },
    });
    mock.module("@/components/status/actions", {
      namedExports: { sa_listStatusOptions, sa_setRowStatus: mock.fn() },
    });
    mock.module("@/components/annotations/actions", {
      namedExports: {
        sa_openAnnotation: mock.fn(async () => ({ ok: false as const, error: "Not here." })),
        sa_getPictureState: mock.fn(async () => null),
        sa_setAnnotated,
        sa_getAnnotation: mock.fn(async () => null),
        sa_saveAnnotation: mock.fn(),
        sa_refreshPlayersCopy: mock.fn(async () => ({ ok: true, behind: false })),
        sa_getScenePicture: mock.fn(async () => null),
      },
    });
    ({ RunLibrary } = await import("./run-library"));
    ({ useRunAudio } = await import("./use-run-audio"));
    ({ UserPreferencesProvider } =
      await import("@/components/preferences/user-preferences-provider"));
  });

  beforeEach(() => {
    sa_listAttachments.mock.resetCalls();
    sa_deleteAttachment.mock.resetCalls();
    sa_searchAttachments.mock.resetCalls();
    sa_listStoryElements.mock.resetCalls();
    sa_getElementDetail.mock.resetCalls();
    sa_unlinkSceneElement.mock.resetCalls();
    sa_setElementImage.mock.resetCalls();
    sa_updateStoryElement.mock.resetCalls();
    resetSceneItemsStub(sceneItems);
    sa_listSceneLibraryElements.mock.resetCalls();
    sa_createAttachment.mock.resetCalls();
    sa_setAttachmentCover.mock.resetCalls();
    sa_setAttachmentTags.mock.resetCalls();
    sa_setAttachmentFileName.mock.resetCalls();
    sa_attachAsCover.mock.resetCalls();
    sa_attachToHolder.mock.resetCalls();
    sa_detachFromHolder.mock.resetCalls();
    onSceneCoverChange.mock.resetCalls();
  });

  afterEach(clearToasts);

  // The table holds the tab, for the sort menu beside its heading, and the
  // table's audio, which an Audio element's row plays through; this stands
  // in for both.
  function Harness(props: Omit<ComponentProps<typeof RunLibrary>, "tab" | "onTabChange">) {
    const [tab, setTab] = useState<RunLibrarySource>("ATTACHMENT");
    const audio = useRunAudio({
      idStory: props.idStory,
      idStoryScene: props.idStoryScene,
      local: false,
      items: sceneItems.items,
    });
    return (
      <AudioPlayerProvider tracks={audio.tracks}>
        <RunAudioProvider value={audio}>
          <RunLibrary {...props} tab={tab} onTabChange={setTab} />
        </RunAudioProvider>
      </AudioPlayerProvider>
    );
  }

  const library = (
    onAdd: (item: LibraryItem) => void = () => {},
    idStoryScene: number | null = 15,
    sceneOnly = false,
    locked = false,
    attachmentSort: AttachmentSort = "updated",
    elementSort: ElementSort = "name",
    uploadsAudio = false,
  ) => (
    <UserProvider user={user}>
      <UserPreferencesProvider preferences={{}}>
        <SceneItemsProvider value={sceneItems}>
          <Harness
            idStory={-4}
            idStoryScene={idStoryScene}
            attachmentSort={attachmentSort}
            elementSort={elementSort}
            sceneOnly={sceneOnly}
            onAdd={onAdd}
            onSceneCoverChange={onSceneCoverChange}
            stackTag={null}
            sceneStacks={["elements", "scene"]}
            locked={locked}
            uploadsAudio={uploadsAudio}
          />
        </SceneItemsProvider>
      </UserPreferencesProvider>
      <Toaster />
    </UserProvider>
  );
  const render = (...args: Parameters<typeof library>) => renderWithProviders(library(...args));

  it("offers a search and a tab for attachments and each kind of element", async () => {
    render();
    await settle();

    expect(screen.getByRole("searchbox", { name: "Search the library" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Pix",
      "People",
      "Places",
      "Things",
      "Other",
      "Ephemera",
      "Audio",
    ]);
    expect(screen.getByRole("tab", { name: "Pix" })).toHaveAttribute("aria-selected", "true");
  });

  it("lists the story's first ten ready attachments but its cover, each with an arrow to the scene", async () => {
    render();

    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");
    expect(within(panel).getAllByRole("button", { name: /^Attach .* to the scene$/ })).toHaveLength(
      10,
    );
    expect(within(panel).queryByText("Handout 5")).not.toBeInTheDocument();
    expect(within(panel).getByText("Handout 11")).toBeInTheDocument();
    expect(within(panel).queryByText("Handout 12")).not.toBeInTheDocument();
    expect(within(panel).queryByText("Half uploaded")).not.toBeInTheDocument();
    expect(sa_listAttachments.mock.calls[0].arguments).toEqual(["STORY", -4]);
  });

  it("offers a failed upload a delete button, and nothing else that would act on it", async () => {
    const user = userEvent.setup();
    const failed: Attachment = { ...attachment(98, "Broken upload", null), status: "ERROR" };
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "STORY" ? [failed, ...attachments] : kind === "STORY_SCENE" ? sceneAttachments : [],
    );
    try {
      render();

      const panel = await screen.findByRole("tabpanel", { name: "Pix" });
      const row = (await within(panel).findByText("Broken upload")).closest("li")!;
      expect(within(row).queryByRole("button", { name: /to the scene$/ })).not.toBeInTheDocument();
      // A ready attachment has no delete button here.
      const ready = within(panel).getByText("Handout 1").closest("li")!;
      expect(within(ready).queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();

      await user.click(within(row).getByRole("button", { name: "Delete Broken upload" }));
      await waitFor(() => expect(sa_deleteAttachment.mock.calls[0]?.arguments).toEqual([98]));
      expect(within(panel).queryByText("Broken upload")).not.toBeInTheDocument();
    } finally {
      sa_listAttachments.mock.mockImplementation(async (kind: string) =>
        kind === "STORY_SCENE" ? sceneAttachments : kind === "STORY" ? attachments : [],
      );
    }
  });

  it("leaves a story's audio file out of the pictures: the Audio tab lists it with its element", async () => {
    const sound: Attachment = {
      ...attachment(97, "Rain", "https://x.test/rain.mp3"),
      contentType: "audio/mpeg",
    };
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "STORY" ? [sound, ...attachments] : kind === "STORY_SCENE" ? sceneAttachments : [],
    );
    try {
      render();

      const panel = await screen.findByRole("tabpanel", { name: "Pix" });
      // A picture beside it is listed as ever.
      await within(panel).findByText("Handout 1");
      expect(within(panel).queryByText("Rain")).toBeNull();
    } finally {
      sa_listAttachments.mock.mockImplementation(async (kind: string) =>
        kind === "STORY_SCENE" ? sceneAttachments : kind === "STORY" ? attachments : [],
      );
    }
  });

  it("lists a story's PDF as a link that opens it, with its tags and nothing that would make it a picture", async () => {
    const rules: Attachment = {
      ...attachment(98, "Rules", "https://x.test/rules.pdf"),
      contentType: "application/pdf",
      previewUrl: "https://x.test/rules-page-1.png",
    };
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "STORY" ? [rules, ...attachments] : kind === "STORY_SCENE" ? sceneAttachments : [],
    );
    try {
      render();

      const panel = await screen.findByRole("tabpanel", { name: "Pix" });
      const row = (await within(panel).findByText("Rules")).closest("li")!;
      const link = within(row).getByRole("link", { name: "Open Rules" });
      expect(link).toHaveAttribute("href", "https://x.test/rules.pdf");
      expect(link).toHaveAttribute("target", "_blank");
      expect(within(row).getByRole("button", { name: "Tags for Rules" })).toBeInTheDocument();
      // No preview, no arrow into the scene and no Cover.
      expect(within(row).queryByRole("button", { name: "Preview Rules" })).toBeNull();
      expect(within(row).queryByRole("button", { name: "Attach Rules to the scene" })).toBeNull();
      expect(within(row).queryByRole("button", { name: "Cover Rules" })).toBeNull();
    } finally {
      sa_listAttachments.mock.mockImplementation(async (kind: string) =>
        kind === "STORY_SCENE" ? sceneAttachments : kind === "STORY" ? attachments : [],
      );
    }
  });

  it("sorts the attachments as the table asks before taking the first ten", async () => {
    render(() => {}, 15, false, false, "created");

    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 12");
    const labels = within(panel)
      .getAllByRole("listitem")
      .map((item) => within(item).getByText(/^(Handout|Half)/).textContent);
    // Newest first: the one still uploading, then twelve down to three, the
    // cover (five) left out as ever.
    expect(labels).toEqual([
      "Half uploaded",
      "Handout 12",
      "Handout 11",
      "Handout 10",
      "Handout 9",
      "Handout 8",
      "Handout 7",
      "Handout 6",
      "Handout 4",
      "Handout 3",
    ]);
  });

  it("asks for an element tab in the sort the table holds, for the story's and the scene's", async () => {
    const user = userEvent.setup();
    const { unmount } = render(() => {}, 15, false, false, "updated", "title");

    await user.click(screen.getByRole("tab", { name: "People" }));
    await waitFor(() =>
      expect(sa_listStoryElements.mock.calls.at(-1)?.arguments).toEqual([
        -4,
        "PERSON",
        0,
        "",
        undefined,
        "title",
      ]),
    );
    unmount();

    render(() => {}, 15, true, false, "updated", "title");
    await user.click(screen.getByRole("tab", { name: "People" }));
    await waitFor(() =>
      expect(sa_listSceneLibraryElements.mock.calls.at(-1)?.arguments).toEqual([
        -4,
        15,
        "PERSON",
        "",
        "title",
      ]),
    );
  });

  it("names the previewed file at the top, and moves through the pictures with the arrow keys", async () => {
    const user = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await user.click(await within(panel).findByRole("button", { name: "Preview Handout 2" }));
    let preview = await screen.findByRole("dialog", { name: "Handout 2" });
    expect(within(preview).getByRole("heading")).toHaveTextContent("Handout 2");
    // The dialog reads the arrow keys on its content, and moves focus into
    // itself a beat after it appears. A key pressed before then goes to the
    // Preview button still focused behind it and does nothing, so wait.
    await waitFor(() => expect(preview).toContainElement(document.activeElement as HTMLElement));

    // Down to the next picture, and on; the cover (five) is not in the
    // list, so four is followed by six.
    await user.keyboard("{ArrowDown}");
    preview = await screen.findByRole("dialog", { name: "Handout 3" });
    expect(within(preview).getByRole("img", { name: "Handout 3" })).toHaveAttribute(
      "src",
      "https://x.test/3.png",
    );
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await screen.findByRole("dialog", { name: "Handout 6" });

    // Back up, and no further than the first.
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}");
    preview = await screen.findByRole("dialog", { name: "Handout 1" });
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("dialog", { name: "Handout 1" })).toBe(preview);

    await user.click(within(preview).getByRole("button", { name: "Close preview" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens an attachment's picture full size, with its tags, as the library page does", async () => {
    const user = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await user.click(await within(panel).findByRole("button", { name: "Preview Handout 2" }));

    const preview = await screen.findByRole("dialog", { name: "Handout 2" });
    expect(within(preview).getByRole("img", { name: "Handout 2" })).toHaveAttribute(
      "src",
      "https://x.test/2.png",
    );
    expect(within(preview).getByRole("list", { name: "Tags" })).toHaveTextContent("map");
  });

  it("annotates an uploaded attachment from its full-size preview", async () => {
    const user = userEvent.setup();
    sa_setAnnotated.mock.resetCalls();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await user.click(await within(panel).findByRole("button", { name: "Preview Handout 2" }));
    const preview = await screen.findByRole("dialog", { name: "Handout 2" });
    const toggle = within(preview).getByRole("button", { name: "FOG OF WAR OFF" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);

    expect(sa_setAnnotated.mock.calls[0].arguments).toEqual([2, true]);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(toggle).toHaveTextContent("FOG OF WAR ACTIVE");
    expect(within(preview).getByRole("button", { name: "Open annotator" })).toBeInTheDocument();
  });

  it("adds an attachment from its +, as the library page does, and lists it at once", async () => {
    const u = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");
    // The + floats at the foot of the tab, outside the list that scrolls.
    const plus = screen.getByRole("button", { name: "New attachment" });
    expect(plus).toHaveAttribute("aria-expanded", "false");
    expect(within(panel).queryByRole("textbox", { name: "Link" })).not.toBeInTheDocument();

    await u.click(plus);
    expect(plus).toHaveAttribute("aria-expanded", "true");
    // Open, the + is a close button, and closes what it opened.
    expect(plus).toHaveAccessibleName("Close");
    expect(screen.queryByRole("button", { name: "New attachment" })).not.toBeInTheDocument();
    await u.click(plus);
    expect(within(panel).queryByRole("textbox", { name: "Link" })).not.toBeInTheDocument();
    expect(plus).toHaveAccessibleName("New attachment");
    await u.click(plus);
    await u.type(
      within(panel).getByRole("textbox", { name: "Link" }),
      "https://x.test/maps/harbour.png",
    );
    await u.click(within(panel).getByRole("button", { name: "Add link" }));

    expect(sa_createAttachment.mock.calls[0].arguments[0]).toEqual({
      kind: "STORY",
      idExternal: -4,
      url: "https://x.test/maps/harbour.png",
    });
    const added = await within(panel).findByRole("button", {
      name: "Attach harbour.png to the scene",
    });
    // Newest first, as the library page lists them.
    expect(within(panel).getAllByRole("listitem")[0]).toContainElement(added);
  });

  it("lists the story's attachments with All, and the scene's with Scene only", async () => {
    const u = userEvent.setup();
    const { rerender } = render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");
    // The library's own switch decides; the tab has none of its own.
    expect(within(panel).queryByRole("radio")).not.toBeInTheDocument();

    rerender(library(() => {}, 15, true));

    expect(await within(panel).findByText("Docks map")).toBeInTheDocument();
    expect(within(panel).queryByText("Handout 1")).not.toBeInTheDocument();
    expect(sa_listAttachments.mock.calls.at(-1)?.arguments).toEqual(["STORY_SCENE", 15]);

    // The search and the + follow the switch.
    await u.type(screen.getByRole("searchbox", { name: "Search the library" }), "map");
    await waitFor(() =>
      expect(sa_searchAttachments.mock.calls.at(-1)?.arguments).toEqual(["STORY_SCENE", 15, "map"]),
    );
    await u.click(screen.getByRole("button", { name: "New attachment" }));
    await u.type(within(panel).getByRole("textbox", { name: "Link" }), "https://x.test/tide.png");
    await u.click(within(panel).getByRole("button", { name: "Add link" }));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toEqual({
      kind: "STORY_SCENE",
      idExternal: 15,
      url: "https://x.test/tide.png",
    });
  });

  it("lists the story's attachments with Scene only but no scene at the table", async () => {
    render(() => {}, null, true);
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    expect(await within(panel).findByText("Handout 1")).toBeInTheDocument();
    expect(sa_listAttachments.mock.calls.at(-1)?.arguments).toEqual(["STORY", -4]);
  });

  it("tags an attachment and makes it the story's cover, with the controls its card has", async () => {
    const u = userEvent.setup();
    // With no scene at the table, Cover is the card's own toggle.
    render(() => {}, null);
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");

    await u.click(within(panel).getByRole("button", { name: "Tags for Handout 2" }));
    const popover = await screen.findByRole("dialog", { name: "Tags" });
    // The popover moves focus onto itself as it opens; typing before it has
    // would lose every key after the first to that move.
    await waitFor(() => expect(popover).toHaveFocus());
    await u.type(within(popover).getByRole("textbox", { name: "New tag" }), "harbour{Enter}");

    await waitFor(() => expect(sa_setAttachmentTags.mock.callCount()).toBe(1));
    expect(sa_setAttachmentTags.mock.calls[0].arguments).toEqual([2, ["map", "harbour"]]);
    expect(within(popover).getByRole("list", { name: "Tags" })).toHaveTextContent("harbour");
    await u.keyboard("{Escape}");

    const cover = within(panel).getByRole("button", { name: "Cover Handout 2" });
    expect(cover).toHaveAttribute("aria-pressed", "false");
    await u.click(cover);
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual(["STORY", -4, 2, true]);
    // The story's cover is not listed, so it leaves the list.
    await waitFor(() => expect(within(panel).queryByText("Handout 2")).not.toBeInTheDocument());
  });

  it("attaches a story attachment to the scene as its cover while the table is on one", async () => {
    const u = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(await within(panel).findByRole("button", { name: "Cover Handout 2" }));

    await waitFor(() => expect(sa_attachAsCover.mock.callCount()).toBe(1));
    expect(sa_attachAsCover.mock.calls[0].arguments).toEqual(["STORY_SCENE", 15, 2]);
    expect(sa_setAttachmentCover.mock.callCount()).toBe(0);
    expect(onSceneCoverChange.mock.calls[0].arguments).toEqual(["https://x.test/2.png"]);
    expect(await screen.findByText("Attached to the scene as its cover")).toBeInTheDocument();
    // Still the story's, so still in the story's list once it has reloaded.
    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBeGreaterThan(1));
    expect(await within(panel).findByText("Handout 2")).toBeInTheDocument();
  });

  it("makes one of the scene's own attachments its cover, and tells the play space", async () => {
    const u = userEvent.setup();
    render(() => {}, 15, true);
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(await within(panel).findByRole("button", { name: "Cover Docks map" }));

    await waitFor(() => expect(onSceneCoverChange.mock.callCount()).toBe(1));
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual(["STORY_SCENE", 15, 70, true]);
    expect(onSceneCoverChange.mock.calls[0].arguments).toEqual(["https://x.test/70.png"]);
    expect(sa_attachAsCover.mock.callCount()).toBe(0);
  });

  it("edits the tags from the full-size preview too", async () => {
    const u = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(await within(panel).findByRole("button", { name: "Preview Handout 2" }));
    const preview = await screen.findByRole("dialog", { name: "Handout 2" });
    await u.click(within(preview).getByRole("button", { name: "Tags for Handout 2" }));
    const popover = await screen.findByRole("dialog", { name: "Tags" });
    await waitFor(() => expect(popover).toHaveFocus());
    await u.type(within(popover).getByRole("textbox", { name: "New tag" }), "tide{Enter}");

    await waitFor(() => expect(sa_setAttachmentTags.mock.callCount()).toBe(1));
    expect(sa_setAttachmentTags.mock.calls[0].arguments).toEqual([2, ["map", "tide"]]);
    // The preview's own tag list follows.
    expect(within(preview).getAllByRole("list", { name: "Tags" })[0]).toHaveTextContent("tide");
  });

  it("renames an upload from its name in the list and from its full-size preview", async () => {
    const u = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(await within(panel).findByRole("button", { name: "Rename Handout 2" }));
    let rename = await screen.findByRole("dialog", { name: "Rename file" });
    let input = within(rename).getByRole("textbox", { name: "File name" });
    await u.clear(input);
    await u.type(input, "Harbour map{Enter}");
    await waitFor(() =>
      expect(sa_setAttachmentFileName.mock.calls[0]?.arguments).toEqual([2, "Harbour map"]),
    );
    expect(
      await within(panel).findByRole("button", { name: "Rename Harbour map" }),
    ).toBeInTheDocument();

    await u.click(within(panel).getByRole("button", { name: "Preview Harbour map" }));
    const preview = await screen.findByRole("dialog", { name: "Harbour map" });
    await u.click(within(preview).getByRole("button", { name: "Rename Harbour map" }));
    rename = await screen.findByRole("dialog", { name: "Rename file" });
    input = within(rename).getByRole("textbox", { name: "File name" });
    await u.clear(input);
    await u.type(input, "Tide chart{Enter}");
    await waitFor(() =>
      expect(sa_setAttachmentFileName.mock.calls[1]?.arguments).toEqual([2, "Tide chart"]),
    );
    expect(await screen.findByRole("dialog", { name: "Tide chart" })).toBeInTheDocument();
  });

  it("narrows the attachments to what the search finds", async () => {
    const user = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");

    await user.type(screen.getByRole("searchbox", { name: "Search the library" }), "map");

    await waitFor(() => expect(within(panel).queryByText("Handout 1")).not.toBeInTheDocument());
    expect(sa_searchAttachments.mock.calls.at(-1)?.arguments).toEqual(["STORY", -4, "map"]);
    expect(within(panel).getByText("Handout 3")).toBeInTheDocument();
    expect(within(panel).getByText("Handout 7")).toBeInTheDocument();
  });

  it("lists a kind's elements when its tab is chosen, searching with what the box holds", async () => {
    const user = userEvent.setup();
    render();

    await user.type(screen.getByRole("searchbox", { name: "Search the library" }), "sea");
    await user.click(screen.getByRole("tab", { name: "People" }));

    const panel = await screen.findByRole("tabpanel", { name: "People" });
    expect(await within(panel).findByText("Dafydd")).toBeInTheDocument();
    expect(within(panel).getByText("Shell seller")).toBeInTheDocument();
    await waitFor(() =>
      expect(sa_listStoryElements.mock.calls.at(-1)?.arguments).toEqual([
        -4,
        "PERSON",
        0,
        "sea",
        undefined,
        "name",
      ]),
    );
  });

  it("attaches a story attachment to the scene with its arrow, keeping it in the list", async () => {
    const u = userEvent.setup();
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(
      await within(panel).findByRole("button", { name: "Attach Handout 3 to the scene" }),
    );

    expect(sa_attachToHolder.mock.calls[0].arguments).toEqual(["STORY_SCENE", 15, [3]]);
    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBeGreaterThan(1));
    expect(await within(panel).findByText("Handout 3")).toBeInTheDocument();
    expect(onSceneCoverChange.mock.callCount()).toBe(0);
  });

  it("takes a scene attachment off the scene from its Recycle, asking first, its cover leaving the play space", async () => {
    const u = userEvent.setup();
    render(() => {}, 15, true);
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });

    await u.click(
      await within(panel).findByRole("button", { name: "Remove Docks map from the scene" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Remove this picture from the scene?",
    });
    expect(dialog).toHaveTextContent("stays in the story's library");
    // Nothing moves until the question is answered.
    expect(sa_detachFromHolder.mock.callCount()).toBe(0);
    await u.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sa_detachFromHolder.mock.callCount()).toBe(1));
    expect(sa_detachFromHolder.mock.calls[0].arguments).toEqual(["STORY_SCENE", 15, [70]]);
    expect(onSceneCoverChange.mock.callCount()).toBe(0);

    await u.click(
      await within(panel).findByRole("button", { name: "Remove Tide chart from the scene" }),
    );
    const again = await screen.findByRole("dialog", {
      name: "Remove this picture from the scene?",
    });
    expect(again).toHaveTextContent("It is the cover");
    await u.click(within(again).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onSceneCoverChange.mock.callCount()).toBe(1));
    expect(onSceneCoverChange.mock.calls[0].arguments).toEqual([null]);
  });

  it("gives a story attachment no arrow with no scene to move it to", async () => {
    render(() => {}, null);
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");

    expect(within(panel).queryByRole("button", { name: /^Move / })).not.toBeInTheDocument();
  });

  it("hands an element to the play space with its arrow", async () => {
    const user = userEvent.setup();
    const onAdd = mock.fn<(item: LibraryItem) => void>();
    render(onAdd);

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(
      await within(panel).findByRole("button", { name: "Add Dafydd to the play space" }),
    );

    expect(onAdd.mock.calls[0].arguments[0]).toEqual({
      key: "PERSON:5",
      kind: "PERSON",
      label: "Dafydd",
      detail: "Shell seller",
      imageUrl: null,
    });
  });

  it("shows everything about an element from its info button", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(panel).findByRole("button", { name: "About Dafydd" }));

    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    expect(await within(dialog).findByText("A hooded figure")).toBeInTheDocument();
    expect(within(dialog).getByText("Shell seller")).toBeInTheDocument();
    expect(within(dialog).getByText("harbour")).toBeInTheDocument();
    expect(sa_getElementDetail.mock.calls[0].arguments).toEqual([-4, 5, 15, null]);
    // Dafydd is in the scene at the table, so the panel shows the scene
    // element's copy of the stat blocks, as it would from his pill.
    await waitFor(() =>
      expect(sa_getStatBlocks.mock.calls.at(-1)?.arguments).toEqual([
        { idStory: -4, idSceneElement: 9 },
      ]),
    );
  });

  it("auditions an Audio element from its row, on this screen alone", async () => {
    const fakes = installFakeAudio();
    try {
      const user = userEvent.setup();
      render();
      await user.click(screen.getByRole("tab", { name: "Audio" }));
      const panel = await screen.findByRole("tabpanel", { name: "Audio" });
      const row = (await within(panel).findByText("Thunder")).closest("li")!;
      await user.click(within(row).getByRole("button", { name: "Play" }));
      // The press unlocked sound here and the file loads; once its length
      // is known it plays, and the row says so.
      act(() => fakes.loadMetadata(30));
      expect(fakes.element("https://x.test/Thunder.mp3").paused).toBe(false);
      expect(await within(row).findByRole("button", { name: "Pause" })).toBeInTheDocument();
      expect(sa_setSceneElementAudio.mock.callCount()).toBe(0);
      // Only the Audio element's row has controls.
      await user.click(screen.getByRole("tab", { name: "People" }));
      const people = await screen.findByRole("tabpanel", { name: "People" });
      await within(people).findByText("Dafydd");
      expect(within(people).queryByRole("button", { name: "Play" })).toBeNull();
    } finally {
      fakes.restore();
    }
  });

  it("makes an Audio element's row in the scene its first link's controls, not a second sound", async () => {
    const fakes = installFakeAudio();
    sa_setSceneElementAudio.mock.resetCalls();
    const url = "https://x.test/Thunder.mp3";
    // Thunder in the scene twice, its first link playing for the table.
    const linkOf = (idSceneElement: number, startedAt: string | null): SceneItem => ({
      key: `AUDIO:8:${idSceneElement}`,
      kind: "AUDIO",
      label: "Thunder",
      detail: null,
      imageUrl: null,
      sceneStatus: "READY",
      idSceneElement,
      audio: {
        url,
        mode: "BACKGROUND",
        startedAt,
        position: 0,
        loop: false,
        volume: 100,
        forPlayers: true,
      },
    });
    sceneItems.items = [linkOf(23, null), linkOf(21, new Date().toISOString())];
    try {
      const user = userEvent.setup();
      render();
      await user.click(screen.getByRole("tab", { name: "Audio" }));
      const panel = await screen.findByRole("tabpanel", { name: "Audio" });
      const row = (await within(panel).findByText("Thunder")).closest("li")!;
      // It reads as the link does: under way.
      await user.click(await within(row).findByRole("button", { name: "Pause" }));
      expect(sa_setSceneElementAudio.mock.calls.map((call) => call.arguments.slice(0, 3))).toEqual([
        [-4, 15, 21],
      ]);
      expect(sa_setSceneElementAudio.mock.calls[0].arguments[3]).toMatchObject({ playing: false });
      // Only the two links hold the file; the row has no audition of its own.
      expect(fakes.elements.filter((element) => element.src === url)).toHaveLength(2);
      expect(await within(row).findByRole("button", { name: "Play" })).toBeInTheDocument();
    } finally {
      sceneItems.items = [];
      fakes.restore();
    }
  });

  it("shows an Audio element's file in its info popover, and no other kind any", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("tab", { name: "Audio" }));
    const panel = await screen.findByRole("tabpanel", { name: "Audio" });
    await user.click(await within(panel).findByRole("button", { name: "About Thunder" }));
    const dialog = await screen.findByRole("dialog", { name: "Thunder" });
    const field = await within(dialog).findByRole("group", { name: "Audio file" });
    expect(await within(field).findByText("Thunder.mp3")).toBeInTheDocument();
    expect(sa_getElementAudio.mock.calls.at(-1)?.arguments).toEqual([8]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Thunder" })).toBeNull());

    await user.click(screen.getByRole("tab", { name: "People" }));
    const people = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(people).findByRole("button", { name: "About Dafydd" }));
    const person = await screen.findByRole("dialog", { name: "Dafydd" });
    await within(person).findByText("A hooded figure");
    expect(within(person).queryByRole("group", { name: "Audio file" })).toBeNull();
  });

  it("edits a STORY element from its info popover, without anything about the scene", async () => {
    const user = userEvent.setup();
    // No scene at the table, so Dafydd is only the story's.
    render(() => {}, null);

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(panel).findByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    expect(await within(dialog).findByTestId("element-panel-story")).toHaveTextContent("STORY");
    expect(within(dialog).queryByTestId("scene-card")).toBeNull();
    await user.click(await within(dialog).findByRole("button", { name: "Edit Dafydd" }));

    const name = await within(dialog).findByRole("textbox", { name: /^Name/ });
    expect(name).toHaveValue("Dafydd");
    // The library edits the element itself, not its place in a scene.
    expect(within(dialog).queryByTestId("scene-card")).toBeNull();
    await user.clear(name);
    await user.type(name, "Dafydd the Shell");
    const listedBefore = sa_listStoryElements.mock.callCount();
    await user.click(within(dialog).getByRole("button", { name: "Save element" }));

    await waitFor(() => expect(sa_updateStoryElement.mock.callCount()).toBe(1));
    const [story, element, values] = sa_updateStoryElement.mock.calls[0].arguments;
    expect([story, element]).toEqual([-4, 5]);
    expect(values).toMatchObject({ name: "Dafydd the Shell", status: "ACTIVE" });
    // Back on the detail, as saved; the play space and the list hear of it.
    expect(await within(dialog).findByText("Dafydd the Shell", { selector: "dd" })).toBeTruthy();
    expect(sceneItems.editElement.mock.calls[0].arguments[0]).toMatchObject({
      name: "Dafydd the Shell",
    });
    await waitFor(() =>
      expect(sa_listStoryElements.mock.callCount()).toBeGreaterThan(listedBefore),
    );
  });

  it("gives an element a picture from the pictures its info popover's thumbnail opens, which then shows it", async () => {
    // The element's pictures as the database would have them: the first
    // given is its cover.
    let elementRows: Attachment[] = [];
    sa_attachToHolder.mock.mockImplementationOnce(async (_kind, _holder, ids) => {
      elementRows = ids.map((id, index) => ({
        ...attachments.find((row) => row.idAttachment === id)!,
        kind: "ELEMENT",
        idExternal: 5,
        isCover: index === 0,
      }));
      return { ok: true as const, attached: ids };
    });
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "ELEMENT" ? elementRows : kind === "STORY" ? attachments : [],
    );
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(panel).findByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    // A placeholder while it has no picture, which opens the element's own
    // pictures, as the scene card's opens the link's.
    const thumbnail = await within(dialog).findByRole("button", { name: "Pictures of Dafydd" });
    expect(within(thumbnail).queryByTestId("story-pictures-cover")).toBeNull();
    await user.click(thumbnail);
    const pictures = await screen.findByRole("dialog", { name: "Pictures of Dafydd" });
    await waitFor(() =>
      expect(sa_listAttachments.mock.calls.map((call) => call.arguments)).toContainEqual([
        "ELEMENT",
        5,
      ]),
    );
    await user.click(await within(pictures).findByRole("button", { name: "Add Handout 1" }));

    // Given to the element, whose first picture the server makes its cover.
    expect(sa_attachToHolder.mock.calls[0].arguments).toEqual(["ELEMENT", 5, [1]]);
    // The play space hears of it, not annotated, not covered in fog and with
    // no fog active; the popover lists it as the cover.
    await waitFor(() =>
      expect(sceneItems.setImage.mock.calls[0]?.arguments).toEqual([
        5,
        "https://x.test/1.png",
        false,
        false,
        false,
      ]),
    );
    expect(
      await within(pictures).findByRole("button", { name: "Cover Handout 1" }),
    ).toHaveAttribute("aria-pressed", "true");

    // The thumbnail shows it.
    expect(await within(thumbnail).findByTestId("story-pictures-cover")).toHaveAttribute(
      "src",
      "https://x.test/1.png",
    );
    sa_listAttachments.mock.mockImplementation(async (kind: string) =>
      kind === "STORY_SCENE" ? sceneAttachments : kind === "STORY" ? attachments : [],
    );
  });

  it("removes an element in the scene from it, from its info popover", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(panel).findByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    await user.click(await within(dialog).findByRole("button", { name: "Remove from scene" }));
    // Removing asks first, as every delete does.
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Removed from the scene")).toBeInTheDocument();
    // The link goes by its own id, the one the detail read.
    expect(sa_unlinkSceneElement.mock.calls[0].arguments).toEqual([-4, 15, 9]);
    expect(sceneItems.removeLink.mock.calls[0].arguments).toEqual([9]);
    // Out of the scene now, so the button goes; the element is still shown.
    expect(within(dialog).queryByRole("button", { name: "Remove from scene" })).toBeNull();
    expect(within(dialog).getByText("Shell seller")).toBeInTheDocument();
  });

  it("lists only the scene's elements with Scene only on", async () => {
    const user = userEvent.setup();
    render(() => {}, 15, true);

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    expect(await within(panel).findByText("Dafydd")).toBeInTheDocument();
    expect(within(panel).queryByText("Aldric")).not.toBeInTheDocument();
    expect(sa_listSceneLibraryElements.mock.calls.at(-1)?.arguments).toEqual([
      -4,
      15,
      "PERSON",
      "",
      "name",
    ]);
    expect(sa_listStoryElements.mock.callCount()).toBe(0);

    // Removed from the scene, so gone from the scene's list.
    await user.click(within(panel).getByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    await user.click(await within(dialog).findByRole("button", { name: "Remove from scene" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(panel).queryByText("Dafydd")).not.toBeInTheDocument());
  });

  it("lists the whole story with Scene only on but no scene at the table", async () => {
    const user = userEvent.setup();
    render(() => {}, null, true);

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    expect(await within(panel).findByText("Aldric")).toBeInTheDocument();
    expect(sa_listSceneLibraryElements.mock.callCount()).toBe(0);
  });

  it("offers no Remove from scene with no scene at the table", async () => {
    const user = userEvent.setup();
    render(() => {}, null);

    await user.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await user.click(await within(panel).findByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });

    expect(await within(dialog).findByText("Shell seller")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Remove from scene" })).toBeNull();
  });

  it("gives attachments no info button", async () => {
    render();
    const panel = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(panel).findByText("Handout 1");

    expect(within(panel).queryByRole("button", { name: /^About / })).not.toBeInTheDocument();
  });

  it("adds nothing to a complete scene and takes nothing out of it", async () => {
    const u = userEvent.setup();
    render(() => {}, 15, false, true);

    // The story's attachments cannot move into the scene.
    const attachments = await screen.findByRole("tabpanel", { name: "Pix" });
    await within(attachments).findByText("Handout 1");
    expect(within(attachments).queryByRole("button", { name: /^Move / })).not.toBeInTheDocument();

    await u.click(screen.getByRole("tab", { name: "People" }));
    const panel = await screen.findByRole("tabpanel", { name: "People" });
    await within(panel).findByText("Dafydd");
    expect(within(panel).queryByRole("button", { name: /^Add / })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New element in the scene" }),
    ).not.toBeInTheDocument();

    // Its info still opens, without Remove from scene.
    await u.click(within(panel).getByRole("button", { name: "About Dafydd" }));
    const dialog = await screen.findByRole("dialog", { name: "Dafydd" });
    expect(await within(dialog).findByText("Shell seller")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Remove from scene" })).toBeNull();
  });

  it("gives the Audio tab an upload button in place of its + where audio is uploaded", async () => {
    const u = userEvent.setup();
    renderWithProviders(library(() => {}, 15, false, false, "updated", "name", true));

    await u.click(screen.getByRole("tab", { name: "Audio" }));
    await screen.findByRole("tabpanel", { name: "Audio" });
    const upload = screen.getByRole("button", { name: "Upload audio" });
    expect(
      screen.queryByRole("button", { name: "New element in the scene" }),
    ).not.toBeInTheDocument();
    expect(upload).toHaveAttribute("aria-expanded", "false");

    await u.click(upload);
    expect(screen.getByRole("button", { name: "Close" })).toHaveAttribute("aria-expanded", "true");

    // The other element tabs keep their +.
    await u.click(screen.getByRole("tab", { name: "Places" }));
    await screen.findByRole("tabpanel", { name: "Places" });
    expect(screen.getByRole("button", { name: "New element in the scene" })).toBeInTheDocument();
  });

  it("gives an element tab a + for a new element in the scene, and none with no scene", async () => {
    const u = userEvent.setup();
    const { rerender } = render();

    await u.click(screen.getByRole("tab", { name: "Places" }));
    await screen.findByRole("tabpanel", { name: "Places" });
    expect(screen.getByRole("button", { name: "New element in the scene" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New attachment" })).not.toBeInTheDocument();

    rerender(library(() => {}, null));
    expect(
      screen.queryByRole("button", { name: "New element in the scene" }),
    ).not.toBeInTheDocument();
  });

  it("holds a new Audio element's Add element while its file is going up", async () => {
    const blobClient: { upload: unknown } = requireHere("@vercel/blob/client");
    const original = blobClient.upload;
    // The bytes never land in this test: the form stays held throughout.
    blobClient.upload = () => new Promise(() => {});
    sa_createAttachment.mock.mockImplementationOnce(async () => ({
      idAttachment: 51,
      status: "UPLOADING",
    }));
    sa_createSceneElement.mock.resetCalls();
    try {
      const u = userEvent.setup();
      render();
      await u.click(screen.getByRole("tab", { name: "Audio" }));
      await screen.findByRole("tabpanel", { name: "Audio" });
      await u.click(screen.getByRole("button", { name: "New element in the scene" }));
      const dialog = await screen.findByRole("dialog", { name: "New element in the scene" });
      await u.type(await within(dialog).findByRole("textbox", { name: /^Name/ }), "Gale");
      const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
      await u.upload(input, new File(["ID3"], "gale.mp3", { type: "audio/mpeg" }));

      const add = within(dialog).getByRole("button", { name: "Add element" });
      await waitFor(() => expect(add).toHaveAttribute("aria-disabled", "true"));
      expect(add).toHaveAccessibleDescription();
      await u.click(add);
      expect(sa_createSceneElement.mock.callCount()).toBe(0);
    } finally {
      blobClient.upload = original;
    }
  });

  it("says when a tab has nothing to show", async () => {
    const user = userEvent.setup();
    render();

    await user.click(screen.getByRole("tab", { name: "Places" }));

    const panel = await screen.findByRole("tabpanel", { name: "Places" });
    expect(await within(panel).findByText("Nothing here yet.")).toBeInTheDocument();
  });
});
