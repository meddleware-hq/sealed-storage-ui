// End-to-end build only (`vite build --mode e2e` aliases `@meddleware/walrus-storage-client/flow` to this file; no other build contains it).
// Storing for real needs a funded wallet, WAL, a relay and storage nodes, so the upload is stood in for: `runBlobUpload` reports each phase
// of the real flow, says where the Blob object landed and returns a fixed blob id. Everything else of the module is the real code (the
// access-gate kit imports it), reached through `@e2e-real/walrus-flow`, which the same build points at the real file. The flow itself is
// tested in walrus-storage-client; the browser tests check this app's steps around it.
import type { RunBlobUploadDeps, BlobUploadResult } from '@e2e-real/walrus-flow'
import { E2E_BLOB } from './e2e-data.js'

export * from '@e2e-real/walrus-flow'

/** The stand-in upload: the phases a person sees, the Blob object owned by the wallet, and the fixed blob id. */
export async function runBlobUpload(deps: RunBlobUploadDeps): Promise<BlobUploadResult> {
  deps.onStatus({ step: 'encode', detail: 'Encoding…' })
  deps.onStatus({ step: 'register', detail: 'Registering blob (approve in wallet)…' })
  deps.onStatus({ step: 'upload', detail: 'Uploading to the relay…' })
  deps.onUploaded?.({ blobId: E2E_BLOB.id, blobObjectId: E2E_BLOB.object, certificate: 'e2e stand-in certificate', deletable: deps.deletable ?? false })
  deps.onStatus({ step: 'certify', detail: 'Certifying (approve in wallet)…' })
  deps.onCertified?.(E2E_BLOB.object)
  return { blobId: E2E_BLOB.id, url: `https://aggregator.walrus-testnet.walrus.space/v1/blobs/${E2E_BLOB.id}` }
}
