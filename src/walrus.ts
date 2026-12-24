// Ciphertext storage on Walrus. Storing goes through a Walrus upload relay with the person's own wallet (D167): the wallet registers the
// blob (so the `Blob` object is the person's from the start), pays the network fee in SUI, the storage in WAL and the relay's tip, and,
// where the relay is gated, spends one use of the person's relay pass first. That is walrus-storage-client's `runBlobUpload`, the same
// flow the Walrus Storage tool runs, so the platform carries no storage cost and runs no publisher. Reading back goes through an aggregator
// over HTTP (free, no wallet). The blob is opaque (already Seal-encrypted). Callers that await across a network switch pass the
// configuration they started with, so a late call never reaches the new network.
import walrusWasmUrl from '@mysten/walrus-wasm/web/walrus_wasm_bg.wasm?url'
import { readBlob as readViaAggregator } from '@meddleware/walrus-storage-client/http'
import {
  browserStorage,
  clearPendingCertify,
  pendingCertifyKey,
  runBlobUpload,
  savePendingCertify,
  type UploadProgress,
} from '@meddleware/walrus-storage-client/flow'
import { useGatedUpload, type AccessGateState } from '@meddleware/walrus-storage-kit'
import { notAvailableNow } from './availability.js'
import { activeConfig, uploadRelayMaxTipMist, WALRUS_MAX_UPLOAD_BYTES, type SealConfig } from './config.js'
import { buildExecutor, getSuiClient, signPersonalMessage } from './wallet.js'

/** A stored ciphertext: its blob id and, when the chain could be read back, the last epoch it is stored for. */
export interface StoredBlob {
  blobId: string
  /** End epoch of the storage reservation, as the `Blob` object records it: the content is unrecoverable from then unless the object is extended. */
  endEpoch?: number
  /** The `Blob` object, registered by the person's own wallet; its holder can extend the lifetime. */
  blobObjectId?: string
}

/** The parts of a network's configuration storing reads, as they were when the operation began. */
export type StoreConfig = Pick<SealConfig, 'network' | 'walrusNetwork' | 'walrusRelay' | 'walrusPublicRelay' | 'walrusEpochs' | 'relayGate'>

/** What storing needs besides the bytes. */
export interface StoreOptions {
  /** The connected account: it signs, pays and owns the `Blob` object. */
  owner: string
  /** The relay-pass state of the configuration's network (the view keeps one per network). */
  access: AccessGateState
  /** The configuration the operation started with (default: the active one). */
  config?: StoreConfig
  /** Progress in words, for the live status line. */
  onStatus?: (message: string) => void
}

/** The one sentence a person reads for each phase of the upload; the flow's own wording is used when it gives one. */
function progressText(p: UploadProgress): string {
  return p.detail ?? `Storing on Walrus (${p.step})…`
}

/**
 * The end epoch of the `Blob` object the wallet just registered, from the owner's blobs as the domain client reads and validates them; null
 * when it cannot be read (best effort: the result then shows the lifetime in epochs only). The package root carries the wasm, so it is
 * imported here, after the upload has loaded it anyway.
 */
async function readEndEpoch(network: 'testnet' | 'mainnet', owner: string, blobObjectId: string): Promise<number | null> {
  try {
    const { createWalrusClient, fetchOwnedWalrusBlobs } = await import('@meddleware/walrus-storage-client')
    const owned = await fetchOwnedWalrusBlobs(getSuiClient(), createWalrusClient({ network, wasmUrl: walrusWasmUrl }), owner)
    return owned.find((b) => b.objectId === blobObjectId)?.endEpoch ?? null
  } catch {
    return null
  }
}

/**
 * Store the ciphertext through the network's upload relay for `config.walrusEpochs` epochs, with the owner's wallet registering, paying
 * for and certifying it. Returns the blob id, the `Blob` object and its end epoch. Throws, in words for a person, when the network cannot
 * store, the ciphertext is too large, or a gated relay is configured and the wallet holds no pass.
 */
export async function storeBlob(bytes: Uint8Array, opts: StoreOptions): Promise<StoredBlob> {
  const cfg = opts.config ?? activeConfig.value
  if (!cfg.walrusNetwork || !cfg.walrusRelay) {
    // Nothing a person can change: they read "not available right now"; the cause is for the developer.
    console.error(`sealed-storage-ui: no Walrus upload relay is usable on ${cfg.network}.`)
    throw new Error(notAvailableNow(cfg.network))
  }
  // Checked before any wallet prompt, so an oversized file costs nothing.
  if (bytes.length > WALRUS_MAX_UPLOAD_BYTES) {
    throw new Error(`The encrypted file is ${bytes.length} bytes; this tool stores at most ${WALRUS_MAX_UPLOAD_BYTES} bytes.`)
  }
  // A gated relay refuses an upload without a pass, after the person has paid to register: refuse here instead (the view asks for a pass first).
  if (cfg.relayGate && opts.access.hasAccess.value !== true) {
    throw new Error('Storing needs a relay pass. Get one above, then try again.')
  }
  const network = cfg.walrusNetwork
  const executor = await buildExecutor()
  // Browser storage that never throws: the pass's single-use consume and an unfinished certify are kept there between attempts.
  const storage = browserStorage()
  const access = useGatedUpload(opts.access).accessFor({
    relayHost: cfg.walrusRelay,
    publicHost: cfg.walrusPublicRelay || undefined,
    address: opts.owner,
    network,
    executor,
    sign: signPersonalMessage,
    onStatus: (p) => opts.onStatus?.(progressText(p)),
    storage,
  })
  // The Blob object the wallet registers, learnt when the upload lands (the flow's result names only the blob).
  let blobObjectId: string | undefined
  const result = await runBlobUpload({
    bytes,
    network,
    relayHost: cfg.walrusRelay,
    address: opts.owner,
    wasmUrl: walrusWasmUrl,
    maxTipMist: uploadRelayMaxTipMist(),
    epochs: cfg.walrusEpochs,
    // Permanent, as before: the person extends the lifetime; nobody can delete the ciphertext early by mistake.
    deletable: false,
    // A ciphertext carries a fresh Seal identity, so it can never match a blob the wallet already owns: no precheck.
    force: true,
    executor,
    suiClient: getSuiClient(),
    access,
    onStatus: (p) => opts.onStatus?.(progressText(p)),
    // An upload that landed but was not certified can be finished later from the Walrus Storage tool's My Blobs (same key, same origin).
    onUploaded: (info) => {
      blobObjectId = info.blobObjectId
      savePendingCertify(storage, pendingCertifyKey(network, opts.owner), info)
    },
    onCertified: (id) => clearPendingCertify(storage, pendingCertifyKey(network, opts.owner), id),
  })
  const endEpoch = blobObjectId ? await readEndEpoch(network, opts.owner, blobObjectId) : null
  return { blobId: result.blobId, endEpoch: endEpoch ?? undefined, blobObjectId }
}

/** Read the ciphertext back, with the aggregator's strict consistency check. */
export function readBlob(
  blobId: string,
  config: Pick<SealConfig, 'network' | 'walrusAggregator'> = activeConfig.value,
): Promise<Uint8Array> {
  if (!config.walrusAggregator) {
    console.error(`sealed-storage-ui: no Walrus aggregator is configured for ${config.network}.`)
    throw new Error(notAvailableNow(config.network))
  }
  return readViaAggregator(blobId, { aggregator: config.walrusAggregator })
}
