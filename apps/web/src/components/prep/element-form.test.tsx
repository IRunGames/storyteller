import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { createRequire } from "node:module";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts } from "@/test/act";
import { Toaster } from "@/components/ui/toaster";
import type { ElementValues } from "@/lib/element-schemas";
import { mockNavigation, mockRouter } from "@/test/mocks";
import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";

type Result = { ok: true } | { ok: false; errors: Record<string, string> };

// The form imports both actions itself; mocked so it renders without a
// database, and so each test can see which one it called and with what.
const sa_createElement = mock.fn<(idStory: number, values: ElementValues) => Promise<Result>>(
  async () => ({ ok: true }),
);
const sa_updateElement = mock.fn<(idElement: number, values: ElementValues) => Promise<Result>>(
  async () => ({ ok: false, errors: {} }),
);

const sa_deleteElement = mock.fn<
  (idElement: number) => Promise<{ ok: true; idStory: number } | { ok: false; error: string }>
>(async () => ({ ok: true, idStory: -15 }));
const push = mock.fn((_href: string) => {});

// The Audio element's file field reads the story's pool and the element's
// file, and gives an element its file, through the uploads' actions.
const poolFile = {
  idAttachment: 41,
  idStory: -15,
  kind: "STORY",
  idExternal: -15,
  idAttachmentUse: null,
  status: "READY",
  url: "https://x.test/Wind.mp3",
  isUploaded: true,
  fileName: "Wind.mp3",
  contentType: "audio/mpeg",
  isCover: false,
  tags: [],
  createdAt: null,
  updatedAt: null,
};
const sa_listAttachments = mock.fn(async (_kind: string, _id: number) => [poolFile]);
const sa_getElementAudio = mock.fn(async (_idElement: number) => null);
const sa_setElementAudio = mock.fn(async (_idElement: number, _idAttachment: number | null) => ({
  ok: true as const,
}));
// An upload from the field: its row, then the bytes, then the row marked ready.
const sa_createAttachment = mock.fn(async (_input: unknown) => ({
  idAttachment: 77,
  status: "UPLOADING",
  isCover: false,
}));
const sa_markAttachmentReady = mock.fn(async (_id: number, _url: string) => ({ isCover: false }));
// upload() is patched on the require-cached module for the reason
// attachment-list-field.test.tsx gives; each test that uploads says when it lands.
const requireHere = createRequire(__filename);
const upload = mock.fn(async (path: string, _file: File, _options: unknown) => ({
  url: `https://abc123.public.blob.vercel-storage.com/${path}`,
}));
let originalUpload: unknown;

let ElementForm: typeof import("./element-form").ElementForm;
// The audio field auditions the file it shows through a player of its own,
// which jsdom has no audio for.
let fakeAudio: InstalledFakeAudio;

describe("ElementForm", () => {
  before(async () => {
    fakeAudio = installFakeAudio();
    const blobClientModule: { upload: unknown } = requireHere("@vercel/blob/client");
    originalUpload = blobClientModule.upload;
    blobClientModule.upload = upload;
    mock.module("@/components/prep/actions", {
      namedExports: { sa_createElement, sa_updateElement, sa_deleteElement },
    });
    mock.module("@/components/uploads/actions", {
      namedExports: {
        sa_listAttachments,
        sa_getElementAudio,
        sa_setElementAudio,
        sa_createAttachment,
        sa_markAttachmentReady,
        sa_markAttachmentError: mock.fn(async () => {}),
        sa_retryAttachment: mock.fn(async () => {}),
        sa_deleteAttachment: mock.fn(async () => {}),
      },
    });
    mock.module("@/components/auth/user-provider", {
      namedExports: { useUser: () => ({ id: "u1" }) },
    });
    // Delete goes back to the board once the element is gone.
    mockNavigation({ router: { ...mockRouter(), push } });
    ({ ElementForm } = await import("./element-form"));
  });

  after(() => {
    const blobClientModule: { upload: unknown } = requireHere("@vercel/blob/client");
    blobClientModule.upload = originalUpload;
    fakeAudio.restore();
  });

  beforeEach(() => {
    sa_createElement.mock.resetCalls();
    sa_createElement.mock.mockImplementation(async () => ({ ok: true }));
    sa_updateElement.mock.resetCalls();
    sa_deleteElement.mock.resetCalls();
    sa_getElementAudio.mock.resetCalls();
    sa_setElementAudio.mock.resetCalls();
    push.mock.resetCalls();
  });

  const editing = {
    idElement: 7,
    values: {
      kind: "PERSON" as const,
      name: "Glenys",
      initialName: "",
      title: "",
      description: "",
      notes: "",
      privateNotes: "",
      url: "",
      urlText: "",
      audioMode: null,
    },
  };

  it("deletes an element once asked, and goes back to the board", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <ElementForm idStory={-15} element={editing} />
        <Toaster />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Delete element" }));
    const ask = await screen.findByRole("dialog", { name: "Delete Glenys?" });
    expect(ask).toHaveTextContent("from every scene it is in");
    expect(ask).toHaveTextContent("cannot be undone");
    expect(sa_deleteElement.mock.callCount()).toBe(0);
    await user.click(within(ask).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(push.mock.calls[0]?.arguments).toEqual(["/stories/-15/library"]));
    expect(sa_deleteElement.mock.calls[0].arguments).toEqual([7]);
    expect(await screen.findByText("Glenys has been deleted.")).toBeInTheDocument();
    clearToasts();
  });

  it("keeps the element when the question is cancelled, and says a refusal in place", async () => {
    sa_deleteElement.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "That element is not one of your story's.",
    }));
    const user = userEvent.setup();
    renderWithProviders(<ElementForm idStory={-15} element={editing} />);

    await user.click(screen.getByRole("button", { name: "Delete element" }));
    let ask = await screen.findByRole("dialog", { name: "Delete Glenys?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sa_deleteElement.mock.callCount()).toBe(0);

    await user.click(screen.getByRole("button", { name: "Delete element" }));
    ask = await screen.findByRole("dialog", { name: "Delete Glenys?" });
    await user.click(within(ask).getByRole("button", { name: "Delete" }));
    expect(await within(ask).findByRole("alert")).toHaveTextContent(
      "That element is not one of your story's.",
    );
    expect(push.mock.callCount()).toBe(0);
  });

  it("puts the trashcan by the heading, and Cancel then Save on the last line", () => {
    renderWithProviders(<ElementForm idStory={-15} element={editing} />);

    const heading = screen.getByRole("heading", { name: "Edit element" });
    const trashcan = screen.getByRole("button", { name: "Delete element" });
    expect(heading.parentElement).toContainElement(trashcan);
    // The icon alone; its name is its label and tooltip.
    expect(trashcan.textContent).toBe("");

    const cancel = screen.getByRole("link", { name: "Cancel" });
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(cancel.parentElement).toBe(save.parentElement);
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers no Delete on a new element", () => {
    renderWithProviders(<ElementForm idStory={-15} kind="PLACE" />);
    expect(screen.queryByRole("button", { name: "Delete element" })).not.toBeInTheDocument();
  });

  it("starts a new element as the kind of the column it was opened from", () => {
    renderWithProviders(<ElementForm idStory={-15} kind="PLACE" />);
    expect(screen.getByRole("combobox", { name: /Kind/ })).toHaveValue("PLACE");
  });

  it("offers every kind, in the board's order", () => {
    renderWithProviders(<ElementForm idStory={-15} kind="PLACE" />);
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Person", "Place", "Thing", "Other", "Ephemera", "Audio"]);
  });

  it("refuses to submit without a name and does not call the action", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ElementForm idStory={-15} kind="PERSON" />);

    await user.click(screen.getByRole("button", { name: "Create element" }));
    expect(await screen.findByText("Please give the element a name.")).toBeInTheDocument();
    expect(sa_createElement.mock.callCount()).toBe(0);
  });

  it("creates the element as whatever kind the dropdown ends on, and says which", async () => {
    const user = userEvent.setup();
    const created: string[] = [];
    renderWithProviders(
      <ElementForm idStory={-15} kind="PERSON" onCreated={(kind) => created.push(kind)} />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: /Kind/ }), "Thing");
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "The silver blade");
    await user.type(screen.getByRole("textbox", { name: /^Notes/ }), "Glenys carries it.");
    await user.type(screen.getByRole("textbox", { name: /^Private notes/ }), "It is a forgery.");
    await user.click(screen.getByRole("button", { name: "Create element" }));

    await waitFor(() => expect(sa_createElement.mock.callCount()).toBe(1));
    expect(sa_createElement.mock.calls[0].arguments).toEqual([
      -15,
      {
        kind: "THING",
        name: "The silver blade",
        initialName: "",
        title: "",
        description: "",
        notes: "Glenys carries it.",
        privateNotes: "It is a forgery.",
        url: "",
        urlText: "",
        // Only an Audio element plays; any other kind has no mode.
        audioMode: null,
      },
    ]);
    expect(created).toEqual(["THING"]);
  });

  it("asks a new Audio element how it plays, and sends that with the file chosen for it", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ElementForm idStory={-15} kind="PLACE" />);
    expect(screen.queryByRole("radiogroup", { name: "Plays as" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Audio file" })).toBeNull();

    await user.selectOptions(screen.getByRole("combobox", { name: /Kind/ }), "Audio");
    const playsAs = screen.getByRole("radiogroup", { name: "Plays as" });
    expect(within(playsAs).getByRole("radio", { name: "Effect" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(within(playsAs).getByRole("radio", { name: "Background" }));
    await user.click(screen.getByRole("button", { name: "Choose from the story" }));
    await user.click(await screen.findByRole("button", { name: "Use Wind.mp3" }));
    // Nothing is given to an element not made yet.
    expect(sa_setElementAudio.mock.callCount()).toBe(0);
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Wind");
    await user.click(screen.getByRole("button", { name: "Create element" }));

    await waitFor(() => expect(sa_createElement.mock.callCount()).toBe(1));
    expect(sa_createElement.mock.calls[0].arguments[1]).toMatchObject({
      kind: "AUDIO",
      name: "Wind",
      audioMode: "BACKGROUND",
      idAudioAttachment: 41,
    });
  });

  it("holds Create element while the audio file is going up, and sends the file once it has landed", async () => {
    let land!: () => void;
    upload.mock.mockImplementationOnce(
      (path: string) =>
        new Promise((resolve) => {
          land = () => resolve({ url: `https://abc123.public.blob.vercel-storage.com/${path}` });
        }),
    );
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ElementForm idStory={-15} kind="AUDIO" />);
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Gale");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["ID3"], "gale.mp3", { type: "audio/mpeg" }));

    const create = screen.getByRole("button", { name: "Create element" });
    await waitFor(() => expect(create).toHaveAttribute("aria-disabled", "true"));
    expect(create).toHaveAccessibleDescription();
    await user.click(create);
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "{Enter}");
    expect(sa_createElement.mock.callCount()).toBe(0);

    await act(async () => land());
    await waitFor(() => expect(create).not.toHaveAttribute("aria-disabled"));
    await user.click(create);
    await waitFor(() => expect(sa_createElement.mock.callCount()).toBe(1));
    expect(sa_createElement.mock.calls[0].arguments[1]).toMatchObject({
      kind: "AUDIO",
      name: "Gale",
      idAudioAttachment: 77,
    });
  });

  it("sends no file and no mode once the kind is changed away from Audio", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ElementForm idStory={-15} kind="AUDIO" />);
    await user.click(screen.getByRole("button", { name: "Choose from the story" }));
    await user.click(await screen.findByRole("button", { name: "Use Wind.mp3" }));
    await user.selectOptions(screen.getByRole("combobox", { name: /Kind/ }), "Thing");
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Not a sound");
    await user.click(screen.getByRole("button", { name: "Create element" }));

    await waitFor(() => expect(sa_createElement.mock.callCount()).toBe(1));
    const posted = sa_createElement.mock.calls[0].arguments[1];
    expect(posted).toMatchObject({ kind: "THING", audioMode: null });
    expect(posted).not.toHaveProperty("idAudioAttachment");
  });

  it("gives an Audio element its file at once on its edit page, and only once it is saved as Audio", async () => {
    const audio = { ...editing, values: { ...editing.values, kind: "AUDIO" as const } };
    const { unmount } = renderWithProviders(
      <ElementForm
        idStory={-15}
        element={{ ...audio, values: { ...audio.values, audioMode: "EFFECT" } }}
      />,
    );
    const field = await screen.findByRole("group", { name: "Audio file" });
    await waitFor(() => expect(sa_getElementAudio.mock.calls[0]?.arguments).toEqual([7]));
    expect(within(field).getByRole("button", { name: "Upload audio" })).toBeInTheDocument();
    unmount();

    // A person switched to Audio is asked how it plays, but has no element
    // of the Audio kind to give a file to until it is saved.
    const user = userEvent.setup();
    renderWithProviders(<ElementForm idStory={-15} element={editing} />);
    await user.selectOptions(screen.getByRole("combobox", { name: /Kind/ }), "Audio");
    expect(screen.getByRole("radiogroup", { name: "Plays as" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Audio file" })).toBeNull();
  });

  it("starts from the element's values when editing, and saves through the update action", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ElementForm
        idStory={-15}
        element={{
          idElement: 9,
          values: {
            kind: "PERSON",
            name: "Aldric",
            initialName: "The stranger",
            title: "Magistrate",
            description: "",
            notes: "",
            privateNotes: "",
            url: "",
            urlText: "",
            audioMode: null,
          },
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Edit element" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Initial name/ })).toHaveValue("The stranger");
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/stories/-15/library",
    );

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(sa_updateElement.mock.callCount()).toBe(1));
    expect(sa_updateElement.mock.calls[0].arguments[0]).toBe(9);
  });

  it("puts a server's field error on its field", async () => {
    const user = userEvent.setup();
    sa_createElement.mock.mockImplementation(async () => ({
      ok: false,
      errors: { name: "That name is taken." },
    }));
    renderWithProviders(<ElementForm idStory={-15} kind="PERSON" />);

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Aldric");
    await user.click(screen.getByRole("button", { name: "Create element" }));
    expect(await screen.findByText("That name is taken.")).toBeInTheDocument();
  });
});
