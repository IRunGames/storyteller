import { describe, it } from "node:test";
import { expect } from "expect";

import { isAllowedClient, MCP_CLIENT_ORIGINS } from "./mcp-config";

describe("which AI apps may connect", () => {
  it("lets in a document published by a listed app, wherever on it", () => {
    for (const origin of MCP_CLIENT_ORIGINS) {
      expect(isAllowedClient(`${origin}/oauth/mcp-client.json`)).toBe(true);
    }
  });

  it("refuses any other publisher, however its address is dressed", () => {
    const [listed] = MCP_CLIENT_ORIGINS;
    const host = new URL(listed).host;

    expect(isAllowedClient("https://stranger.example.test/client.json")).toBe(false);
    // The listed name as a subdomain, a path, a user name, or over plain http.
    expect(isAllowedClient(`https://${host}.stranger.example.test/client.json`)).toBe(false);
    expect(isAllowedClient(`https://stranger.example.test/${host}/client.json`)).toBe(false);
    expect(isAllowedClient(`https://${host}@stranger.example.test/client.json`)).toBe(false);
    expect(isAllowedClient(`http://${host}/client.json`)).toBe(false);
    expect(isAllowedClient("not an address")).toBe(false);
  });
});
