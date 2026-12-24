// SealedStorageView with its wiring mocked, for the tests that drive it: the network and the account are refs a test switches mid-operation,
// and every slow dependency is a mock a test settles by hand.
import { vi } from 'vitest'
import { computed, ref } from 'vue'
import { mount } from '@vue/test-utils'

/** A gate id and its owner, as the mocks report them. */
export const GATE = `0x${'a1'.repeat(32)}`
/** The gate's owner, as the mocked chain reports it. */
export const GATE_OWNER = `0x${'0b'.repeat(32)}`

/** deferred(): a promise a test settles by hand, to hold an operation in flight. */
export function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A minimal access-gate policy provider: one required field, the gate id. */
export const nftProvider = {
  type: 'nft-gate',
  describe: () => ({
    type: 'nft-gate',
    label: 'Access-gate pass',
    help: 'help',
    encryptFields: [{ name: 'gateId', label: 'Access gate ID', kind: 'objectId', required: true }],
    decryptFields: [],
  }),
}

/** What a test chooses about the mounted view: the network, the account and what each mocked dependency does. */
export interface Setup {
  network: string
  address: string | null
  /** The page's query string, for the `?gate=` link. */
  search?: string
  problem?: string | null
  /** Use the real `config.ts` (a test sets its environment by mocking `withRuntimeEnv`) instead of the mock: `network`, `problem` and `custody` are then ignored. */
  realConfig?: boolean
  custody?: 'independent' | 'operator'
  providers?: unknown[]
  /** Accept any pasted manifest as valid (the schema guard is tested on its own). */
  trustManifests?: boolean
  /** The relay pass: `held` or `none` on a gated relay (a stand-in state), unset for the open relay the real composable gives with no gate. */
  pass?: 'held' | 'none'
}

/** mountView(setup): mount the view with its wiring mocked; returns the wrapper and the controls a test needs. */
export async function mountView(setup: Setup = { network: 'testnet', address: '0xowner' }) {
  vi.resetModules()
  const network = ref(setup.network)
  const address = ref<string | null>(setup.address)
  const cfgFor = (n: string) => ({
    network: n,
    problem: setup.problem ?? null,
    custody: setup.custody ?? 'independent',
    threshold: 2,
    walrusEpochs: 5,
    walrusNetwork: n === 'testnet' || n === 'mainnet' ? n : null,
    walrusRelay: `https://relay.${n}.example`,
    walrusPublicRelay: `https://public-relay.${n}.example`,
    relayGate: null,
    walrusAggregator: `https://aggregator.${n}.example`,
    seal: setup.problem ? null : { originalId: '0x1', publishedAt: '0x1', policyConfigId: '0x2' },
  })
  const encrypt = vi.fn()
  const decrypt = vi.fn()
  const storeBlob = vi.fn()
  const readBlob = vi.fn()
  const gateOperatorsFor = vi.fn(async () => [GATE_OWNER])
  const discoverSealedContent = vi.fn()
  const signAndExecute = vi.fn()
  const resealCiphertext = vi.fn()
  if (setup.realConfig) vi.doMock('../../src/config.js', async (importOriginal) => importOriginal())
  else vi.doMock('../../src/config.js', () => ({
    network,
    explorerNetwork: computed(() => 'testnet'),
    activeConfig: computed(() => cfgFor(network.value)),
  }))
  vi.doMock('../../src/wallet.js', () => ({
    useWallet: () => ({ account: computed(() => (address.value ? { address: address.value } : null)) }),
    getSuiClient: () => ({}),
    signPersonalMessage: vi.fn(),
    signAndExecute,
  }))
  vi.doMock('../../src/seal.js', () => ({
    registry: computed(() => ({ list: () => setup.providers ?? [nftProvider] })),
    getSealController: vi.fn(async () => ({ encrypt, decrypt })),
    clearSealSessions: vi.fn(),
    resealCiphertext,
  }))
  vi.doMock('../../src/walrus.js', () => ({ storeBlob, readBlob }))
  // A gated relay: a stand-in pass state (the kit's own state is tested in walrus-storage-kit), provided and injected as the real one is.
  const purchase = vi.fn()
  if (setup.pass) {
    const { provide, inject, shallowRef } = await import('vue')
    const state = {
      gateConfigured: true,
      gate: { gateId: '0xgate' },
      hasAccess: ref(setup.pass === 'held'),
      nftId: ref('0xnft'),
      singleUse: ref(false),
      // Terms as the chain would give them, so the prompt's button is enabled.
      terms: ref({
        network: 'testnet',
        gateId: '0xgate',
        priceMist: 5_000_000n,
        operator: { address: '0xop', mist: 4_000_000n },
        platform: { address: '0xplat', mist: 1_000_000n },
        paused: false,
        soulbound: false,
        defaultUses: 10n,
      }),
      termsError: ref(null),
      termsLoading: ref(false),
      purchaseError: ref(null),
      loadTerms: vi.fn(),
    }
    const access = {
      // A shallow ref, as the real composable's computed: the refs inside the state stay refs.
      state: shallowRef(state),
      checking: ref(false),
      needsPass: computed(() => !state.hasAccess.value),
      purchasing: ref(false),
      purchase,
      refresh: vi.fn(),
    }
    vi.doMock('../../src/composables/useRelayAccess.js', () => ({
      createRelayAccess: () => access,
      provideRelayAccess: (a: unknown) => provide('relay-access', a),
      useRelayAccess: () => inject('relay-access'),
    }))
  }
  vi.doMock('../../src/sealed-content.js', () => ({ discoverSealedContent, gateOperatorsFor }))
  if (setup.trustManifests) {
    vi.doMock('../../src/manifest-guard.js', () => ({
      checkManifestForNetwork: (text: string) => {
        try {
          return { manifest: text.trim() ? JSON.parse(text) : null, error: null }
        } catch {
          return { manifest: null, error: 'Invalid manifest.' }
        }
      },
    }))
  }
  if (setup.search) window.history.replaceState({}, '', setup.search)
  const { default: SealedStorageView } = await import('../../src/components/SealedStorageView.vue')
  const { default: EncryptPanel } = await import('../../src/components/EncryptPanel.vue')
  const { default: UnlockPanel } = await import('../../src/components/UnlockPanel.vue')
  const { default: DecryptPanel } = await import('../../src/components/DecryptPanel.vue')
  const wrapper = mount(SealedStorageView, { global: { stubs: { WalletGuard: { template: '<div><slot /></div>' } } } })
  const panel = (c: unknown) => (wrapper.findComponent(c as never).vm as any)
  return {
    wrapper,
    encryptPanel: () => panel(EncryptPanel),
    unlockPanel: () => panel(UnlockPanel),
    decryptPanel: () => panel(DecryptPanel),
    network,
    address,
    encrypt,
    decrypt,
    storeBlob,
    readBlob,
    purchase,
    gateOperatorsFor,
    discoverSealedContent,
    signAndExecute,
    resealCiphertext,
  }
}

/** file(): a small file for the Encrypt step. */
export function file() {
  return new File([new Uint8Array([1, 2, 3])], 'secret.txt')
}

/** The failure notice the view shows, if any. */
/** alertText(wrapper): the text of the first alert. */
export const alertText = (wrapper: ReturnType<typeof mount>) => wrapper.find('[role="alert"]').text()
