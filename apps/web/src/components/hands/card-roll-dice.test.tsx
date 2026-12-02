import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { toaster } from "@/components/ui/toaster";
import type { CardRoll } from "@/lib/card-rolls";

const rolls: CardRoll[] = [
  { label: "Damage", dice: "2d6", stat: "stats.str" },
  { label: "Hit dice", dice: "", stat: "" },
];

const sa_rollCard = mock.fn(
  async (
    _idCard: number,
    _index: number,
    _from: unknown,
  ): Promise<unknown> => ({
    ok: true,
    roll: { total: 9, label: "for Goblin 1: Fireball, Hit dice", detail: "" },
    posted: true,
  }),
);

let CardRollDice: typeof import("./card-roll-dice").CardRollDice;

describe("CardRollDice", () => {
  before(async () => {
    mock.module("./roll-actions", {
      namedExports: { sa_rollCard, sa_heldStatBlocks: async () => [] },
    });
    ({ CardRollDice } = await import("./card-roll-dice"));
  });

  // The toaster is spied on rather than rendered: its store's updates reach
  // a mounted Toaster outside act, which the test run would report.
  const toasts: { title?: unknown; description?: unknown; type?: unknown }[] =
    [];
  beforeEach(() => {
    sa_rollCard.mock.resetCalls();
    toasts.length = 0;
    mock.method(toaster, "create", (options: (typeof toasts)[number]) => {
      toasts.push(options);
      return "id";
    });
  });
  afterEach(() => mock.restoreAll());

  function show(rollFrom?: { idSceneElement?: number }) {
    return renderWithProviders(
      <CardRollDice idCard={5} rolls={rolls} rollFrom={rollFrom} />,
    );
  }

  it("rolls the pressed roll with the link it was given", async () => {
    show({ idSceneElement: 9 });
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await waitFor(() => expect(sa_rollCard.mock.callCount()).toBe(1));
    expect(sa_rollCard.mock.calls[0].arguments).toEqual([
      5,
      1,
      { idSceneElement: 9 },
    ]);
  });

  it("toasts a roll the chat did not get", async () => {
    sa_rollCard.mock.mockImplementationOnce(async () => ({
      ok: true,
      roll: {
        total: 9,
        label: "for Goblin 1: Fireball, Hit dice",
        detail: "",
      },
      posted: false,
    }));
    show({ idSceneElement: 9 });
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toEqual({
      title: "9 for Goblin 1: Fireball, Hit dice",
      description: "",
      type: "info",
    });
  });

  it("shows nothing for a roll the chat got", async () => {
    show({});
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await waitFor(() => expect(sa_rollCard.mock.callCount()).toBe(1));
    expect(toasts).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a refusal in an alert", async () => {
    sa_rollCard.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "There is nothing to roll: no hd.",
    }));
    show({});
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "There is nothing to roll: no hd.",
    );
  });

  it("pressing a die again clears an earlier refusal once the next roll answers ok", async () => {
    sa_rollCard.mock.mockImplementationOnce(async () => ({
      ok: false,
      error: "There is nothing to roll: no hd.",
    }));
    show({});
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await screen.findByRole("alert");

    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await waitFor(() => expect(sa_rollCard.mock.callCount()).toBe(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("disables every die while a roll is out", async () => {
    let answer: (result: unknown) => void = () => {};
    sa_rollCard.mock.mockImplementationOnce(
      () => new Promise<unknown>((resolve) => (answer = resolve)),
    );
    show({});
    await userEvent.click(
      screen.getByRole("button", { name: "Roll Hit dice" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Roll Damage" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Roll Hit dice" }),
      ).toBeDisabled();
    });

    answer({
      ok: true,
      roll: { total: 9, label: "Hit dice", detail: "" },
      posted: true,
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Roll Damage" })).toBeEnabled(),
    );
    expect(screen.getByRole("button", { name: "Roll Hit dice" })).toBeEnabled();
  });

  it("without a link to roll from, lists the rolls as text", () => {
    show();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Damage: 2d6 + stats.str")).toBeTruthy();
  });

  it("draws nothing for a card with no rolls", () => {
    renderWithProviders(<CardRollDice idCard={5} rolls={[]} rollFrom={{}} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Roll|:/)).toBeNull();
  });
});
