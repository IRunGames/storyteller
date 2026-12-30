import { describe, it } from "node:test";
import { expect } from "expect";

import { appAddress, connectRequestFrom, scopeLines } from "./mcp-consent";

describe("connectRequestFrom", () => {
  it("reads the app and the scopes off the signed request", () => {
    expect(
      connectRequestFrom(
        "client_id=https%3A%2F%2Fapp.example%2Fmeta&scope=stories%3Aread+stories%3Awrite",
      ),
    ).toEqual({ clientId: "https://app.example/meta", scopes: ["stories:read", "stories:write"] });
  });

  it("answers null for a request that names no app", () => {
    expect(connectRequestFrom("scope=stories%3Aread")).toBeNull();
    expect(connectRequestFrom("")).toBeNull();
  });

  it("takes a request with no scope as asking for none", () => {
    expect(connectRequestFrom("client_id=abc")).toEqual({ clientId: "abc", scopes: [] });
  });
});

describe("scopeLines", () => {
  it("says each scope we grant in words, in our order, and drops one we do not know", () => {
    const lines = scopeLines(["offline_access", "made:up", "stories:write", "stories:read"]);
    expect(lines.map((line) => line.scope)).toEqual([
      "stories:read",
      "stories:write",
      "offline_access",
    ]);
    for (const line of lines) expect(line.text).not.toBe("");
  });
});

describe("appAddress", () => {
  it("is the host of a client id that is a metadata document's address", () => {
    expect(appAddress("https://claude.ai/oauth/claude-code-client-metadata")).toBe("claude.ai");
  });

  it("is null for a client id that is not an address", () => {
    expect(appAddress("abc123")).toBeNull();
    expect(appAddress("javascript:alert(1)")).toBeNull();
  });
});
