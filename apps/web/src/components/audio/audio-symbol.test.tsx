import { afterEach, beforeEach, describe, it } from "node:test";
import { expect } from "expect";
import { renderToString } from "react-dom/server";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { PublicAudio } from "@/lib/audio";
import type { AudioTrack } from "@/lib/audio-engine";
import { renderWithProviders } from "@/test/render";
import { settle } from "@/test/act";
import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";
import { AudioPlayerProvider } from "./audio-player";
import { AudioSymbol } from "./audio-symbol";

const url = (key: string) => `https://blob.test/${key}.mp3`;

/** A track playing from now on the real clock, unless `audio` says otherwise. */
function track(key: string, hidden: boolean, audio: Partial<PublicAudio> = {}): AudioTrack {
  return {
    key,
    hidden,
    audio: {
      url: url(key),
      mode: "BACKGROUND",
      startedAt: new Date().toISOString(),
      position: 0,
      loop: false,
      volume: 100,
      ...audio,
    },
  };
}

async function renderSymbol(tracks: AudioTrack[], always = false, mutes?: "hidden" | "device") {
  const view = renderWithProviders(
    <AudioPlayerProvider tracks={tracks}>
      <AudioSymbol always={always} mutes={mutes} />
    </AudioPlayerProvider>,
  );
  await settle();
  return view;
}

const WAITING = { name: "Turn sound on" };
const HIDDEN_MUTE = { name: "Mute hidden sound" };
const DEVICE_MUTE = { name: "Mute this device" };

describe("AudioSymbol", () => {
  let audio: InstalledFakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  afterEach(() => {
    audio.restore();
    window.sessionStorage.clear();
  });

  it("draws nothing while nothing is to be played", async () => {
    await renderSymbol([track("rain", false, { startedAt: null })]);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks for the click while a track waits on it, and goes once sound is on with nothing hidden", async () => {
    const user = userEvent.setup();
    await renderSymbol([track("rain", false)]);
    const symbol = screen.getByRole("button", WAITING);
    expect(symbol).not.toHaveAttribute("aria-pressed");

    await user.click(symbol);
    expect(audio.context?.resumeCount).toBe(1);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("mutes and unmutes the hidden audio once sound is on", async () => {
    const user = userEvent.setup();
    await renderSymbol([track("rain", false, { volume: 50 }), track("wind", true)]);
    await user.click(screen.getByRole("button", WAITING));
    act(() => audio.loadMetadata(120));

    const toggle = screen.getByRole("button", HIDDEN_MUTE);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(audio.gain(url("wind"))).toBe(0);
    // What the players can see is left as it was.
    expect(audio.gain(url("rain"))).toBeCloseTo(0.5);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(audio.gain(url("wind"))).toBe(1);
  });

  it("goes when the hidden audio stops", async () => {
    const user = userEvent.setup();
    const view = await renderSymbol([track("wind", true)]);
    await user.click(screen.getByRole("button", WAITING));
    act(() => audio.loadMetadata(120));
    expect(screen.getByRole("button", HIDDEN_MUTE)).toBeInTheDocument();

    view.rerender(
      <AudioPlayerProvider tracks={[]}>
        <AudioSymbol />
      </AudioPlayerProvider>,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("is always there when asked to be, as the toggle while nothing waits on the click", async () => {
    await renderSymbol([], true);
    expect(screen.getByRole("button", HIDDEN_MUTE)).toHaveAttribute("aria-pressed", "false");
  });

  it("only unlocks when pressed while locked with something to play, even when always there, and mutes nothing", async () => {
    const user = userEvent.setup();
    await renderSymbol([track("rain", false), track("wind", true)], true);
    await user.click(screen.getByRole("button", WAITING));
    expect(audio.context?.resumeCount).toBe(1);
    act(() => audio.loadMetadata(120));

    expect(screen.getByRole("button", HIDDEN_MUTE)).toHaveAttribute("aria-pressed", "false");
    expect(audio.gain(url("wind"))).toBe(1);
    expect(audio.gain(url("rain"))).toBe(1);
  });

  it("mutes the whole device instead of the hidden audio when it is the device's mute", async () => {
    const user = userEvent.setup();
    await renderSymbol([track("rain", false), track("wind", true)], true, "device");
    // The first press is the unlocking click and changes no mute.
    await user.click(screen.getByRole("button", WAITING));
    act(() => audio.loadMetadata(120));
    expect(screen.queryByRole("button", HIDDEN_MUTE)).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", DEVICE_MUTE);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(audio.gain(url("rain"))).toBe(1);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(audio.gain(url("rain"))).toBe(0);
    expect(audio.gain(url("wind"))).toBe(0);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(audio.gain(url("rain"))).toBe(1);
  });

  it("draws nothing on the server, where the player's state is not known", () => {
    const html = renderToString(
      <AudioPlayerProvider tracks={[track("wind", true)]}>
        <AudioSymbol always />
      </AudioPlayerProvider>,
    );
    expect(html).not.toContain("<button");
  });
});
