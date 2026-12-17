import { describe, it } from "node:test";
import { expect } from "expect";

import { DEFAULT_AUDIO_MODE } from "./audio";
import { elementColumns, isWebUrl, type ElementFormFields } from "./elements";

const fields: ElementFormFields = {
  kind: "PERSON",
  name: "Zed",
  initialName: "",
  title: "",
  description: "",
  notes: "",
  privateNotes: "",
  url: "",
  urlText: "",
};

describe("elementColumns", () => {
  it("writes an audio element's mode, and the default for one that came without", () => {
    expect(elementColumns({ ...fields, kind: "AUDIO", audioMode: "BACKGROUND" }).audioMode).toBe(
      "BACKGROUND",
    );
    expect(elementColumns({ ...fields, kind: "AUDIO" }).audioMode).toBe(DEFAULT_AUDIO_MODE);
    expect(elementColumns({ ...fields, kind: "AUDIO", audioMode: null }).audioMode).toBe(
      DEFAULT_AUDIO_MODE,
    );
  });

  it("writes no mode for any other kind, whatever came with it", () => {
    expect(elementColumns({ ...fields, kind: "PERSON", audioMode: "EFFECT" }).audioMode).toBeNull();
    expect(elementColumns({ ...fields, kind: "EPHEMERA" }).audioMode).toBeNull();
  });
});

describe("isWebUrl", () => {
  it("takes an http or https address", () => {
    expect(isWebUrl("https://x.test/recap")).toBe(true);
    expect(isWebUrl("http://x.test/recap?at=1#top")).toBe(true);
  });

  it("refuses any other scheme, and what does not parse", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "ftp://x.test/recap",
      "x.test/recap",
      "",
    ]) {
      expect(isWebUrl(url)).toBe(false);
    }
  });
});
