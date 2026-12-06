// @vercel/blob/client is patched on its require-cached module rather than
// through mock.module, as attachment-list-field.test.tsx explains.
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { createRequire } from "node:module";
import { fireEvent, screen, waitFor } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";

const requireHere = createRequire(__filename);

const SCENE_ID = 15;
const URL_A = "https://abc123.public.blob.vercel-storage.com/uploads/u1/moor-1111.jpg";

const upload = mock.fn(async (_path: string, _file: File, _options: unknown) => ({ url: URL_A }));
let originalUpload: unknown;

const sa_createAttachment = mock.fn(async (_input: Record<string, unknown>) => ({
  idAttachment: 9,
  status: "UPLOADING",
  isCover: false,
}));
const sa_markAttachmentReady = mock.fn(async (_id: number, _url: string) => ({ isCover: false }));
const sa_deleteAttachment = mock.fn(async (_id: number) => {});
const sa_setAttachmentCover = mock.fn(
  async (_kind: string, _idExternal: number, _id: number, _isCover: boolean) => {},
);
const onCover = mock.fn((_url: string) => {});
const onPicturesChange = mock.fn(() => {});

let SceneCoverDrop: typeof import("./scene-cover-drop").SceneCoverDrop;

const picture = (name = "moor.jpg") => new File(["bytes"], name, { type: "image/jpeg" });
const files = (...dropped: File[]) => ({ dataTransfer: { types: ["Files"], files: dropped } });

describe("SceneCoverDrop", () => {
  before(async () => {
    const blobClient: { upload: unknown } = requireHere("@vercel/blob/client");
    originalUpload = blobClient.upload;
    blobClient.upload = upload;
    mock.module("@/components/uploads/actions", {
      namedExports: {
        sa_createAttachment,
        sa_markAttachmentReady,
        sa_deleteAttachment,
        sa_setAttachmentCover,
      },
    });
    mock.module("@/components/auth/user-provider", {
      namedExports: { useUser: () => ({ id: "u1" }) },
    });
    ({ SceneCoverDrop } = await import("./scene-cover-drop"));
  });

  after(() => {
    const blobClient: { upload: unknown } = requireHere("@vercel/blob/client");
    blobClient.upload = originalUpload;
  });

  beforeEach(() => {
    for (const fn of [
      upload,
      sa_createAttachment,
      sa_markAttachmentReady,
      sa_deleteAttachment,
      sa_setAttachmentCover,
      onCover,
      onPicturesChange,
    ]) {
      fn.mock.resetCalls();
    }
    upload.mock.mockImplementation(async () => ({ url: URL_A }));
  });

  function show(locked = false) {
    renderWithProviders(
      <SceneCoverDrop
        idStoryScene={SCENE_ID}
        locked={locked}
        onCover={onCover}
        onPicturesChange={onPicturesChange}
      >
        <p>Space</p>
        <p>Stack</p>
      </SceneCoverDrop>,
    );
    return { space: screen.getByText("Space"), stack: screen.getByText("Stack") };
  }

  it("says what a drop does while a file is over it, until the pointer leaves it", () => {
    const { space, stack } = show();
    fireEvent.dragEnter(space, files(picture()));
    expect(screen.getByTestId("scene-cover-drop")).toBeInTheDocument();
    // Crossing from one element inside it to another is no leaving.
    fireEvent.dragEnter(stack, files(picture()));
    fireEvent.dragLeave(space, files(picture()));
    expect(screen.getByTestId("scene-cover-drop")).toBeInTheDocument();
    fireEvent.dragLeave(stack, files(picture()));
    expect(screen.queryByTestId("scene-cover-drop")).toBeNull();
  });

  it("uploads a dropped picture to the scene and makes it the scene's cover", async () => {
    const { space } = show();
    fireEvent.dragEnter(space, files(picture()));
    // The browser would otherwise open the file in place of the page.
    expect(fireEvent.drop(space, files(picture()))).toBe(false);

    await waitFor(() => expect(onCover.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toEqual({
      kind: "STORY_SCENE",
      idExternal: SCENE_ID,
      fileName: "moor.jpg",
      contentType: "image/jpeg",
      byteSize: 5,
    });
    expect(upload.mock.calls[0].arguments[0]).toBe("uploads/u1/moor.jpg");
    expect(sa_markAttachmentReady.mock.calls[0].arguments).toEqual([9, URL_A]);
    expect(sa_setAttachmentCover.mock.calls[0].arguments).toEqual([
      "STORY_SCENE",
      SCENE_ID,
      9,
      true,
    ]);
    expect(onCover.mock.calls[0].arguments).toEqual([URL_A]);
    expect(onPicturesChange.mock.callCount()).toBe(1);
    await waitFor(() => expect(screen.queryByTestId("scene-cover-drop")).toBeNull());
  });

  it("takes the first picture of several, and nothing from a drop without one", async () => {
    const { space } = show();
    const notes = new File(["text"], "notes.txt", { type: "text/plain" });
    fireEvent.drop(space, files(notes, picture("first.png"), picture("second.png")));
    await waitFor(() => expect(onCover.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.callCount()).toBe(1);
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      fileName: "first.png",
    });

    fireEvent.drop(space, files(notes));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sa_createAttachment.mock.callCount()).toBe(1);
  });

  it("takes the row away again when the upload fails, making nothing the cover", async () => {
    upload.mock.mockImplementation(async () => {
      throw new Error("Network");
    });
    const { space } = show();
    fireEvent.drop(space, files(picture()));
    await waitFor(() => expect(sa_deleteAttachment.mock.callCount()).toBe(1));
    expect(sa_deleteAttachment.mock.calls[0].arguments).toEqual([9]);
    expect(sa_setAttachmentCover.mock.callCount()).toBe(0);
    expect(onCover.mock.callCount()).toBe(0);
  });

  it("takes no drop on a complete scene", async () => {
    const { space } = show(true);
    fireEvent.dragEnter(space, files(picture()));
    expect(screen.queryByTestId("scene-cover-drop")).toBeNull();
    expect(fireEvent.drop(space, files(picture()))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sa_createAttachment.mock.callCount()).toBe(0);
  });
});
