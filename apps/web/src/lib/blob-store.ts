// This deployment's own Blob store, for the two things the upload rules in
// image-uploads.ts cannot say without the server's environment: whether an
// address is in our store and not merely in somebody's, and what a file in
// it begins with. Server only: it reads the environment.
import { serverEnv } from "@/lib/env";
import { SIGNATURE_BYTES } from "@/lib/file-signatures";
import { isOwnUploadedBlobUrl } from "@/lib/image-uploads";

const BLOB_HOST_SUFFIX = ".public.blob.vercel-storage.com";

/**
 * The host our store's files are served from, read off the store's token,
 * whose third part is the store's id. Null with no token (a unit test, a
 * build), where there is no store to tell from another.
 */
export function ownStoreHost(): string | null {
  const token = serverEnv().BLOB_READ_WRITE_TOKEN ?? "";
  const store = /^vercel_blob_rw_([A-Za-z0-9]+)_/.exec(token)?.[1];
  return store ? `${store.toLowerCase()}${BLOB_HOST_SUFFIX}` : null;
}

/**
 * As isOwnUploadedBlobUrl, and the address is in this deployment's store.
 * The path alone proves nothing: every Blob store is public and anyone may
 * make one, with a folder named after someone else's user id in it, so a
 * file is the caller's upload only when it is under their folder of ours.
 */
export function isOwnStoreBlobUrl(value: string, userId: string): boolean {
  if (!isOwnUploadedBlobUrl(value, userId)) return false;
  const own = ownStoreHost();
  return own === null || new URL(value).hostname.toLowerCase().replace(/\.$/, "") === own;
}

/**
 * The first bytes of a file in the store, for checking it is the type it
 * was declared as (bytesMatchType), or null when it cannot be read. Only
 * ever called with an address isOwnStoreBlobUrl has passed.
 */
export async function blobStart(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url, { headers: { Range: `bytes=0-${SIGNATURE_BYTES - 1}` } });
    if (!response.ok || !response.body) return null;
    // A store that ignores the range sends the whole file; only its start is read.
    const reader = response.body.getReader();
    const start = new Uint8Array(SIGNATURE_BYTES);
    let length = 0;
    while (length < SIGNATURE_BYTES) {
      const part = await reader.read();
      if (part.done) break;
      const take = part.value.subarray(0, SIGNATURE_BYTES - length);
      start.set(take, length);
      length += take.length;
    }
    await reader.cancel();
    return start.subarray(0, length);
  } catch {
    return null;
  }
}
