// Mocks @vercel/blob/client, ./actions and the user provider, per
// apps/web/docs/standards.md: "Mock modules in before, then import the
// component dynamically."
//
// @vercel/blob/client is a dual CJS/ESM package like @vercel/blob itself
// (see actions.test.ts). This workspace has no "type": "module", so tsx
// compiles this file's `import { upload } from "@vercel/blob/client"` to a
// require() call, which resolves to the CJS entry -- a different cache
// entry than the one mock.module's ESM-based interception patches. upload is
// monkey-patched on the shared require-cached module object instead, and
// restored in after().
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { createRequire } from "node:module";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PictureRule } from "@/lib/image-uploads";

import { renderWithProviders } from "@/test/render";
import { clearToasts, pause, settle } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import { mockNavigation, mockRouter } from "@/test/mocks";

const requireHere = createRequire(__filename);

const URL_A = "https://abc123.public.blob.vercel-storage.com/uploads/u1/a-1111.jpg";
const SCENE_ID = 42;

/** A promise this test resolves by hand, for driving in-flight cases. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function imageFile(name: string) {
  return new File(["bytes"], name, { type: "image/jpeg" });
}

/** The file input FileUpload.HiddenInput renders; userEvent.upload needs the element. */
function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  return input as HTMLInputElement;
}

const upload = mock.fn<(path: string, file: File, options: unknown) => Promise<{ url: string }>>(
  async () => ({ url: URL_A }),
);
let originalUpload: unknown;

const sa_createAttachment =
  mock.fn<
    (input: {
      kind: string;
      idExternal: number | null;
      url?: string;
      fileName?: string;
      contentType?: string;
      byteSize?: number;
    }) => Promise<{ idAttachment: number; status: string; isCover: boolean }>
  >();
const sa_markAttachmentReady = mock.fn<(id: number, url: string) => Promise<{ isCover: boolean }>>(
  async () => ({ isCover: false }),
);
const sa_markAttachmentError = mock.fn<(id: number) => Promise<void>>(async () => {});
const sa_retryAttachment = mock.fn<(id: number) => Promise<void>>(async () => {});
const sa_deleteAttachment = mock.fn<
  (id: number, options?: { dropDrawing?: boolean }) => Promise<void>
>(async () => {});
const sa_listAttachments = mock.fn<
  (
    kind: string,
    idExternal: number,
  ) => Promise<
    Array<{
      idAttachment: number;
      kind: string;
      idExternal: number | null;
      status: string;
      url: string | null;
      isUploaded: boolean;
      fileName: string | null;
      isCover: boolean;
      tags: string[];
      drawing?: { isActive: boolean } | null;
      shownUrl?: string | null;
    }>
  >
>(async () => []);
const sa_setAttachmentCover = mock.fn<
  (kind: string, idExternal: number, id: number, isCover: boolean) => Promise<void>
>(async () => {});
const sa_setAttachmentTags = mock.fn<(id: number, tags: string[]) => Promise<void>>(async () => {});
const sa_setAttachmentFileName = mock.fn<(id: number, fileName: string) => Promise<void>>(
  async () => {},
);
const sa_setAttachmentResource = mock.fn<
  (id: number, resource: { storyResource: boolean; sharedWithPlayers: boolean }) => Promise<void>
>(async () => {});
// pdf.js cannot draw in the test DOM; a PDF's first page comes back as this.
const renderPdfFirstPage = mock.fn(
  async (_file: Blob) => new Blob(["page"], { type: "image/webp" }),
);
// The browser's conversion of a PNG needs a canvas the test DOM has not got;
// by default a file comes back as it was picked, as it does for a user whose
// PNGs are kept and for every other type.
const pictureForUpload = mock.fn(async (file: File, _rule: PictureRule) => file);
// The field re-renders the page around it after a cover change, since the
// cover that page draws is server-rendered.
const router = mockRouter();

let AttachmentListField: typeof import("./attachment-list-field").AttachmentListField;

// The cards' annotation controls; the annotator's own suite draws in it.
const sa_setAnnotated = mock.fn(async (_picture: number, _on: boolean) => ({
  ok: true as const,
  annotation: null,
}));

before(async () => {
  const blobClientModule: { upload: unknown } = requireHere("@vercel/blob/client");
  originalUpload = blobClientModule.upload;
  blobClientModule.upload = upload;

  mock.module("./actions", {
    namedExports: {
      sa_createAttachment,
      sa_markAttachmentReady,
      sa_markAttachmentError,
      sa_retryAttachment,
      sa_deleteAttachment,
      sa_listAttachments,
      sa_setAttachmentCover,
      sa_setAttachmentTags,
      sa_setAttachmentFileName,
      sa_setAttachmentResource,
    },
  });
  mock.module("@/lib/pdf-preview", { namedExports: { renderPdfFirstPage } });
  mock.module("@/lib/picture-conversion", {
    namedExports: { pictureForUpload, pictureProblem: () => "Not converted." },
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
  mockNavigation({ router });
  mock.module("@/components/auth/user-provider", {
    namedExports: { useUser: () => ({ id: "u1" }) },
  });

  ({ AttachmentListField } = await import("./attachment-list-field"));
});

after(() => {
  const blobClientModule: { upload: unknown } = requireHere("@vercel/blob/client");
  blobClientModule.upload = originalUpload;
});

describe("AttachmentListField", () => {
  let nextId = 1;

  beforeEach(() => {
    nextId = 1;
    upload.mock.resetCalls();
    upload.mock.mockImplementation(async () => ({ url: URL_A }));
    sa_createAttachment.mock.resetCalls();
    sa_createAttachment.mock.mockImplementation(async (input) => ({
      idAttachment: nextId++,
      status: input.url ? "READY" : "UPLOADING",
      isCover: false,
    }));
    sa_markAttachmentReady.mock.resetCalls();
    sa_markAttachmentReady.mock.mockImplementation(async () => ({ isCover: false }));
    sa_markAttachmentError.mock.resetCalls();
    sa_markAttachmentError.mock.mockImplementation(async () => {});
    sa_retryAttachment.mock.resetCalls();
    sa_retryAttachment.mock.mockImplementation(async () => {});
    sa_deleteAttachment.mock.resetCalls();
    sa_deleteAttachment.mock.mockImplementation(async () => {});
    sa_listAttachments.mock.resetCalls();
    sa_listAttachments.mock.mockImplementation(async () => []);
    sa_setAttachmentCover.mock.resetCalls();
    sa_setAttachmentCover.mock.mockImplementation(async () => {});
    router.refresh.mock.resetCalls();
    sa_setAttachmentTags.mock.resetCalls();
    sa_setAttachmentTags.mock.mockImplementation(async () => {});
    sa_setAttachmentFileName.mock.resetCalls();
    sa_setAttachmentFileName.mock.mockImplementation(async () => {});
    sa_setAttachmentResource.mock.resetCalls();
    sa_setAttachmentResource.mock.mockImplementation(async () => {});
    renderPdfFirstPage.mock.resetCalls();
    pictureForUpload.mock.resetCalls();
    pictureForUpload.mock.mockImplementation(async (file) => file);
  });

  afterEach(clearToasts);

  /** Presses the one card's trashcan button and confirms in the popover it opens. */
  async function confirmRemove(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: /^remove /i }));
    const dialog = await screen.findByRole("dialog", { name: "Remove this attachment?" });
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
  }

  /** Opens the tags popover on the row for `url` and returns its dialog. */
  async function openTags(user: ReturnType<typeof userEvent.setup>, url: string) {
    await user.click(await screen.findByRole("button", { name: `Tags for ${url}` }));
    return await screen.findByRole("dialog", { name: "Tags" });
  }

  it("adds a typed tag, lower-cased, and removes it again", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const dialog = await openTags(user, "https://example.com/new.jpg");
    await user.type(within(dialog).getByRole("textbox", { name: "New tag" }), " Map {Enter}");

    expect(await within(dialog).findByText("map")).toBeInTheDocument();
    expect(sa_setAttachmentTags.mock.calls[0].arguments).toEqual([8, ["map"]]);

    await user.click(within(dialog).getByRole("button", { name: "Remove tag map" }));
    await waitFor(() => expect(within(dialog).queryByText("map")).not.toBeInTheDocument());
    expect(sa_setAttachmentTags.mock.calls[1].arguments).toEqual([8, []]);
  });

  it("makes a typed cover the cover, not a tag in the list", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const dialog = await openTags(user, "https://example.com/new.jpg");
    await user.type(within(dialog).getByRole("textbox", { name: "New tag" }), "Cover{Enter}");

    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual([
      "STORY_SCENE",
      SCENE_ID,
      8,
      true,
    ]);
    expect(sa_setAttachmentTags.mock.callCount()).toBe(0);
    // The starred chip, with its own way off, and nothing called "cover" among
    // the plain tags.
    expect(await within(dialog).findByRole("button", { name: "Remove cover" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /remove tag/i })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cover https://example.com/new.jpg" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("takes a refused tag back off and says so inside the popover", async () => {
    const user = userEvent.setup();
    twoLinks();
    sa_setAttachmentTags.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const dialog = await openTags(user, "https://example.com/new.jpg");
    await user.type(within(dialog).getByRole("textbox", { name: "New tag" }), "map{Enter}");

    expect(await within(dialog).findByText(/tag could not be added/i)).toBeInTheDocument();
    expect(within(dialog).queryByText("map")).not.toBeInTheDocument();
  });

  /** One finished upload on a scene, by the name it was uploaded under. */
  function oneUpload() {
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 12,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: URL_A,
        isUploaded: true,
        fileName: "IMG_0042.png",
        isCover: false,
        tags: [],
      },
    ]);
  }

  /** Opens the rename popover from the button named for `name`, inside `within`. */
  async function openRename(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    inside: HTMLElement = document.body,
  ) {
    await user.click(await within(inside).findByRole("button", { name: `Rename ${name}` }));
    return await screen.findByRole("dialog", { name: "Rename file" });
  }

  it("renames an upload from its name on the card, its file still opened from the link", async () => {
    const user = userEvent.setup();
    oneUpload();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const card = await screen.findByRole("listitem");
    expect(
      within(card).getByRole("link", { name: "Open IMG_0042.png in a new tab" }),
    ).toHaveAttribute("href", URL_A);
    const dialog = await openRename(user, "IMG_0042.png");
    const input = within(dialog).getByRole("textbox", { name: "File name" });
    expect(input).toHaveValue("IMG_0042.png");
    await user.clear(input);
    await user.type(input, "  Goblin warren.png {Enter}");

    await waitFor(() => expect(sa_setAttachmentFileName.mock.callCount()).toBe(1));
    expect(sa_setAttachmentFileName.mock.calls[0].arguments).toEqual([12, "Goblin warren.png"]);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument(),
    );
    expect(
      within(card).getByRole("button", { name: "Rename Goblin warren.png" }),
    ).toBeInTheDocument();
  });

  it("leaves the name as it was on Cancel", async () => {
    const user = userEvent.setup();
    oneUpload();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const dialog = await openRename(user, "IMG_0042.png");
    await user.type(within(dialog).getByRole("textbox", { name: "File name" }), "Something else");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument(),
    );
    expect(sa_setAttachmentFileName.mock.callCount()).toBe(0);
    expect(screen.getByRole("button", { name: "Rename IMG_0042.png" })).toBeInTheDocument();
  });

  it("puts the old name back and says so inside the popover when the rename is refused", async () => {
    const user = userEvent.setup();
    oneUpload();
    sa_setAttachmentFileName.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const dialog = await openRename(user, "IMG_0042.png");
    const input = within(dialog).getByRole("textbox", { name: "File name" });
    await user.clear(input);
    await user.type(input, "Goblin warren.png");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText(/name could not be saved/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename IMG_0042.png" })).toBeInTheDocument();
  });

  it("renames from the full-size preview's title, the card's name changing with it", async () => {
    const user = userEvent.setup();
    oneUpload();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const card = await screen.findByRole("listitem");
    await user.click(within(card).getByRole("button", { name: "Preview IMG_0042.png" }));
    const preview = await screen.findByRole("dialog", { name: "IMG_0042.png" });
    const dialog = await openRename(user, "IMG_0042.png", preview);
    const input = within(dialog).getByRole("textbox", { name: "File name" });
    await user.clear(input);
    await user.type(input, "Goblin warren.png");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sa_setAttachmentFileName.mock.calls[0]?.arguments).toEqual([12, "Goblin warren.png"]),
    );
    const renamed = await screen.findByRole("dialog", { name: "Goblin warren.png" });
    // The page behind the preview is inert until it closes.
    await user.click(within(renamed).getByRole("button", { name: "Close preview" }));
    expect(
      await within(card).findByRole("button", { name: "Rename Goblin warren.png" }),
    ).toBeInTheDocument();
  });

  it("offers no rename for a typed link, whose address is its name", async () => {
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    await screen.findByRole("button", { name: "Tags for https://example.com/new.jpg" });
    expect(screen.queryByRole("button", { name: /^rename /i })).not.toBeInTheDocument();
  });

  it("uploads a PDF to the story's own attachments with a picture of its first page, as a resource", async () => {
    const user = userEvent.setup();
    const pdfUrl = "https://abc123.public.blob.vercel-storage.com/uploads/u1/Rules-1.pdf";
    const pageUrl =
      "https://abc123.public.blob.vercel-storage.com/uploads/u1/previews/Rules-1.webp";
    upload.mock.mockImplementation(async (path: string) => ({
      url: path.includes("/previews/") ? pageUrl : pdfUrl,
    }));

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={SCENE_ID} />,
    );
    await user.upload(
      fileInput(container),
      new File(["%PDF"], "Rules.pdf", { type: "application/pdf" }),
    );

    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "STORY",
      fileName: "Rules.pdf",
      contentType: "application/pdf",
    });
    expect(upload.mock.calls.map((call) => call.arguments[0])).toEqual([
      "uploads/u1/Rules.pdf",
      "uploads/u1/previews/Rules.webp",
    ]);
    expect(sa_markAttachmentReady.mock.calls[0].arguments).toEqual([1, pdfUrl, pageUrl]);

    // Its card opens the PDF and shows its first page; it is no cover, and
    // it is a resource the players do not see yet.
    const card = await screen.findByRole("listitem");
    expect(await within(card).findByRole("link", { name: "Open Rules.pdf" })).toHaveAttribute(
      "href",
      pdfUrl,
    );
    expect(card.querySelector(`img[src="${pageUrl}"]`)).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "Cover Rules.pdf" })).toBeNull();
    expect(within(card).getByRole("checkbox", { name: "Story resource, Rules.pdf" })).toBeChecked();
    expect(
      within(card).getByRole("checkbox", { name: "Players see it, Rules.pdf" }),
    ).not.toBeChecked();
  });

  it("uploads the converted picture in place of a PNG, the row named and typed after it", async () => {
    const user = userEvent.setup();
    const webp = new File(["webp"], "map.webp", { type: "image/webp" });
    pictureForUpload.mock.mockImplementation(async () => webp);

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    const png = new File(["png bytes"], "map.png", { type: "image/png" });
    await user.upload(fileInput(container), png);

    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(pictureForUpload.mock.calls[0].arguments[0]).toBe(png);
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      fileName: "map.webp",
      contentType: "image/webp",
      byteSize: webp.size,
    });
    expect(upload.mock.calls.map((call) => call.arguments.slice(0, 2))).toEqual([
      ["uploads/u1/map.webp", webp],
    ]);
  });

  it("says so and makes nothing when a PNG cannot be converted, and takes the file again", async () => {
    const user = userEvent.setup();
    pictureForUpload.mock.mockImplementationOnce(async () => {
      throw new Error("no canvas");
    });

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    const png = new File(["png bytes"], "map.png", { type: "image/png" });
    await user.upload(fileInput(container), png);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(sa_createAttachment.mock.callCount()).toBe(0);
    expect(upload.mock.callCount()).toBe(0);

    // Released from the field's ledgers, so picking it again starts afresh.
    await user.upload(fileInput(container), png);
    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
  });

  it("takes a PNG again after its converted upload failed", async () => {
    const user = userEvent.setup();
    pictureForUpload.mock.mockImplementation(
      async () => new File(["webp"], "map.webp", { type: "image/webp" }),
    );
    upload.mock.mockImplementationOnce(async () => {
      throw new Error("offline");
    });

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    const png = new File(["png bytes"], "map.png", { type: "image/png" });
    await user.upload(fileInput(container), png);
    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));

    // The picked file is what the field's ledgers hold, not the converted
    // one that failed, so it is the picked file that has to be released.
    await user.upload(fileInput(container), png);
    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.callCount()).toBe(2);
  });

  it("takes no PDF where only pictures go, and holds a picture to its own limit where PDFs go", async () => {
    // applyAccept off, so the machine is what refuses the file, as the
    // browser's own picker does not hold to the accept list when dropped on.
    const user = userEvent.setup({ applyAccept: false });
    const scene = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    await user.upload(
      fileInput(scene.container),
      new File(["%PDF"], "Rules.pdf", { type: "application/pdf" }),
    );
    expect(
      await screen.findByText("Only PNG, JPEG, WebP or GIF images are accepted."),
    ).toBeInTheDocument();
    scene.unmount();

    const story = renderWithProviders(<AttachmentListField kind="STORY" idExternal={SCENE_ID} />);
    const huge = new File([new Uint8Array(11 * 1024 * 1024)], "huge.webp", { type: "image/webp" });
    await user.upload(fileInput(story.container), huge);
    expect(
      await screen.findByText("That image is larger than the 10 MB limit."),
    ).toBeInTheDocument();
    expect(sa_createAttachment.mock.callCount()).toBe(0);
  });

  it("takes a JPEG a fifth over the limit for converting, and none past that", async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    const past = new File([new Uint8Array(12 * 1024 * 1024 + 1)], "past.jpg", {
      type: "image/jpeg",
    });
    await user.upload(fileInput(container), past);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(pictureForUpload.mock.callCount()).toBe(0);

    const over = new File([new Uint8Array(11 * 1024 * 1024)], "over.jpg", { type: "image/jpeg" });
    await user.upload(fileInput(container), over);
    await waitFor(() => expect(pictureForUpload.mock.callCount()).toBe(1));
    expect(pictureForUpload.mock.calls[0].arguments[0]).toBe(over);
  });

  it("says a file could not be added under the dropzone, above the cards, not at their foot", async () => {
    const user = userEvent.setup();
    oneUpload();
    sa_createAttachment.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={SCENE_ID} />,
    );
    const cards = await screen.findByRole("list", { name: "Current attachments" });
    await user.upload(
      fileInput(container),
      new File(["%PDF"], "Rules.pdf", { type: "application/pdf" }),
    );

    const said = await screen.findByText("Rules.pdf could not be added. Please try again.");
    expect(said).toHaveAttribute("role", "alert");
    expect(said.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("makes a picture a story resource from its card, then lets the players see it", async () => {
    const user = userEvent.setup();
    oneUpload();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const card = await screen.findByRole("listitem");
    const resource = within(card).getByRole("checkbox", { name: "Story resource, IMG_0042.png" });
    const shared = within(card).getByRole("checkbox", { name: "Players see it, IMG_0042.png" });
    // Only a resource is shared.
    expect(shared).toBeDisabled();

    await user.click(resource);
    await waitFor(() => expect(sa_setAttachmentResource.mock.callCount()).toBe(1));
    expect(sa_setAttachmentResource.mock.calls[0].arguments).toEqual([
      12,
      { storyResource: true, sharedWithPlayers: false },
    ]);
    await waitFor(() => expect(shared).toBeEnabled());

    await user.click(shared);
    await waitFor(() => expect(sa_setAttachmentResource.mock.callCount()).toBe(2));
    expect(sa_setAttachmentResource.mock.calls[1].arguments).toEqual([
      12,
      { storyResource: true, sharedWithPlayers: true },
    ]);
    expect(shared).toBeChecked();
  });

  it("puts a box back and says so when the change is refused", async () => {
    const user = userEvent.setup();
    oneUpload();
    // Refused after a moment, as a server answers: the box shows the tick
    // first, then goes back.
    sa_setAttachmentResource.mock.mockImplementation(async () => {
      await pause(10);
      throw new Error("refused");
    });

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const card = await screen.findByRole("listitem");
    const resource = within(card).getByRole("checkbox", { name: "Story resource, IMG_0042.png" });
    await user.click(resource);

    expect(await within(card).findByRole("alert")).toHaveTextContent(/could not be saved/i);
    expect(resource).not.toBeChecked();
  });

  /** Two READY links on a scene, the first of them its cover. */
  function twoLinks() {
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 7,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: "https://example.com/old.jpg",
        isUploaded: false,
        fileName: null,
        isCover: true,
        tags: [],
      },
      {
        idAttachment: 8,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: "https://example.com/new.jpg",
        isUploaded: false,
        fileName: null,
        isCover: false,
        tags: [],
      },
    ]);
  }

  it("moves the cover to the row pressed and re-renders the page around it", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);

    const oldCover = await screen.findByRole("button", {
      name: "Cover https://example.com/old.jpg",
    });
    const newCover = screen.getByRole("button", { name: "Cover https://example.com/new.jpg" });
    expect(oldCover).toHaveAttribute("aria-pressed", "true");
    expect(newCover).toHaveAttribute("aria-pressed", "false");

    await user.click(newCover);

    expect(newCover).toHaveAttribute("aria-pressed", "true");
    expect(oldCover).toHaveAttribute("aria-pressed", "false");
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual([
      "STORY_SCENE",
      SCENE_ID,
      8,
      true,
    ]);
    await waitFor(() => expect(router.refresh.mock.callCount()).toBe(1));
  });

  it("says over the Cover button what pressing it will do", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    await user.hover(
      await screen.findByRole("button", { name: "Cover https://example.com/new.jpg" }),
    );
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Make this the cover image");

    await user.unhover(screen.getByRole("button", { name: "Cover https://example.com/new.jpg" }));
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    await user.hover(screen.getByRole("button", { name: "Cover https://example.com/old.jpg" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Stop using this as the cover image",
    );
  });

  it("takes the cover off when the cover itself is pressed", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const cover = await screen.findByRole("button", { name: "Cover https://example.com/old.jpg" });
    await user.click(cover);

    expect(cover).toHaveAttribute("aria-pressed", "false");
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual([
      "STORY_SCENE",
      SCENE_ID,
      7,
      false,
    ]);
  });

  it("puts the cover back and says so when the change is refused", async () => {
    const user = userEvent.setup();
    twoLinks();
    sa_setAttachmentCover.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    const oldCover = await screen.findByRole("button", {
      name: "Cover https://example.com/old.jpg",
    });
    const newCover = screen.getByRole("button", { name: "Cover https://example.com/new.jpg" });
    await user.click(newCover);

    expect(await screen.findByText(/cover could not be changed/i)).toBeInTheDocument();
    expect(oldCover).toHaveAttribute("aria-pressed", "true");
    expect(newCover).toHaveAttribute("aria-pressed", "false");
    expect(router.refresh.mock.callCount()).toBe(0);
  });

  it("opens a picture full size, with its cover and tags along the bottom", async () => {
    const user = userEvent.setup();
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 7,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: "https://example.com/map.jpg",
        isUploaded: false,
        fileName: null,
        isCover: true,
        tags: ["map", "handout"],
      },
    ]);

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    await user.click(
      await screen.findByRole("button", { name: "Preview https://example.com/map.jpg" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "https://example.com/map.jpg" });
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", "https://example.com/map.jpg");
    const tags = within(dialog).getAllByRole("listitem");
    expect(tags.map((tag) => tag.textContent)).toEqual(["Cover", "map", "handout"]);
  });

  it("asks before removing, says it is permanent, and Cancel removes nothing", async () => {
    const user = userEvent.setup();
    twoLinks();

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    await user.click(
      await screen.findByRole("button", { name: "Remove https://example.com/old.jpg" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "Remove this attachment?" });
    expect(dialog).toHaveTextContent(/permanently deletes/i);
    // old.jpg is the cover, and the popover says what removing it costs.
    expect(dialog).toHaveTextContent(/it is the cover/i);
    expect(sa_deleteAttachment.mock.callCount()).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog).not.toBeVisible());
    expect(sa_deleteAttachment.mock.callCount()).toBe(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("draws only the matched cards, can leave the cover out, and says when none are left", async () => {
    twoLinks();
    const onChange = mock.fn<(ids: number[]) => void>();

    const { rerender } = renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        onChange={onChange}
        shownIds={new Set([8])}
        showEmpty
      />,
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(
      screen.getByRole("button", { name: "Preview https://example.com/new.jpg" }),
    ).toBeInTheDocument();
    // What is reported is still the whole set: the search only narrows the view.
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([7, 8]);

    // 7 is the cover; with covers left out and only 7 matched, nothing is left.
    rerender(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        onChange={onChange}
        shownIds={new Set([7])}
        hideCovers
        showEmpty
      />,
    );
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("No matches.")).toBeInTheDocument();
  });

  it("leaves the audio files out of the cards and the count when asked, and keeps the PDFs", async () => {
    const file = (idAttachment: number, fileName: string, contentType: string) => ({
      idAttachment,
      kind: "STORY" as const,
      idExternal: SCENE_ID,
      status: "READY" as const,
      url: `https://abc.public.blob.vercel-storage.com/uploads/u/${fileName}`,
      isUploaded: true,
      fileName,
      contentType,
      isCover: false,
      tags: [],
    });
    sa_listAttachments.mock.mockImplementation(async () => [
      file(21, "map.png", "image/png"),
      file(22, "rules.pdf", "application/pdf"),
      file(23, "rain.mp3", "audio/mpeg"),
    ]);
    const onCountChange = mock.fn<(count: number) => void>();
    const { rerender } = renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={SCENE_ID} onCountChange={onCountChange} />,
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(onCountChange.mock.calls.at(-1)?.arguments[0]).toBe(3);

    rerender(
      <AttachmentListField
        kind="STORY"
        idExternal={SCENE_ID}
        onCountChange={onCountChange}
        hideAudio
      />,
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    await waitFor(() => expect(onCountChange.mock.calls.at(-1)?.arguments[0]).toBe(2));
  });

  it("draws a page of cards with More under them for the next, back to the first on a new search", async () => {
    const user = userEvent.setup();
    // Twelve links, newest first as the action orders them.
    sa_listAttachments.mock.mockImplementation(async () =>
      Array.from({ length: 12 }, (_, i) => ({
        idAttachment: 100 + i,
        kind: "STORY_SCENE" as const,
        idExternal: SCENE_ID,
        status: "READY" as const,
        url: `https://example.com/${i}.jpg`,
        isUploaded: false,
        fileName: null,
        isCover: false,
        tags: [],
      })),
    );
    const onCountChange = mock.fn<(count: number) => void>();

    const { rerender } = renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        pageSize={5}
        onCountChange={onCountChange}
      />,
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(5));
    // Every row is held and counted; only what is drawn is cut.
    expect(onCountChange.mock.calls.at(-1)?.arguments[0]).toBe(12);

    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();

    // A search starts again from the first page of what it matched.
    rerender(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        pageSize={5}
        onCountChange={onCountChange}
        shownIds={new Set([100, 101, 102, 103, 104, 105, 106])}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  it("says there are none yet once an object with no attachments has loaded", async () => {
    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} showEmpty />);
    expect(await screen.findByText("No attachments yet.")).toBeInTheDocument();
  });

  it("reports how many it holds once loaded, counting the cover even when it is hidden, and again after a delete", async () => {
    const user = userEvent.setup();
    twoLinks();
    const onCountChange = mock.fn<(count: number) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        hideCovers
        onCountChange={onCountChange}
      />,
    );

    await waitFor(() => expect(onCountChange.mock.calls.at(-1)?.arguments[0]).toBe(2));
    // Nothing is said while the rows are still on their way: no (0) first.
    expect(onCountChange.mock.calls.map((call) => call.arguments[0])).toEqual([2]);

    await confirmRemove(user);
    await waitFor(() => expect(onCountChange.mock.calls.at(-1)?.arguments[0]).toBe(1));
  });

  it("draws the link input and dropzone into the box the page gives it", async () => {
    const user = userEvent.setup();
    const box = document.createElement("div");
    document.body.append(box);

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} addTarget={box} />,
    );

    expect(box.querySelector('input[type="file"]')).not.toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    // Still the field's own: a link added there lands among its cards.
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/a.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));
    expect(
      await screen.findByRole("button", { name: "Remove https://example.com/a.jpg" }),
    ).toBeInTheDocument();
    box.remove();
  });

  it("draws nothing while the page's box is not there yet", async () => {
    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} addTarget={null} />,
    );
    await settle();

    expect(screen.queryByRole("textbox", { name: /link/i })).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("hides the link input and dropzone when told to, still showing the cards", async () => {
    twoLinks();

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} showAdd={false} />,
    );

    expect(
      await screen.findByRole("button", { name: "Tags for https://example.com/new.jpg" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /link/i })).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("offers no Cover on a create form, where there is no object to be the cover of", async () => {
    const user = userEvent.setup();

    renderWithProviders(<AttachmentListField kind="STORY" idExternal={null} />);
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/a.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByRole("button", { name: /^remove /i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^cover/i })).not.toBeInTheDocument();
  });

  it("adds a typed URL as an attachment and reports its id", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/a.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));

    await waitFor(() => expect(onChange.mock.callCount()).toBeGreaterThan(0));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "STORY_SCENE",
      idExternal: SCENE_ID,
      url: "https://example.com/a.jpg",
    });
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([1]);
    expect(await screen.findByRole("img")).toHaveAttribute("src", "https://example.com/a.jpg");
  });

  it("uploads an accepted file: creates an UPLOADING row, uploads, then marks it ready", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();
    const pending = deferred<{ url: string }>();
    upload.mock.mockImplementation(() => pending.promise);

    const { container } = renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );
    await user.upload(fileInput(container), imageFile("cat.jpg"));

    await waitFor(() => expect(sa_createAttachment.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "STORY_SCENE",
      idExternal: SCENE_ID,
      fileName: "cat.jpg",
      contentType: "image/jpeg",
    });
    expect(await screen.findByText(/uploading/i)).toBeInTheDocument();
    expect(upload.mock.calls[0].arguments[0]).toBe("uploads/u1/cat.jpg");

    pending.resolve({ url: URL_A });

    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    // A picture has no first page to draw, so no preview goes with it.
    expect(sa_markAttachmentReady.mock.calls[0].arguments).toEqual([1, URL_A, null]);
    expect(await screen.findByRole("img")).toHaveAttribute("src", URL_A);
  });

  it("shows an upload the server made the element's cover as the cover", async () => {
    const user = userEvent.setup();
    sa_markAttachmentReady.mock.mockImplementation(async () => ({ isCover: true }));

    const { container } = renderWithProviders(
      <AttachmentListField kind="ELEMENT" idExternal={5} value={[]} onChange={() => {}} />,
    );
    await user.upload(fileInput(container), imageFile("cat.jpg"));
    expect(await screen.findByRole("button", { name: "Cover cat.jpg" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows a link the server made the element's cover as the cover", async () => {
    const user = userEvent.setup();
    sa_createAttachment.mock.mockImplementation(async () => ({
      idAttachment: nextId++,
      status: "READY",
      isCover: true,
    }));
    renderWithProviders(
      <AttachmentListField kind="ELEMENT" idExternal={5} value={[]} onChange={() => {}} />,
    );
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/b.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));
    expect(
      await screen.findByRole("button", { name: "Cover https://example.com/b.jpg" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("toasts a failed upload and deletes its row, leaving the other attachments untouched", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();
    upload.mock.mockImplementation(async () => ({ url: URL_A }));

    const { container } = renderWithProviders(
      <>
        <AttachmentListField
          kind="STORY_SCENE"
          idExternal={SCENE_ID}
          value={[]}
          onChange={onChange}
        />
        <Toaster />
      </>,
    );
    await user.upload(fileInput(container), imageFile("good.jpg"));
    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));

    upload.mock.mockImplementation(async () => {
      throw new Error("network");
    });
    await user.upload(fileInput(container), imageFile("bad.jpg"));

    expect(await screen.findByText("bad.jpg could not be uploaded.")).toBeInTheDocument();
    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));
    expect(sa_deleteAttachment.mock.calls[0].arguments[0]).toBe(2);
    expect(sa_markAttachmentError.mock.callCount()).toBe(0);

    // The failed row is gone and the first, successful attachment is intact.
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("img")).toHaveAttribute("src", URL_A);
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([1]);
  });

  it("lets the same file be picked again after its upload failed", async () => {
    const user = userEvent.setup();
    upload.mock.mockImplementation(async () => {
      throw new Error("network");
    });

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} value={[]} />,
    );
    const file = imageFile("cat.jpg");
    await user.upload(fileInput(container), file);
    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));

    upload.mock.mockImplementation(async () => ({ url: URL_A }));
    await user.upload(fileInput(container), file);
    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.callCount()).toBe(2);
  });

  it("keeps a failed upload as an error row when its delete is refused", async () => {
    const user = userEvent.setup();
    upload.mock.mockImplementation(async () => {
      throw new Error("network");
    });
    sa_deleteAttachment.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    const { container } = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} value={[]} />,
    );
    await user.upload(fileInput(container), imageFile("bad.jpg"));

    expect(await screen.findByText(/could not be uploaded/i)).toBeInTheDocument();
    expect(sa_markAttachmentError.mock.calls[0].arguments[0]).toBe(1);
    expect(screen.getByRole("button", { name: /^remove /i })).toBeInTheDocument();
  });

  it("renders a Retry button on an ERROR row that calls sa_retryAttachment and re-uploads", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();
    upload.mock.mockImplementation(async () => {
      throw new Error("network");
    });
    // A failed upload's row is deleted; it stays, as ERROR with Retry, only
    // when that delete is refused.
    sa_deleteAttachment.mock.mockImplementation(async () => {
      throw new Error("refused");
    });

    const { container } = renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );
    await user.upload(fileInput(container), imageFile("cat.jpg"));
    const retryButton = await screen.findByRole("button", { name: /retry/i });

    upload.mock.mockImplementation(async () => ({ url: URL_A }));
    await user.click(retryButton);

    await waitFor(() => expect(sa_retryAttachment.mock.callCount()).toBe(1));
    expect(sa_retryAttachment.mock.calls[0].arguments[0]).toBe(1);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("img")).toHaveAttribute("src", URL_A);
  });

  it("warns that the fog and pen marks drawn on a picture go with it, and confirms that", async () => {
    const user = userEvent.setup();
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 9,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: "https://example.com/map.jpg",
        isUploaded: false,
        fileName: null,
        isCover: false,
        tags: [],
        drawing: { isActive: false },
      },
    ]);

    renderWithProviders(<AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />);
    await user.click(
      await screen.findByRole("button", { name: "Remove https://example.com/map.jpg" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Remove this attachment?" });
    expect(dialog).toHaveTextContent(/fog and pen marks drawn on it go with it/i);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));
    expect(sa_deleteAttachment.mock.calls[0].arguments).toEqual([9, { dropDrawing: true }]);
  });

  it("shows an annotated picture as the players see it, its link still the file's", async () => {
    const raw = "https://abc.public.blob.vercel-storage.com/uploads/u/map.png";
    const copy = "https://abc.public.blob.vercel-storage.com/annotations/11/copy.webp";
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 11,
        kind: "STORY",
        idExternal: SCENE_ID,
        status: "READY",
        url: raw,
        isUploaded: true,
        fileName: "map.png",
        isCover: false,
        tags: [],
        drawing: { isActive: true },
        shownUrl: copy,
      },
    ]);
    renderWithProviders(<AttachmentListField kind="STORY" idExternal={SCENE_ID} canAnnotate />);
    const card = await screen.findByRole("listitem");
    expect(within(card).getByRole("img", { name: "map.png" })).toHaveAttribute("src", copy);
    expect(within(card).getByRole("link", { name: "Open map.png in a new tab" })).toHaveAttribute(
      "href",
      raw,
    );
  });

  it("draws a story's audio file as a music mark that opens it, with no cover or drawing controls, and the resource boxes any file has", async () => {
    const url = "https://abc.public.blob.vercel-storage.com/uploads/u/rain.mp3";
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 13,
        kind: "STORY",
        idExternal: SCENE_ID,
        status: "READY",
        url,
        isUploaded: true,
        fileName: "rain.mp3",
        contentType: "audio/mpeg",
        isCover: false,
        tags: [],
      },
    ]);
    renderWithProviders(<AttachmentListField kind="STORY" idExternal={SCENE_ID} canAnnotate />);
    const card = await screen.findByRole("listitem");
    expect(await within(card).findByRole("link", { name: "Open rain.mp3" })).toHaveAttribute(
      "href",
      url,
    );
    expect(within(card).queryByRole("img")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Cover rain.mp3" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Annotate for players" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Open annotator" })).toBeNull();
    // Its resource boxes, its tags and its removal are any file's.
    expect(
      within(card).getByRole("checkbox", { name: "Story resource, rain.mp3" }),
    ).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Tags for rain.mp3" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Remove rain.mp3" })).toBeInTheDocument();
  });

  it("takes an audio file into the story's own attachments, and none where only pictures go", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const audioUrl = "https://abc123.public.blob.vercel-storage.com/uploads/u1/rain.mp3";
    upload.mock.mockImplementation(async () => ({ url: audioUrl }));
    const scene = renderWithProviders(
      <AttachmentListField kind="STORY_SCENE" idExternal={SCENE_ID} />,
    );
    const rain = () => new File(["ID3"], "rain.mp3", { type: "audio/mpeg" });
    await user.upload(fileInput(scene.container), rain());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(sa_createAttachment.mock.callCount()).toBe(0);
    scene.unmount();

    const story = renderWithProviders(<AttachmentListField kind="STORY" idExternal={SCENE_ID} />);
    // Up to the audio limit, past a picture's.
    const long = new File([new Uint8Array(11 * 1024 * 1024)], "storm.mp3", { type: "audio/mpeg" });
    await user.upload(fileInput(story.container), long);
    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "STORY",
      fileName: "storm.mp3",
      contentType: "audio/mpeg",
    });
  });

  it("offers an uploaded picture's annotation controls where the field is asked to", async () => {
    const user = userEvent.setup();
    sa_setAnnotated.mock.resetCalls();
    const row = (idAttachment: number, isUploaded: boolean, url: string) => ({
      idAttachment,
      kind: "STORY",
      idExternal: SCENE_ID,
      status: "READY",
      url,
      isUploaded,
      fileName: null,
      isCover: false,
      tags: [],
    });
    sa_listAttachments.mock.mockImplementation(async () => [
      row(11, true, "https://abc.public.blob.vercel-storage.com/uploads/u/map.png"),
      row(12, false, "https://example.com/typed.png"),
    ]);

    renderWithProviders(<AttachmentListField kind="STORY" idExternal={SCENE_ID} canAnnotate />);
    const cards = await screen.findAllByRole("listitem");
    // A typed link is fetched by no server, so it is not drawn on.
    expect(within(cards[1]).queryByRole("button", { name: "Annotate for players" })).toBeNull();
    const toggle = within(cards[0]).getByRole("button", { name: "Annotate for players" });

    await user.click(toggle);
    expect(sa_setAnnotated.mock.calls[0].arguments).toEqual([11, true]);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(within(cards[0]).getByRole("button", { name: "Open annotator" })).toBeInTheDocument();
  });

  it("removes an attachment via sa_deleteAttachment and drops its id from the value", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/a.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));
    await waitFor(() => expect(onChange.mock.callCount()).toBeGreaterThan(0));

    await confirmRemove(user);

    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));
    expect(sa_deleteAttachment.mock.calls[0].arguments[0]).toBe(1);
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([]);
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("puts each new attachment at the front, as the list runs newest first", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();

    const { container } = renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );

    await user.type(
      screen.getByRole("textbox", { name: /link/i }),
      "https://example.com/first.jpg",
    );
    await user.click(screen.getByRole("button", { name: /add link/i }));
    await waitFor(() => expect(sa_createAttachment.mock.callCount()).toBe(1));

    await user.upload(fileInput(container), imageFile("second.jpg"));
    await waitFor(() => expect(sa_createAttachment.mock.callCount()).toBe(2));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("second.jpg");
    expect(items[1]).toHaveTextContent("first.jpg");
  });

  it("collects ids without claiming when idExternal is null (a create form)", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={null} value={[]} onChange={onChange} />,
    );
    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/a.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));

    await waitFor(() => expect(onChange.mock.callCount()).toBeGreaterThan(0));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({ idExternal: null });
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([1]);
    // AttachmentListField does not import sa_claimAttachments at all -- there
    // is nothing here that could call it, on a create form or otherwise.
  });

  // A remount (e.g. reopening the edit form) has only `value` to go on, and
  // commit() fires onChange on every transition including UPLOADING->ERROR,
  // so `value` can legitimately name an id that is actually errored. That id
  // must not rehydrate as a plain, healthy attachment: the failure has to
  // stay visible, not disappear.
  it("hydrates real statuses from the server, keeping an ERROR row visibly errored", async () => {
    sa_listAttachments.mock.mockImplementation(async () => [
      {
        idAttachment: 7,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "ERROR",
        url: null,
        isUploaded: true,
        fileName: "broken.jpg",
        isCover: false,
        tags: [],
      },
    ]);
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[7]}
        onChange={onChange}
      />,
    );

    await waitFor(() => expect(sa_listAttachments.mock.callCount()).toBe(1));
    expect(sa_listAttachments.mock.calls[0].arguments).toEqual(["STORY_SCENE", SCENE_ID]);
    expect(await screen.findByText(/could not be uploaded/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("does not call sa_listAttachments on a create form (idExternal null)", async () => {
    renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={null} value={[]} onChange={() => {}} />,
    );

    // Give any stray effect a turn to run before asserting its absence.
    await pause(0);
    expect(sa_listAttachments.mock.callCount()).toBe(0);
  });

  // sa_listAttachments calls requireUser() and runs a db.select, either of
  // which can reject. Left unhandled, the field would sit there permanently
  // empty with nothing to say why -- indistinguishable from "this story has
  // no pictures", which invites the user to re-upload everything that is
  // really still there.
  it("shows an inline error on a failed load, and Try Again recovers", async () => {
    const user = userEvent.setup();
    let calls = 0;
    sa_listAttachments.mock.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) throw new Error("db down");
      return [
        {
          idAttachment: 9,
          kind: "STORY_SCENE",
          idExternal: SCENE_ID,
          status: "READY",
          url: "https://example.com/ok.jpg",
          isUploaded: false,
          fileName: null,
          isCover: false,
          tags: [],
        },
      ];
    });

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={() => {}}
      />,
    );

    expect(await screen.findByText(/could not load/i)).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.queryByText(/could not load/i)).not.toBeInTheDocument();
  });

  // The fetch this field starts on mount is not the only writer of rows:
  // a link typed or a file picked while that request is still in flight
  // must survive the response landing, not be erased by it -- the server
  // query ran before that attachment existed, so it can never be in the
  // response.
  it("keeps a row added locally while the initial load is still pending", async () => {
    const user = userEvent.setup();
    const pending = deferred<
      Array<{
        idAttachment: number;
        kind: string;
        idExternal: number | null;
        status: string;
        url: string | null;
        isUploaded: boolean;
        fileName: string | null;
        isCover: boolean;
        tags: string[];
      }>
    >();
    sa_listAttachments.mock.mockImplementation(() => pending.promise);
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );

    await user.type(
      screen.getByRole("textbox", { name: /link/i }),
      "https://example.com/added.jpg",
    );
    await user.click(screen.getByRole("button", { name: /add link/i }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));

    pending.resolve([
      {
        idAttachment: 55,
        kind: "STORY_SCENE",
        idExternal: SCENE_ID,
        status: "READY",
        url: "https://example.com/existing.jpg",
        isUploaded: false,
        fileName: null,
        isCover: false,
        tags: [],
      },
    ]);

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    const items = screen.getAllByRole("listitem");
    // The row added during the load is the newer one, so it leads.
    expect(items[0]).toHaveTextContent("added.jpg");
    expect(items[1]).toHaveTextContent("existing.jpg");
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([1, 55]);
  });

  // handleRemove's commit() and its sa_deleteAttachment call are two
  // separate round trips. A list fetch's SELECT can land in between and
  // still see the row -- without removedIds, the merge would treat that as
  // a legitimate server row and bring it back, reporting the resurrected id
  // to the parent as if the removal never happened.
  it("does not resurrect a row removed while a list fetch is still pending", async () => {
    const user = userEvent.setup();
    const pending = deferred<
      Array<{
        idAttachment: number;
        kind: string;
        idExternal: number | null;
        status: string;
        url: string | null;
        isUploaded: boolean;
        fileName: string | null;
        isCover: boolean;
        tags: string[];
      }>
    >();
    sa_listAttachments.mock.mockImplementation(() => pending.promise);
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={onChange}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /link/i }), "https://example.com/gone.jpg");
    await user.click(screen.getByRole("button", { name: /add link/i }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));

    await confirmRemove(user);
    await waitFor(() => expect(screen.queryByRole("listitem")).not.toBeInTheDocument());

    // Simulates the fetch's SELECT having run before the DELETE committed:
    // the server still reports the row this test just asked to remove.
    // Wrapped in act() (rather than an unwrapped tick) because the merge
    // this triggers happens as a microtask completely off any DOM event
    // React Testing Library would otherwise wrap for us.
    await act(async () => {
      pending.resolve([
        {
          idAttachment: 1,
          kind: "STORY_SCENE",
          idExternal: SCENE_ID,
          status: "READY",
          url: "https://example.com/gone.jpg",
          isUploaded: false,
          fileName: null,
          isCover: false,
          tags: [],
        },
      ]);
      await pending.promise;
    });

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(onChange.mock.calls.at(-1)?.arguments[0]).toEqual([]);
  });

  // Two rapid clicks on Try Again must not start overlapping merges, where
  // the later-resolving one could win even if it read rowsRef from a staler
  // snapshot than the earlier one's.
  it("disables Try Again while a retry load is in flight, and does not double-fetch", async () => {
    const user = userEvent.setup();
    sa_listAttachments.mock.mockImplementation(async () => {
      throw new Error("db down");
    });

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={() => {}}
      />,
    );
    await screen.findByText(/could not load/i);

    const pending = deferred<
      Array<{
        idAttachment: number;
        kind: string;
        idExternal: number | null;
        status: string;
        url: string | null;
        isUploaded: boolean;
        fileName: string | null;
        isCover: boolean;
        tags: string[];
      }>
    >();
    sa_listAttachments.mock.mockImplementation(() => pending.promise);

    const retryButton = screen.getByRole("button", { name: /try again/i });
    await user.click(retryButton);
    await waitFor(() => expect(retryButton).toHaveAttribute("aria-disabled", "true"));

    // A second click while the first load is still in flight must not
    // start an overlapping fetch.
    await user.click(retryButton);
    expect(sa_listAttachments.mock.callCount()).toBe(2);

    // Resolving lets the guarded load complete and succeed, which clears
    // loadError -- taking the whole Try Again row, button included, with
    // it. That disappearance is itself the proof the guard did not leave
    // the field stuck mid-load.
    pending.resolve([]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument(),
    );
  });

  // The one case `value` has a real job: a create form (idExternal null) has
  // no sa_listAttachments to recover its rows from on a remount, so `value`
  // -- the form's own surviving record of ids -- seeds bare rows instead.
  // They render as neither ready nor errored, since this field genuinely
  // does not know which they are.
  it("seeds bare rows from value on a create-form remount, with no thumbnail or Retry", () => {
    renderWithProviders(
      <AttachmentListField kind="STORY" idExternal={null} value={[5]} onChange={() => {}} />,
    );

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("Attachment 5");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^remove /i })).toBeInTheDocument();
  });

  // There was once a cap of twenty rows here. The 20 existing rows are
  // seeded via `value` on a null-idExternal mount (synchronous, no network)
  // purely to get past that number without 20 real interactions; the
  // seeding path itself is exercised by the test above.
  it("takes a twenty-first link: a holder has no ceiling", async () => {
    const user = userEvent.setup();
    const existingIds = Array.from({ length: 20 }, (_, i) => i + 1);
    const onChange = mock.fn<(ids: number[]) => void>();

    renderWithProviders(
      <AttachmentListField
        kind="STORY"
        idExternal={null}
        value={existingIds}
        onChange={onChange}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(20);

    await user.type(
      screen.getByRole("textbox", { name: /link/i }),
      "https://example.com/twenty-first.jpg",
    );
    await user.click(screen.getByRole("button", { name: /add link/i }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(21));
    expect(sa_createAttachment.mock.callCount()).toBe(1);
    expect(screen.queryByText(/at most/i)).not.toBeInTheDocument();
  });

  // attachmentUrlSchema's own "Please enter a valid URL." is the one and
  // only message for this: sa_createAttachment runs the identical schema
  // server-side and would throw the same wording, but checking it here
  // first means the field never depends on that thrown message surviving
  // the server action boundary, and there is only one string to keep in
  // sync rather than two that can drift apart.
  it("shows attachmentUrlSchema's own message for a non-http(s) link, without calling the server", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <AttachmentListField
        kind="STORY_SCENE"
        idExternal={SCENE_ID}
        value={[]}
        onChange={() => {}}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /link/i }), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByText("Please enter a valid URL.")).toBeInTheDocument();
    expect(sa_createAttachment.mock.callCount()).toBe(0);
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });
});
