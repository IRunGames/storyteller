// The signed state a delete's confirmation comes back with, and the signed
// token an upload link ends in: what verifies, and what does not. No database: the key is made from a secret set here.
import { after, before, describe, it, mock } from "node:test";
import { expect } from "expect";
import type { ServerContext } from "@modelcontextprotocol/server";
import { runAsUser } from "@/lib/acting-user";

// The codec's binding reads the acting user, so the context is never looked at.
const ctx = {} as ServerContext;
const ana = { idUser: "user-ana", clientId: "app-one", scopes: [] };
const state = { tool: "delete", args: "digest" };

let confirmState: typeof import("./mcp-state").confirmState;
let signUploadLink: typeof import("./mcp-state").signUploadLink;
let readUploadLink: typeof import("./mcp-state").readUploadLink;
let derivedKey: typeof import("./mcp-state").derivedKey;
let secret: string | undefined;

// For both suites: the key is made from the secret each time it is used.
before(async () => {
  secret = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = "a-secret-for-the-mcp-state-tests-only";
  ({ confirmState, derivedKey, signUploadLink, readUploadLink } = await import("./mcp-state"));
});

after(() => {
  if (secret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = secret;
});

describe("a confirmation's state", () => {
  after(() => mock.timers.reset());

  const minted = () => runAsUser(ana, () => confirmState().mint(state, ctx));
  const verifiedAs = (who: typeof ana, wire: string) =>
    runAsUser(who, () => confirmState().verify(wire, ctx));

  it("comes back as it was handed out, for the same person through the same app", async () => {
    expect(await verifiedAs(ana, await minted())).toEqual(state);
  });

  it("is refused once it has been changed", async () => {
    const wire = await minted();
    const [version, body, mac] = wire.split(".");
    const other = Buffer.from(
      Buffer.from(body, "base64url").toString().replace("digest", "another"),
    ).toString("base64url");

    await expect(verifiedAs(ana, [version, other, mac].join("."))).rejects.toThrow();
    await expect(verifiedAs(ana, "not a state")).rejects.toThrow();
  });

  it("is refused from another person, and from another app", async () => {
    const wire = await minted();

    await expect(verifiedAs({ ...ana, idUser: "user-ben" }, wire)).rejects.toThrow();
    await expect(verifiedAs({ ...ana, clientId: "app-two" }, wire)).rejects.toThrow();
  });

  it("is refused outside a request made for someone", async () => {
    const wire = await minted();

    await expect(confirmState().verify(wire, ctx)).rejects.toThrow();
  });

  it("is refused after five minutes", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const wire = await minted();

    mock.timers.tick(4 * 60 * 1000);
    expect(await verifiedAs(ana, wire)).toEqual(state);
    mock.timers.tick(2 * 60 * 1000);
    await expect(verifiedAs(ana, wire)).rejects.toThrow();
  });

  it("makes a different key for each purpose, and none without the secret", () => {
    expect(derivedKey("one purpose")).not.toEqual(derivedKey("another purpose"));
    expect(derivedKey("one purpose")).toEqual(derivedKey("one purpose"));

    const held = process.env.BETTER_AUTH_SECRET;
    delete process.env.BETTER_AUTH_SECRET;
    expect(() => derivedKey("one purpose")).toThrow("BETTER_AUTH_SECRET");
    process.env.BETTER_AUTH_SECRET = held;
  });
});

describe("an upload link's token", () => {
  const link = {
    idAttachment: 7,
    idUser: "user-ana",
    clientId: "app-one",
    pathname: "uploads/user-ana/map.png",
    contentType: "image/png",
    byteSize: 12,
  };

  after(() => mock.timers.reset());

  it("reads back as it was signed", () => {
    expect(readUploadLink(signUploadLink(link))).toEqual(link);
  });

  it("is refused once any part of it has been changed", () => {
    const [body, mac] = signUploadLink(link).split(".");
    const other = Buffer.from(JSON.stringify({ ...link, idAttachment: 8, expires: 9e12 })).toString(
      "base64url",
    );

    expect(readUploadLink(`${other}.${mac}`)).toBeNull();
    expect(readUploadLink(`${body}.${mac.slice(0, -2)}`)).toBeNull();
    expect(readUploadLink(body)).toBeNull();
    expect(readUploadLink(`${body}.${mac}.${mac}`)).toBeNull();
    expect(readUploadLink("")).toBeNull();
  });

  it("is not a confirmation's state, nor one an upload link", async () => {
    const state = await runAsUser(ana, () => confirmState().mint({ tool: "t", args: "a" }, ctx));

    expect(readUploadLink(state)).toBeNull();
    await expect(
      runAsUser(ana, () => confirmState().verify(signUploadLink(link), ctx)),
    ).rejects.toThrow();
  });

  it("is refused after ten minutes", () => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const token = signUploadLink(link);

    mock.timers.tick(9 * 60 * 1000);
    expect(readUploadLink(token)).toEqual(link);
    mock.timers.tick(2 * 60 * 1000);
    expect(readUploadLink(token)).toBeNull();
  });
});
