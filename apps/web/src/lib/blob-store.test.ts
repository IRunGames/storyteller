import { afterEach, describe, it } from "node:test";
import { expect } from "expect";

import { isOwnStoreBlobUrl, ownStoreHost } from "./blob-store";

const USER = "user-of-the-fixture";
const path = `/uploads/${USER}/map.png`;

describe("our own Blob store", () => {
  const before = process.env.BLOB_READ_WRITE_TOKEN;

  afterEach(() => {
    if (before === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = before;
  });

  it("takes a file under the caller's folder of the store the token is for, and of no other", () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_OurStore1_notARealSecret";

    expect(ownStoreHost()).toBe("ourstore1.public.blob.vercel-storage.com");
    expect(isOwnStoreBlobUrl(`https://ourstore1.public.blob.vercel-storage.com${path}`, USER)).toBe(
      true,
    );
    // The same folder name in a store somebody else made.
    expect(isOwnStoreBlobUrl(`https://theirs.public.blob.vercel-storage.com${path}`, USER)).toBe(
      false,
    );
    expect(
      isOwnStoreBlobUrl(
        "https://ourstore1.public.blob.vercel-storage.com/uploads/another-user/map.png",
        USER,
      ),
    ).toBe(false);
  });

  it("with no token holds an address to the caller's folder alone", () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;

    expect(ownStoreHost()).toBeNull();
    expect(isOwnStoreBlobUrl(`https://any.public.blob.vercel-storage.com${path}`, USER)).toBe(true);
    expect(isOwnStoreBlobUrl(`https://example.com${path}`, USER)).toBe(false);
  });
});
