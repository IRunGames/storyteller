import { describe, it } from "node:test";
import { expect } from "expect";

import { MissingEnvError } from "@/lib/env";
import { isSeedWithoutDatabase } from "./auth-log";

const SEED =
  "oauth-provider: could not seed `resources` at startup; retrying on first resource access.";

describe("isSeedWithoutDatabase", () => {
  it("is true for the startup seed that failed because no database is configured", () => {
    const failed = new Error("Failed query", { cause: new MissingEnvError("DATABASE_URL") });

    expect(isSeedWithoutDatabase(SEED, [failed])).toBe(true);
  });

  it("is false for a startup seed that failed for any other reason", () => {
    const failed = new Error("Failed query", { cause: new Error("connection refused") });

    expect(isSeedWithoutDatabase(SEED, [failed])).toBe(false);
    expect(isSeedWithoutDatabase(SEED, [])).toBe(false);
  });

  it("is false for any other message, whatever it was caused by", () => {
    expect(isSeedWithoutDatabase("Failed to sign in", [new MissingEnvError("DATABASE_URL")])).toBe(
      false,
    );
  });
});
