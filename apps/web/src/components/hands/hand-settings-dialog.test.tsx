import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { Hand } from "./actions";

const sa_saveHand = mock.fn(async (_input: unknown): Promise<unknown> => ({
  ok: false,
  errors: {},
}));
const sa_listDecks = mock.fn(async (_owner: unknown) => []);

let HandSettingsDialog: typeof import("./hand-settings-dialog").HandSettingsDialog;

const equipment = (slots: string[]): Hand =>
  ({
    idHand: 10,
    idStory: 3,
    owner: { idElement: 4 },
    name: "Gear",
    layout: "character",
    state: null,
    idDeck: null,
    slots,
    cards: [],
    decks: [],
    template: null,
    canEdit: true,
  }) as Hand;

describe("HandSettingsDialog slots", () => {
  before(async () => {
    mock.module("./actions", { namedExports: { sa_saveHand } });
    mock.module("@/components/decks/actions", {
      namedExports: { sa_listDecks },
    });
    ({ HandSettingsDialog } = await import("./hand-settings-dialog"));
  });
  beforeEach(() => sa_saveHand.mock.resetCalls());
  afterEach(() => mock.restoreAll());

  // The deck list resolves after the first render; let it settle inside act.
  const renderDialog = async (hand?: Hand) => {
    renderWithProviders(
      <HandSettingsDialog
        idStory={3}
        owner={{ idElement: 4 }}
        hand={hand}
        onSaved={() => {}}
        onClose={() => {}}
      />,
    );
    await act(async () => {});
  };
  const addSlot = async (name: string) => {
    await userEvent.type(screen.getByLabelText("Add a slot"), name);
    await userEvent.click(screen.getByRole("button", { name: "Add slot" }));
  };
  const savedInput = () => sa_saveHand.mock.calls.at(-1)?.arguments[0] as { slots: string[] };

  it("shows Slots only for Equipment", async () => {
    await renderDialog();
    expect(screen.queryByText("Slots")).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Layout"), "Equipment");
    expect(screen.getByText("Slots")).toBeDefined();
    expect(screen.getByText("Leave empty to start with the default slots.")).toBeDefined();
  });

  it("saves an added slot", async () => {
    await renderDialog();
    await userEvent.type(screen.getByLabelText("Name"), "Gear");
    await userEvent.selectOptions(screen.getByLabelText("Layout"), "Equipment");
    await addSlot("Belt");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedInput().slots).toEqual(["Belt"]));
  });

  it("moves a slot up", async () => {
    await renderDialog(equipment(["Head", "Body"]));
    await userEvent.click(screen.getByRole("button", { name: "Move Body up" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedInput().slots).toEqual(["Body", "Head"]));
  });

  it("removes a slot", async () => {
    await renderDialog(equipment(["Head", "Body"]));
    await userEvent.click(screen.getByRole("button", { name: "Remove Head" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedInput().slots).toEqual(["Body"]));
  });

  it("lists the slots in order", async () => {
    await renderDialog(equipment(["Head", "Body"]));
    const up = screen.getByRole("button", { name: "Move Body up" });
    const head = screen.getByText("Head");
    expect(head.compareDocumentPosition(up) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("refuses a repeated name without adding it", async () => {
    await renderDialog(equipment(["Head"]));
    await addSlot("Head");
    expect(screen.getByText("Each slot needs its own name.")).toBeDefined();
    expect(screen.getAllByText("Head")).toHaveLength(1);
  });

  it("shows the action's error on slots", async () => {
    sa_saveHand.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: { slots: "Each slot needs its own name." },
    }));
    await renderDialog(equipment(["Head"]));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Each slot needs its own name.")).toBeDefined();
  });

  it("a template-made hand's layout is its own to change, its name, deck and slots the template's", async () => {
    await renderDialog({
      ...equipment(["Head", "Hand"]),
      template: { idHandTemplate: 21, name: "Gear", layout: "character" },
    });
    expect(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Home deck" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add slot" })).toBeNull();

    const layout = screen.getByRole("combobox", { name: "Layout" });
    expect(layout).toBeEnabled();
    await userEvent.selectOptions(layout, "grid");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sa_saveHand.mock.callCount()).toBe(1));
    expect(sa_saveHand.mock.calls[0].arguments[0]).toMatchObject({ idHand: 10, layout: "grid" });
  });
});
