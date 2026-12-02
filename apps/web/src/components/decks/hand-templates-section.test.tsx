import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { FormErrors } from "@/lib/forms";
import type { HandTemplate } from "./hand-template-actions";

const STORY: DeckOwner = { idStory: 4 };

const template = (over: Partial<HandTemplate>): HandTemplate => ({
  idHandTemplate: 1,
  name: "Loot",
  layout: "grid",
  slots: [],
  startingDraw: 0,
  handCount: 0,
  ...over,
});

let listed: HandTemplate[] = [];
const sa_listHandTemplates = mock.fn(async (_owner: DeckOwner, _idDeck: number) => listed);
type SaveResult = { ok: true; template: HandTemplate } | { ok: false; errors: FormErrors };
const sa_saveHandTemplate = mock.fn<(owner: DeckOwner, input: unknown) => Promise<SaveResult>>(
  async () => ({ ok: true, template: template({}) }),
);
const sa_deleteHandTemplate = mock.fn<
  (owner: DeckOwner, id: number) => Promise<{ ok: true } | { ok: false; error: string }>
>(async () => ({ ok: true }));

let HandTemplatesSection: typeof import("./hand-templates-section").HandTemplatesSection;

async function draw(templates: HandTemplate[]) {
  listed = templates;
  renderWithProviders(<HandTemplatesSection owner={STORY} idDeck={12} />);
  const section = screen.getByRole("group", { name: "Hand templates" });
  await waitFor(() => expect(sa_listHandTemplates.mock.callCount()).toBe(1));
  await waitFor(() => expect(within(section).queryByText(/^Loading/)).toBeNull());
  return section;
}

/** The templates the section lists, by name, in its order: each has its own Edit. */
const names = (section: HTMLElement) =>
  within(within(section).getByRole("list"))
    .getAllByRole("listitem")
    .map((item) =>
      within(item)
        .getByRole("button", { name: /^Edit / })
        .getAttribute("aria-label")
        ?.replace(/^Edit /, ""),
    );

describe("HandTemplatesSection", () => {
  before(async () => {
    mock.module("./hand-template-actions", {
      namedExports: { sa_listHandTemplates, sa_saveHandTemplate, sa_deleteHandTemplate },
    });
    ({ HandTemplatesSection } = await import("./hand-templates-section"));
  });

  beforeEach(() => {
    sa_listHandTemplates.mock.resetCalls();
    sa_saveHandTemplate.mock.resetCalls();
    sa_deleteHandTemplate.mock.resetCalls();
  });

  it("lists the deck's templates, each with Edit and Delete", async () => {
    const section = await draw([
      template({}),
      template({ idHandTemplate: 2, name: "Spells", layout: "select", startingDraw: 3 }),
    ]);
    expect(sa_listHandTemplates.mock.calls[0].arguments).toEqual([STORY, 12]);
    expect(names(section)).toEqual(["Loot", "Spells"]);
    for (const name of ["Loot", "Spells"]) {
      expect(within(section).getByRole("button", { name: `Delete ${name}` })).toBeInTheDocument();
    }
  });

  it("adds a template with its layout, slots and starting draw", async () => {
    const user = userEvent.setup();
    sa_saveHandTemplate.mock.mockImplementationOnce(async () => ({
      ok: true,
      template: template({
        idHandTemplate: 3,
        name: "Gear",
        layout: "character",
        slots: ["Head"],
        startingDraw: 2,
      }),
    }));
    const section = await draw([template({})]);

    await user.click(within(section).getByRole("button", { name: "New hand template" }));
    await user.type(within(section).getByRole("textbox", { name: "Name" }), "Gear");
    await user.selectOptions(
      within(section).getByRole("combobox", { name: "Layout" }),
      "Equipment",
    );
    await user.type(within(section).getByRole("textbox", { name: "Add a slot" }), "Head");
    await user.click(within(section).getByRole("button", { name: "Add slot" }));
    const starting = within(section).getByRole("spinbutton", { name: "Starting cards" });
    await user.clear(starting);
    await user.type(starting, "2");
    await user.click(within(section).getByRole("button", { name: "Save hand template" }));

    await waitFor(() => expect(sa_saveHandTemplate.mock.callCount()).toBe(1));
    expect(sa_saveHandTemplate.mock.calls[0].arguments).toEqual([
      STORY,
      { idDeck: 12, name: "Gear", layout: "character", slots: ["Head"], startingDraw: 2 },
    ]);
    await waitFor(() => expect(names(section)).toEqual(["Gear", "Loot"]));
  });

  it("slots are offered only for Equipment", async () => {
    const user = userEvent.setup();
    const section = await draw([]);
    await user.click(within(section).getByRole("button", { name: "New hand template" }));
    await user.selectOptions(within(section).getByRole("combobox", { name: "Layout" }), "Select");
    expect(within(section).queryByRole("button", { name: "Add slot" })).toBeNull();
    await user.selectOptions(
      within(section).getByRole("combobox", { name: "Layout" }),
      "Equipment",
    );
    expect(within(section).getByRole("button", { name: "Add slot" })).toBeInTheDocument();
  });

  it("a refusal stays on its field", async () => {
    const user = userEvent.setup();
    sa_saveHandTemplate.mock.mockImplementationOnce(async () => ({
      ok: false,
      errors: { name: "This deck already has a hand of that name." },
    }));
    const section = await draw([template({})]);

    await user.click(within(section).getByRole("button", { name: "New hand template" }));
    await user.type(within(section).getByRole("textbox", { name: "Name" }), "Loot");
    await user.click(within(section).getByRole("button", { name: "Save hand template" }));

    await waitFor(() =>
      expect(within(section).getByRole("textbox", { name: "Name" })).toBeInvalid(),
    );
    expect(within(section).getByRole("button", { name: "Save hand template" })).toBeInTheDocument();
  });

  it("deleting asks first", async () => {
    const user = userEvent.setup();
    const section = await draw([
      template({ handCount: 2 }),
      template({ idHandTemplate: 2, name: "Spells" }),
    ]);

    await user.click(within(section).getByRole("button", { name: "Delete Loot" }));
    expect(sa_deleteHandTemplate.mock.callCount()).toBe(0);
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(sa_deleteHandTemplate.mock.calls[0]?.arguments).toEqual([STORY, 1]));
    await waitFor(() => expect(names(section)).toEqual(["Spells"]));
  });
});
