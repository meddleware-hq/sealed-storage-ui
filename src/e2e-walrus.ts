// End-to-end build only (`vite build --mode e2e` aliases the `@meddleware/walrus-storage-client` root to this file; no other build contains
// it). After an upload the app reads the new Blob object's end epoch from the owner's blobs; the stub chain holds no Walrus system object,
// so the two calls that read are stood in for, returning the object the stand-in upload "registered".
import { E2E_BLOB } from './e2e-data.js'

/** No client is needed: the stand-in list below reads nothing. */
export function createWalrusClient(): Record<string, never> {
  return {}
}

/** The owner's blobs: the one the stand-in upload registered, with its end epoch. */
export async function fetchOwnedWalrusBlobs(): Promise<Array<{ objectId: string; blobId: string; endEpoch: number }>> {
  return [{ objectId: E2E_BLOB.object, blobId: E2E_BLOB.id, endEpoch: E2E_BLOB.endEpoch }]
}
