import { describe, it, expect, vi, afterEach } from 'vitest'
import { computed, ref } from 'vue'

// The wrapper stores through walrus-storage-client's relay flow (`runBlobUpload`, tested in that package) with the person's wallet, and
// reads through its HTTP aggregator client. These tests pin what this app adds: which relay, gate and lifetime it passes, that the owner's
// wallet registers the blob, the refusals before any wallet prompt, and the end epoch read back from the owner's blobs.

// The relay flow's recorded calls and the owner's blobs the domain client lists.
const flow = {
  runBlobUpload: vi.fn(),
  savePendingCertify: vi.fn(),
  clearPendingCertify: vi.fn(),
}
const owned = vi.fn()
const accessFor = vi.fn(() => ({ kind: 'gated-access' }))

/** The configuration of a usable testnet with a gated relay, overridden per test. */
const BASE = {
  network: 'testnet',
  walrusNetwork: 'testnet',
  walrusRelay: 'https://relay.example.com',
  walrusPublicRelay: 'https://public-relay.example.com',
  relayGate: { gateId: '0xgate' },
  walrusAggregator: 'https://aggregator.example.com',
  walrusEpochs: 5,
}

/** Load the wrapper against a mocked configuration, wallet and client. */
async function load(cfg: Record<string, unknown>) {
  vi.resetModules()
  vi.doMock('../src/config.js', () => ({
    activeConfig: computed(() => ({ ...BASE, ...cfg })),
    WALRUS_MAX_UPLOAD_BYTES: 16,
    uploadRelayMaxTipMist: () => 5_000_000,
  }))
  vi.doMock('../src/wallet.js', () => ({
    buildExecutor: async () => ({ signAndExecute: vi.fn(), waitForTransaction: vi.fn() }),
    getSuiClient: () => ({ kind: 'sui-client' }),
    signPersonalMessage: vi.fn(),
  }))
  vi.doMock('@mysten/walrus-wasm/web/walrus_wasm_bg.wasm?url', () => ({ default: '/walrus.wasm' }))
  vi.doMock('@meddleware/walrus-storage-client/flow', () => ({
    ...flow,
    browserStorage: () => ({ kind: 'storage' }),
    pendingCertifyKey: (net: string, owner: string) => `${net}:${owner}`,
  }))
  vi.doMock('@meddleware/walrus-storage-client', () => ({
    createWalrusClient: () => ({ kind: 'walrus-client' }),
    fetchOwnedWalrusBlobs: owned,
  }))
  vi.doMock('@meddleware/walrus-storage-kit', () => ({ useGatedUpload: () => ({ accessFor }) }))
  return import('../src/walrus.js')
}

/** A relay-pass state: `true` holds a pass, `false` holds none. */
function pass(hasAccess: boolean | null) {
  return { gate: { gateId: '0xgate' }, hasAccess: ref(hasAccess), nftId: ref('0xnft'), singleUse: ref(false), buildConsume: vi.fn() }
}

// Forget the mocks between tests.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  vi.clearAllMocks()
})

const OWNER = '0x' + 'ab'.repeat(32)

/** A flow that lands the upload (reporting the Blob object) and finishes. */
function landing(blobObjectId = '0xobj') {
  flow.runBlobUpload.mockImplementation(async (deps: { onUploaded: (i: unknown) => void; onStatus: (p: unknown) => void }) => {
    deps.onStatus({ step: 'register', detail: 'Registering blob (approve in wallet)…' })
    deps.onUploaded({ blobId: 'B1', blobObjectId, certificate: 'c', deletable: false })
    return { blobId: 'B1', url: 'https://aggregator.example.com/v1/blobs/B1' }
  })
}

// Storing: through the relay with the owner's wallet, the gate's pass, the lifetime, the refusals and the end epoch.
describe('storeBlob', () => {
  // The owner's wallet registers (so it owns the Blob object), permanent, for the configured epochs, through the configured relay.
  it('stores through the relay with the owner as sender and owner, permanent, for the configured epochs', async () => {
    landing()
    owned.mockResolvedValue([{ objectId: '0xobj', endEpoch: 42 }])
    const { storeBlob } = await load({})
    const statuses: string[] = []
    const stored = await storeBlob(new Uint8Array([1, 2]), { owner: OWNER, access: pass(true) as never, onStatus: (m) => statuses.push(m) })
    expect(stored).toEqual({ blobId: 'B1', endEpoch: 42, blobObjectId: '0xobj' })
    const deps = flow.runBlobUpload.mock.calls[0]![0]
    expect(deps).toMatchObject({
      network: 'testnet',
      relayHost: 'https://relay.example.com',
      address: OWNER,
      epochs: 5,
      deletable: false,
      force: true,
      maxTipMist: 5_000_000,
      wasmUrl: '/walrus.wasm',
      access: { kind: 'gated-access' },
    })
    // The access is asked for this relay, with the public relay named so an upload through it never spends a use.
    expect(accessFor.mock.calls[0]![0]).toMatchObject({ relayHost: 'https://relay.example.com', publicHost: 'https://public-relay.example.com', address: OWNER })
    // The landed upload is kept so an unfinished certify can be completed later, under the owner's key.
    expect(flow.savePendingCertify.mock.calls[0]![1]).toBe(`testnet:${OWNER}`)
    expect(statuses).toContain('Registering blob (approve in wallet)…')
  })

  // The end epoch is best effort: a failed read leaves it out instead of failing a stored upload.
  it('leaves the end epoch out when the owner\'s blobs cannot be read', async () => {
    landing()
    owned.mockRejectedValue(new Error('node down'))
    const { storeBlob } = await load({})
    expect(await storeBlob(new Uint8Array([1]), { owner: OWNER, access: pass(true) as never })).toEqual({ blobId: 'B1', endEpoch: undefined, blobObjectId: '0xobj' })
  })

  // A switch mid-flight: the configuration the operation began with decides the relay and the lifetime.
  it('uses the configuration it is given, not the active one', async () => {
    landing()
    owned.mockResolvedValue([])
    const { storeBlob } = await load({ walrusRelay: 'https://active.example.com' })
    await storeBlob(new Uint8Array([1]), {
      owner: OWNER,
      access: pass(true) as never,
      config: { ...BASE, walrusRelay: 'https://started-on.example.com', walrusEpochs: 9 } as never,
    })
    expect(flow.runBlobUpload.mock.calls[0]![0]).toMatchObject({ relayHost: 'https://started-on.example.com', epochs: 9 })
  })

  // A gated relay without a pass would refuse the upload after the person paid to register: refused here, before any wallet prompt.
  it('refuses to start on a gated relay when the wallet holds no pass', async () => {
    const { storeBlob } = await load({})
    await expect(storeBlob(new Uint8Array([1]), { owner: OWNER, access: pass(false) as never })).rejects.toThrow(/needs a relay pass/)
    expect(flow.runBlobUpload).not.toHaveBeenCalled()
  })

  // An open relay (testnet without a gate) needs no pass.
  it('stores through an open relay without a pass', async () => {
    landing()
    owned.mockResolvedValue([])
    const { storeBlob } = await load({ relayGate: null })
    await storeBlob(new Uint8Array([1]), { owner: OWNER, access: pass(null) as never })
    expect(flow.runBlobUpload).toHaveBeenCalledTimes(1)
  })

  // A network without Walrus storage: a person reads "not available", the developer the cause.
  it('tells a person it is unavailable, and the developer why, when no relay is usable', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { storeBlob } = await load({ network: 'localnet', walrusNetwork: null, walrusRelay: '' })
    const failure = await storeBlob(new Uint8Array([1]), { owner: OWNER, access: pass(true) as never }).catch((e: Error) => e)
    expect((failure as Error).message).not.toMatch(/VITE_|relay/i)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('no Walrus upload relay'))
    expect(flow.runBlobUpload).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  // The size cap is checked before any wallet prompt, so an oversized file costs nothing.
  it('refuses a ciphertext over the upload cap before any wallet prompt', async () => {
    const { storeBlob } = await load({})
    await expect(storeBlob(new Uint8Array(17), { owner: OWNER, access: pass(true) as never })).rejects.toThrow(/at most 16 bytes/)
    expect(flow.runBlobUpload).not.toHaveBeenCalled()
  })
})

// Reading: the network's aggregator, with the strict consistency check.
describe('readBlob', () => {
  it('reads from the network aggregator with a strict consistency check', async () => {
    const fetchSpy = vi.fn(async () => new Response(new Uint8Array([7])))
    vi.stubGlobal('fetch', fetchSpy)
    const { readBlob } = await load({})
    expect(await readBlob('abc')).toEqual(new Uint8Array([7]))
    const [url] = fetchSpy.mock.calls[0] as unknown as [URL]
    expect(url.origin).toBe('https://aggregator.example.com')
    expect(url.searchParams.get('strict_consistency_check')).toBe('true')
  })

  it('reads from the aggregator it is given, not the active one', async () => {
    const fetchSpy = vi.fn(async () => new Response(new Uint8Array([7])))
    vi.stubGlobal('fetch', fetchSpy)
    const { readBlob } = await load({})
    await readBlob('abc', { network: 'testnet', walrusAggregator: 'https://started-on.example.com' })
    const [url] = fetchSpy.mock.calls[0] as unknown as [URL]
    expect(url.origin).toBe('https://started-on.example.com')
  })
})
