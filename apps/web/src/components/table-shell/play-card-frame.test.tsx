import { after, afterEach, before, describe, it } from "node:test";
import { expect } from "expect";
import { act, cleanup, screen, waitFor } from "@testing-library/react";

import { renderWithProviders } from "@/test/render";
import { PlayCardFrame } from "./play-card-frame";

// jsdom loads no pictures, so the Image the card measures with is a stand-in
// that says each address's size as soon as it is asked for.
const SIZES: Record<string, [number, number]> = {
  "https://example.test/wide.png": [1600, 900],
  "https://example.test/wide-again.png": [1200, 800],
  "https://example.test/tall.png": [900, 1600],
  "https://example.test/square.png": [800, 800],
};
const asked: string[] = [];
class FakeImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(url: string) {
    asked.push(url);
    queueMicrotask(() => {
      const size = SIZES[url];
      if (!size) return this.onerror?.();
      [this.naturalWidth, this.naturalHeight] = size;
      this.onload?.();
    });
  }
}

const real = globalThis.Image;

function card(url: string | null) {
  return (
    <PlayCardFrame
      label="Harbour"
      size="MEDIUM"
      pictureUrl={url}
      picture={url ? <span>picture</span> : undefined}
      title="Harbour"
    />
  );
}

const orientation = () =>
  screen.getByRole("article", { name: "Harbour" }).getAttribute("data-orientation");

describe("PlayCardFrame", () => {
  before(() => {
    globalThis.Image = FakeImage as unknown as typeof Image;
  });
  after(() => {
    globalThis.Image = real;
  });
  afterEach(() => {
    cleanup();
    asked.length = 0;
  });

  it("turns on its side once its picture has loaded and is wider than tall", async () => {
    renderWithProviders(card("https://example.test/wide.png"));
    expect(orientation()).toBe("portrait");
    await waitFor(() => expect(orientation()).toBe("landscape"));
  });

  it("stays portrait for a picture as tall as wide or taller", async () => {
    for (const url of ["https://example.test/tall.png", "https://example.test/square.png"]) {
      const { unmount } = renderWithProviders(card(url));
      await waitFor(() => expect(asked).toContain(url));
      await act(async () => {});
      expect(orientation()).toBe("portrait");
      unmount();
    }
  });

  it("stays portrait with no picture, or one that will not load, and measures nothing without one", async () => {
    const { unmount } = renderWithProviders(card(null));
    await act(async () => {});
    expect(orientation()).toBe("portrait");
    expect(asked).toEqual([]);
    unmount();

    renderWithProviders(card("https://example.test/missing.png"));
    await waitFor(() => expect(asked).toContain("https://example.test/missing.png"));
    await act(async () => {});
    expect(orientation()).toBe("portrait");
  });

  it("turns another card of a picture it has seen at once, without loading it again", async () => {
    const { unmount } = renderWithProviders(card("https://example.test/wide-again.png"));
    await waitFor(() => expect(orientation()).toBe("landscape"));
    unmount();
    asked.length = 0;

    renderWithProviders(card("https://example.test/wide-again.png"));
    await act(async () => {});
    expect(orientation()).toBe("landscape");
    expect(asked).toEqual([]);
  });
});
