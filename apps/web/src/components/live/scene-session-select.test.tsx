import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/render";

const sessions = [
  { idStorySession: 3, label: "1. Kildealg" },
  { idStorySession: 4, label: "2. The docks" },
];
const sa_getLiveSceneSession = mock.fn(async () => ({
  idStorySession: 3 as number | null,
  sessions,
}));
const sa_setLiveSceneSession = mock.fn(
  async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }),
);

let SceneSessionSelect: typeof import("./scene-session-select").SceneSessionSelect;

describe("SceneSessionSelect", () => {
  before(async () => {
    mock.module("@/components/live/actions", {
      namedExports: { sa_getLiveSceneSession, sa_setLiveSceneSession },
    });
    ({ SceneSessionSelect } = await import("./scene-session-select"));
  });

  beforeEach(() => {
    sa_getLiveSceneSession.mock.resetCalls();
    sa_setLiveSceneSession.mock.resetCalls();
    sa_setLiveSceneSession.mock.mockImplementation(async () => ({ ok: true }));
  });

  async function render() {
    renderWithProviders(<SceneSessionSelect idStory={7} idStoryScene={9} />);
    const select = screen.getByRole("combobox", { name: "Session" });
    expect(select).toBeDisabled();
    await waitFor(() => expect(select).toBeEnabled());
    return select as HTMLSelectElement;
  }

  it("shows the session the scene is part of, among the story's, newest first after None", async () => {
    const select = await render();
    expect(sa_getLiveSceneSession.mock.calls[0].arguments).toEqual([7, 9]);
    expect(select.value).toBe("3");
    expect([...select.options].map((option) => option.value)).toEqual(["", "4", "3"]);
  });

  it("saves another session, and none, as each is chosen", async () => {
    const u = userEvent.setup();
    const select = await render();

    await u.selectOptions(select, "4");
    expect(sa_setLiveSceneSession.mock.calls[0].arguments).toEqual([7, 9, 4]);
    expect(select.value).toBe("4");

    await u.selectOptions(select, "");
    expect(sa_setLiveSceneSession.mock.calls[1].arguments).toEqual([7, 9, null]);
    expect(select.value).toBe("");
  });

  it("goes back to what it was when the change is refused", async () => {
    const u = userEvent.setup();
    sa_setLiveSceneSession.mock.mockImplementation(async () => ({ ok: false, error: "No." }));
    const select = await render();

    await u.selectOptions(select, "4");
    await waitFor(() => expect(select.value).toBe("3"));
  });
});
