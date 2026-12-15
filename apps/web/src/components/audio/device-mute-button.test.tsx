import { afterEach, beforeEach, describe, it } from "node:test";
import { expect } from "expect";
import userEvent from "@testing-library/user-event";

import { renderWithProviders, screen } from "@/test/render";
import { settle } from "@/test/act";
import { installFakeAudio, type InstalledFakeAudio } from "@/test/fake-audio";
import { AudioPlayerProvider } from "./audio-player";
import { DeviceMuteButton } from "./device-mute-button";

const url = "https://blob.test/rain.mp3";

describe("DeviceMuteButton", () => {
  let audio: InstalledFakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  afterEach(() => {
    audio.restore();
    window.localStorage.clear();
  });

  it("silences this device alone, and says whether it is", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <AudioPlayerProvider
        tracks={[
          {
            key: "21",
            hidden: false,
            audio: {
              url,
              mode: "BACKGROUND",
              startedAt: new Date().toISOString(),
              position: 0,
              loop: false,
              volume: 100,
            },
          },
        ]}
      >
        <DeviceMuteButton />
      </AudioPlayerProvider>,
    );
    await settle();
    const button = screen.getByRole("button", { name: "Mute this device" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await user.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    // Pressed, it is a click on the page too, so sound is unlocked and the
    // track routed, silent here.
    expect(audio.gain(url)).toBe(0);

    await user.click(button);
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(audio.gain(url)).toBe(1);
  });
});
