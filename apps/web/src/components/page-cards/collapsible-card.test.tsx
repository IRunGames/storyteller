import { afterEach, describe, it } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { CollapsibleCard } from "./collapsible-card";
import { PageCell, PageColumns } from "./page-columns";

describe("CollapsibleCard", () => {
  afterEach(() => cleanup());

  it("folds to its title and opens again, its actions only while open", async () => {
    renderWithProviders(
      <CollapsibleCard title="Gear" actions={<button type="button">Add gear</button>}>
        <p>Rope</p>
      </CollapsibleCard>,
    );
    const card = screen.getByRole("region", { name: "Gear" });
    const toggle = within(card).getByRole("button", { name: "Gear" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getByText("Rope")).toBeVisible();

    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
    expect(within(card).queryByText("Rope")).not.toBeVisible();
    expect(within(card).queryByRole("button", { name: "Add gear" })).toBeNull();

    await userEvent.click(toggle);
    await waitFor(() => expect(within(card).getByText("Rope")).toBeVisible());
    expect(within(card).getByRole("button", { name: "Add gear" })).toBeInTheDocument();
  });

  it("keeps what it holds while folded, a field's value with it", async () => {
    renderWithProviders(
      <CollapsibleCard title="Notes">
        <input aria-label="Note" />
      </CollapsibleCard>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Bring rope");
    const toggle = screen.getByRole("button", { name: "Notes" });
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
    await userEvent.click(toggle);
    expect(await screen.findByRole("textbox", { name: "Note" })).toHaveValue("Bring rope");
  });

  it("stays open while held, whatever is pressed", async () => {
    renderWithProviders(
      <CollapsibleCard title="Details" holdOpen>
        <p>Name is required</p>
      </CollapsibleCard>,
    );
    const toggle = screen.getByRole("button", { name: "Details" });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Name is required")).toBeVisible();
  });

  it("expands a page's card to the page's width and contracts it back, folded or open", async () => {
    renderWithProviders(
      <PageColumns>
        <PageCell>
          <CollapsibleCard title="Hands">
            <p>Spells</p>
          </CollapsibleCard>
        </PageCell>
        <PageCell>
          <CollapsibleCard title="Pictures">
            <p>Map</p>
          </CollapsibleCard>
        </PageCell>
      </PageColumns>,
    );
    const cell = (title: string) =>
      screen.getByRole("region", { name: title }).closest("[data-expanded]");
    // Offered from xl only, where the page has columns. jsdom draws no media
    // queries, so the button is hidden there, and a hidden button has no
    // accessible name: it is found by its label.
    const button = (title: string, label: string) => {
      const found = screen
        .getByRole("region", { name: title })
        .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      if (!found) throw new Error(`no ${label} button on ${title}`);
      return found;
    };
    expect(cell("Hands")).toBeNull();

    await userEvent.click(button("Hands", "Expand to the page's width"));
    expect(cell("Hands")).not.toBeNull();
    expect(cell("Pictures")).toBeNull();

    // Folded, it stays as wide, and contracts from its title line.
    await userEvent.click(screen.getByRole("button", { name: "Hands" }));
    await userEvent.click(button("Hands", "Contract to a column"));
    expect(cell("Hands")).toBeNull();
  });

  it("keeps what sits beside its heading on the title line, outside the toggle, folded or open", async () => {
    renderWithProviders(
      <CollapsibleCard title="Stats" beside={<button type="button">LOCAL</button>}>
        <p>Strength</p>
      </CollapsibleCard>,
    );
    const card = screen.getByRole("region", { name: "Stats" });
    const toggle = within(card).getByRole("button", { name: "Stats" });
    expect(within(toggle).queryByText("LOCAL")).toBeNull();

    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
    expect(within(card).getByRole("button", { name: "LOCAL" })).toBeInTheDocument();
  });

  it("offers no widening while the page's cards are already the window's width", () => {
    renderWithProviders(
      <PageColumns wide>
        <PageCell>
          <CollapsibleCard title="Hands">
            <p>Spells</p>
          </CollapsibleCard>
        </PageCell>
      </PageColumns>,
    );
    expect(document.querySelector('button[aria-label="Expand to the page\'s width"]')).toBeNull();
  });

  it("offers no widening outside a page of cards, nor to a small or plain one", () => {
    renderWithProviders(
      <>
        <CollapsibleCard title="Alone">
          <p>One</p>
        </CollapsibleCard>
        <PageColumns>
          <PageCell>
            <CollapsibleCard variant="inner" title="Defense">
              <p>AR 12</p>
            </CollapsibleCard>
          </PageCell>
        </PageColumns>
      </>,
    );
    expect(document.querySelector('button[aria-label="Expand to the page\'s width"]')).toBeNull();
  });

  it("folds the same way drawn small inside a card or plain, as no region of its own", async () => {
    renderWithProviders(
      <>
        <CollapsibleCard variant="inner" title="Defense">
          <p>AR 12</p>
        </CollapsibleCard>
        <CollapsibleCard variant="plain" title="To add">
          <p>Saves</p>
        </CollapsibleCard>
      </>,
    );
    expect(screen.queryByRole("region")).toBeNull();
    for (const [title, body] of [
      ["Defense", "AR 12"],
      ["To add", "Saves"],
    ]) {
      const toggle = screen.getByRole("button", { name: title });
      await userEvent.click(toggle);
      await waitFor(() => expect(screen.queryByText(body)).not.toBeVisible());
    }
  });
});
