// Mocks @vercel/blob/client, ./actions and the user provider, per
// apps/web/docs/standards.md: "Mock modules in before, then import the
// component dynamically." upload() is patched on the require-cached module
// object for the reason attachment-list-field.test.tsx gives.
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { createRequire } from "node:module";
import { useState } from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { installFakeAudio } from "@/test/fake-audio";
import { ALLOWED_AUDIO_TYPES } from "@/lib/audio";
import { ALLOWED_IMAGE_TYPES } from "@/lib/image-uploads";
import type { Attachment } from "@/lib/attachments";

const requireHere = createRequire(__filename);

const STORY = 5;
const ELEMENT = 9;
const STORE = "https://abc123.public.blob.vercel-storage.com/uploads/u1";

const upload = mock.fn(async (path: string, _file: File, _options: unknown) => ({
  url: `https://abc123.public.blob.vercel-storage.com/${path}`,
}));
let originalUpload: unknown;

let nextId = 100;
const sa_createAttachment = mock.fn(
  async (_input: {
    kind: string;
    idExternal: number | null;
    fileName?: string;
    contentType?: string;
    byteSize?: number;
  }) => ({ idAttachment: nextId++, status: "UPLOADING", isCover: false }),
);
const sa_markAttachmentReady = mock.fn(async (_id: number, _url: string) => ({ isCover: false }));
const sa_markAttachmentError = mock.fn(async (_id: number) => {});
const sa_retryAttachment = mock.fn(async (_id: number) => {});
const sa_deleteAttachment = mock.fn(async (_id: number) => {});
const sa_listAttachments = mock.fn(
  async (_kind: string, _idExternal: number): Promise<Attachment[]> => [],
);
const sa_getElementAudio = mock.fn(
  async (
    _idElement: number,
  ): Promise<{ idAttachment: number; fileName: string | null; url: string | null } | null> => null,
);
const sa_setElementAudio = mock.fn(
  async (
    _idElement: number,
    _idAttachment: number | null,
  ): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }),
);

/** One of the story's attachments as sa_listAttachments lists it. */
function row(idAttachment: number, fileName: string, contentType: string, status = "READY") {
  return {
    idAttachment,
    idStory: STORY,
    kind: "STORY",
    idExternal: STORY,
    idAttachmentUse: null,
    status,
    url: status === "READY" ? `${STORE}/${fileName}` : null,
    isUploaded: true,
    fileName,
    contentType,
    isCover: false,
    tags: [],
    createdAt: null,
    updatedAt: null,
  } satisfies Attachment;
}

/** The file input FileUpload.HiddenInput renders; userEvent.upload needs the element. */
function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  return input as HTMLInputElement;
}

const audioFile = (name: string) => new File(["ID3"], name, { type: "audio/mpeg" });

type AudioFile = { idAttachment: number; fileName: string | null; url: string | null };

let ElementAudioField: typeof import("./element-audio-field").ElementAudioField;

/** A create form's hold on the field's file, as the element forms keep it. */
function CreateForm({ onChange }: { onChange: (file: AudioFile | null) => void }) {
  const [file, setFile] = useState<AudioFile | null>(null);
  return (
    <ElementAudioField
      idElement={null}
      idStory={STORY}
      value={file}
      onChange={(next) => {
        setFile(next);
        onChange(next);
      }}
    />
  );
}

const idsOf = (fn: { mock: { calls: { arguments: [AudioFile | null] }[] } }) =>
  fn.mock.calls.map((call) => call.arguments[0]?.idAttachment ?? null);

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
      sa_getElementAudio,
      sa_setElementAudio,
    },
  });
  mock.module("@/components/auth/user-provider", {
    namedExports: { useUser: () => ({ id: "u1" }) },
  });

  ({ ElementAudioField } = await import("./element-audio-field"));
});

after(() => {
  const blobClientModule: { upload: unknown } = requireHere("@vercel/blob/client");
  blobClientModule.upload = originalUpload;
});

describe("ElementAudioField", () => {
  beforeEach(() => {
    nextId = 100;
    for (const fn of [
      upload,
      sa_createAttachment,
      sa_markAttachmentReady,
      sa_markAttachmentError,
      sa_deleteAttachment,
      sa_listAttachments,
      sa_getElementAudio,
      sa_setElementAudio,
    ]) {
      fn.mock.resetCalls();
    }
    sa_listAttachments.mock.mockImplementation(async () => []);
    sa_getElementAudio.mock.mockImplementation(async () => null);
    sa_setElementAudio.mock.mockImplementation(async () => ({ ok: true }));
  });

  afterEach(clearToasts);

  it("takes audio alone, and uploads a new element's file to the story's pool for the form to give it", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn((_file: AudioFile | null) => {});
    const { container } = renderWithProviders(<CreateForm onChange={onChange} />);

    const input = fileInput(container);
    const accepted = input.accept.split(",");
    expect(accepted).toEqual(expect.arrayContaining([...ALLOWED_AUDIO_TYPES]));
    for (const picture of ALLOWED_IMAGE_TYPES) expect(accepted).not.toContain(picture);

    await user.upload(input, audioFile("rain.mp3"));

    await waitFor(() => expect(idsOf(onChange)).toEqual([100]));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "STORY",
      idExternal: STORY,
      fileName: "rain.mp3",
      contentType: "audio/mpeg",
    });
    expect(upload.mock.calls[0].arguments[0]).toBe("uploads/u1/rain.mp3");
    expect(sa_markAttachmentReady.mock.calls[0].arguments[0]).toBe(100);
    // Nothing is given to an element that is not made yet.
    expect(sa_setElementAudio.mock.callCount()).toBe(0);

    // Taken away again before the form is sent.
    await user.click(await screen.findByRole("button", { name: "Remove audio" }));
    expect(idsOf(onChange)).toEqual([100, null]);
    expect(await screen.findByRole("button", { name: "Upload audio" })).toBeInTheDocument();
  });

  it("uploads straight to an element that exists, and shows the file it then plays", async () => {
    const user = userEvent.setup();
    const onChanged = mock.fn((_file: AudioFile | null) => {});
    const { container } = renderWithProviders(
      <ElementAudioField idElement={ELEMENT} idStory={STORY} onChanged={onChanged} />,
    );
    await waitFor(() => expect(sa_getElementAudio.mock.callCount()).toBe(1));
    expect(sa_getElementAudio.mock.calls[0].arguments).toEqual([ELEMENT]);

    await user.upload(fileInput(container), audioFile("storm.mp3"));

    await waitFor(() => expect(sa_markAttachmentReady.mock.callCount()).toBe(1));
    expect(sa_createAttachment.mock.calls[0].arguments[0]).toMatchObject({
      kind: "ELEMENT",
      idExternal: ELEMENT,
      contentType: "audio/mpeg",
    });
    expect(
      within(await screen.findByRole("group", { name: "Audio file" })).getByText("storm.mp3"),
    ).toBeInTheDocument();
    // The table's pills are told the file the element now plays.
    expect(idsOf(onChanged)).toEqual([100]);
  });

  it("refuses a picture dropped on it, and makes no row for it", async () => {
    // applyAccept off, so the machine is what refuses the file, as the
    // browser's own picker does not hold to the accept list when dropped on.
    const user = userEvent.setup({ applyAccept: false });
    const { container } = renderWithProviders(<CreateForm onChange={() => {}} />);
    await user.upload(fileInput(container), new File(["png"], "map.png", { type: "image/png" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(sa_createAttachment.mock.callCount()).toBe(0);
  });

  it("offers only the story's finished audio files to choose from, and gives the element the one chosen", async () => {
    const user = userEvent.setup();
    sa_listAttachments.mock.mockImplementation(async () => [
      row(1, "map.png", "image/png"),
      row(2, "rules.pdf", "application/pdf"),
      row(3, "half.mp3", "audio/mpeg", "UPLOADING"),
      row(4, "wind.mp3", "audio/mpeg"),
      row(5, "waves.wav", "audio/wav"),
    ]);
    const onChanged = mock.fn((_file: AudioFile | null) => {});
    renderWithProviders(
      <ElementAudioField idElement={ELEMENT} idStory={STORY} onChanged={onChanged} />,
    );

    await user.click(await screen.findByRole("button", { name: "Choose from the story" }));
    const list = await screen.findByRole("list", { name: "The story's audio files" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Use wind.mp3", "Use waves.wav"]);
    expect(sa_listAttachments.mock.calls[0].arguments).toEqual(["STORY", STORY]);

    await user.click(within(list).getByRole("button", { name: "Use wind.mp3" }));
    await waitFor(() =>
      expect(sa_setElementAudio.mock.calls.map((call) => call.arguments)).toEqual([[ELEMENT, 4]]),
    );
    expect(
      within(screen.getByRole("group", { name: "Audio file" })).getByText("wind.mp3"),
    ).toBeInTheDocument();
    expect(onChanged.mock.calls.map((call) => call.arguments[0]?.url)).toEqual([
      `${STORE}/wind.mp3`,
    ]);
  });

  it("hands a new element's choice from the pool to the form", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn((_file: AudioFile | null) => {});
    sa_listAttachments.mock.mockImplementation(async () => [row(4, "wind.mp3", "audio/mpeg")]);
    renderWithProviders(<CreateForm onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Choose from the story" }));
    await user.click(await screen.findByRole("button", { name: "Use wind.mp3" }));
    expect(idsOf(onChange)).toEqual([4]);
    expect(sa_setElementAudio.mock.callCount()).toBe(0);
    expect(
      within(screen.getByRole("group", { name: "Audio file" })).getByText("wind.mp3"),
    ).toBeInTheDocument();
  });

  it("auditions the file here alone when asked, sending nothing, and offers no audition otherwise", async () => {
    const fakes = installFakeAudio();
    const url = `${STORE}/wind.mp3`;
    sa_getElementAudio.mock.mockImplementation(async () => ({
      idAttachment: 4,
      fileName: "wind.mp3",
      url,
    }));
    try {
      const user = userEvent.setup();
      const { unmount } = renderWithProviders(
        <ElementAudioField idElement={ELEMENT} idStory={STORY} audition />,
      );
      const field = await screen.findByRole("group", { name: "Audio file" });
      await user.click(await within(field).findByRole("button", { name: "Play" }));
      act(() => fakes.loadMetadata(30));
      expect(fakes.element(url).paused).toBe(false);
      await user.click(await within(field).findByRole("button", { name: "Pause" }));
      expect(fakes.element(url).paused).toBe(true);
      expect(sa_setElementAudio.mock.callCount()).toBe(0);
      unmount();

      renderWithProviders(<ElementAudioField idElement={ELEMENT} idStory={STORY} />);
      const plain = await screen.findByRole("group", { name: "Audio file" });
      await within(plain).findByText("wind.mp3");
      expect(within(plain).queryByRole("button", { name: "Play" })).toBeNull();
    } finally {
      fakes.restore();
    }
  });

  it("takes an element's file away once asked, leaving it in the story", async () => {
    const user = userEvent.setup();
    sa_getElementAudio.mock.mockImplementation(async () => ({
      idAttachment: 4,
      fileName: "wind.mp3",
      url: `${STORE}/wind.mp3`,
    }));
    const onChanged = mock.fn((_file: AudioFile | null) => {});
    renderWithProviders(
      <ElementAudioField idElement={ELEMENT} idStory={STORY} onChanged={onChanged} />,
    );

    await user.click(await screen.findByRole("button", { name: "Remove audio" }));
    const ask = await screen.findByRole("dialog");
    expect(sa_setElementAudio.mock.callCount()).toBe(0);
    await user.click(within(ask).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(sa_setElementAudio.mock.calls.map((call) => call.arguments)).toEqual([
        [ELEMENT, null],
      ]),
    );
    expect(await screen.findByRole("button", { name: "Upload audio" })).toBeInTheDocument();
    expect(sa_deleteAttachment.mock.callCount()).toBe(0);
    expect(idsOf(onChanged)).toEqual([null]);
  });
});
