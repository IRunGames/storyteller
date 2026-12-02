import { describe, it } from "node:test";
import { expect } from "expect";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import type { DeckCardData } from "./actions";
import { CardFace } from "./card-face";

const card = (over: Partial<DeckCardData> = {}): DeckCardData => ({
  id: 1,
  idDeck: 1,
  title: "Second Wind",
  description: "",
  kind: "STATIC",
  idCardType: null,
  cardTypeTitle: null,
  isSelectable: true,
  tags: [],
  copies: null,
  counterMax: null,
  sortOrder: null,
  faceImageUrl: null,
  coverUrl: null,
  properties: {},
  rolls: [],
  createdAt: new Date(0),
  ...over,
});

describe("CardFace", () => {
  it("a card with a cover shows its cover", () => {
    renderWithProviders(
      <CardFace
        card={card({
          coverUrl: "https://x.test/cover.png",
          faceImageUrl: "https://x.test/face.png",
        })}
      />,
    );
    expect(screen.getByRole("img", { name: "Second Wind" })).toHaveAttribute(
      "src",
      "https://x.test/cover.png",
    );
  });

  it("a card with only a face image address shows that", () => {
    renderWithProviders(
      <CardFace card={card({ faceImageUrl: "https://x.test/face.png" })} />,
    );
    expect(screen.getByRole("img", { name: "Second Wind" })).toHaveAttribute(
      "src",
      "https://x.test/face.png",
    );
  });

  it("a card with no picture shows its text face", () => {
    renderWithProviders(
      <CardFace
        card={card({
          description: "Recover some hit points.",
          tags: ["Healing"],
        })}
      />,
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("Second Wind")).toBeInTheDocument();
    expect(screen.getByText("Recover some hit points.")).toBeInTheDocument();
    expect(screen.getByText("Healing")).toBeInTheDocument();
  });

  it("a card with a picture and text shows both", () => {
    renderWithProviders(
      <CardFace
        card={card({
          coverUrl: "https://x.test/cover.png",
          description: "Recover some hit points.",
          cardTypeTitle: "Ability",
          tags: ["Healing"],
        })}
      />,
    );
    expect(
      screen.getByRole("img", { name: "Second Wind" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Recover some hit points.")).toBeInTheDocument();
    expect(screen.getByText("Ability")).toBeInTheDocument();
    expect(screen.getByText("Healing")).toBeInTheDocument();
  });

  it("a spendable card shows its badge", () => {
    renderWithProviders(
      <CardFace card={card({ kind: "SPENDABLE", counterMax: 3 })} />,
    );
    expect(screen.getByText("Spendable")).toBeInTheDocument();
  });

  it("a static card shows no badge", () => {
    renderWithProviders(<CardFace card={card()} />);
    expect(screen.queryByText("Static")).not.toBeInTheDocument();
  });
});
