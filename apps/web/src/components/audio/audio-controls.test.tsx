import { describe, it, mock } from "node:test";
import { expect } from "expect";
import userEvent from "@testing-library/user-event";

import { renderWithProviders, screen, within } from "@/test/render";
import { settle } from "@/test/act";
import type { TrackProgress } from "@/lib/audio-engine";
import { AudioControls, type AudioControlsProps } from "./audio-controls";

// A slider's thumb is hidden until the browser has measured its track, which
// jsdom never does, and a hidden element has no accessible name there; so a
// slider is found by its label, and its thumb is the slider labelled by it,
// as the annotator's toolbar test finds its own.
function slider(name: string): HTMLElement | null {
  const label = screen.queryByText(name, { selector: "label" });
  if (!label) return null;
  return document.querySelector(`[role="slider"][aria-labelledby="${CSS.escape(label.id)}"]`);
}

const stopped: TrackProgress = { position: 12, duration: 200, playing: false };
const playing: TrackProgress = { position: 12, duration: 200, playing: true };

async function draw(props: Partial<AudioControlsProps> = {}) {
  const view = renderWithProviders(
    <AudioControls progress={stopped} loop={false} volume={80} onVolume={() => {}} {...props} />,
  );
  // The sliders' machines record their thumb's size in a microtask after mount.
  await settle();
  return view;
}

describe("AudioControls", () => {
  it("offers neither Play nor Pause to a table that does not command the sound", async () => {
    await draw();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    // The bar is still there, to follow.
    expect(slider("Position")).not.toBeNull();
  });

  it("plays a stopped track and pauses a playing one", async () => {
    const user = userEvent.setup();
    const onPlayPause = mock.fn();
    const view = await draw({ onPlayPause });
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(onPlayPause.mock.callCount()).toBe(1);

    view.rerender(
      <AudioControls
        progress={playing}
        loop={false}
        volume={80}
        onVolume={() => {}}
        onPlayPause={onPlayPause}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(onPlayPause.mock.callCount()).toBe(2);
  });

  it("does nothing for an element with no file yet, its buttons still in reach", async () => {
    const user = userEvent.setup();
    const onPlayPause = mock.fn();
    const onLoop = mock.fn((_loop: boolean) => {});
    await draw({ progress: null, disabled: true, onPlayPause, onLoop });
    const play = screen.getByRole("button", { name: "Play" });
    const loop = screen.getByRole("button", { name: "Loop" });
    expect(play).toHaveAttribute("aria-disabled", "true");
    expect(loop).toHaveAttribute("aria-disabled", "true");
    // aria-disabled rather than disabled, so each stays focusable.
    expect(play).not.toBeDisabled();
    await user.click(play);
    await user.click(loop);
    expect(onPlayPause.mock.callCount()).toBe(0);
    expect(onLoop.mock.callCount()).toBe(0);
  });

  it("keeps the sliders of an element with no file yet in reach, and moves neither", async () => {
    const user = userEvent.setup();
    const onVolume = mock.fn((_volume: number) => {});
    const onSeek = mock.fn((_seconds: number) => {});
    await draw({ size: "card", progress: null, disabled: true, onVolume, onSeek });
    for (const name of ["Position", "Volume"]) {
      const thumb = slider(name)!;
      expect(thumb).toHaveAttribute("tabindex", "0");
      thumb.focus();
      await user.keyboard("{ArrowRight}{ArrowLeft}");
    }
    expect(onVolume.mock.callCount()).toBe(0);
    expect(onSeek.mock.callCount()).toBe(0);
  });

  it("switches loop on from its button, which says whether it is on", async () => {
    const user = userEvent.setup();
    const onLoop = mock.fn((_loop: boolean) => {});
    const view = await draw({ onLoop });
    const loop = screen.getByRole("button", { name: "Loop" });
    expect(loop).toHaveAttribute("aria-pressed", "false");
    await user.click(loop);
    expect(onLoop.mock.calls.map((call) => call.arguments)).toEqual([[true]]);

    view.rerender(
      <AudioControls progress={stopped} loop volume={80} onVolume={() => {}} onLoop={onLoop} />,
    );
    expect(screen.getByRole("button", { name: "Loop" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows loop without letting it be pressed where the table does not command it", async () => {
    await draw({ loop: true });
    const loop = screen.getByRole("button", { name: "Loop" });
    expect(loop).toHaveAttribute("aria-pressed", "true");
    expect(loop).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps a pill's volume and Play for players behind its volume button", async () => {
    const user = userEvent.setup();
    const onChange = mock.fn((_value: boolean) => {});
    await draw({ size: "pill", forPlayers: { value: true, onChange } });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Play for players" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Volume" }));
    const panel = await screen.findByRole("dialog", { name: "Volume" });
    expect(panel).toContainElement(slider("Volume"));
    const forPlayers = within(panel).getByRole("switch", { name: "Play for players" });
    expect(forPlayers).toBeChecked();
    await user.click(forPlayers);
    expect(onChange.mock.calls.map((call) => call.arguments)).toEqual([[false]]);
  });

  it("draws a card's volume and Play for players in place", async () => {
    await draw({ size: "card", forPlayers: { value: false, onChange: () => {} } });
    expect(slider("Volume")).not.toBeNull();
    expect(screen.getByRole("switch", { name: "Play for players" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Volume" })).toBeNull();
  });

  it("keeps a small card's volume and Play for players behind its volume button, as a pill does", async () => {
    const user = userEvent.setup();
    await draw({ size: "compact", forPlayers: { value: true, onChange: () => {} } });
    expect(screen.queryByRole("switch", { name: "Play for players" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Volume" }));
    const panel = await screen.findByRole("dialog", { name: "Volume" });
    expect(panel).toContainElement(slider("Volume"));
    expect(within(panel).getByRole("switch", { name: "Play for players" })).toBeChecked();
  });

  it("leaves Play for players out where nothing reaches the players", async () => {
    await draw({ size: "card" });
    expect(screen.queryByRole("switch", { name: "Play for players" })).toBeNull();
  });

  it("shows a refusal in place", async () => {
    await draw({ error: "Refused for the test." });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});
