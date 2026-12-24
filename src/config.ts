// Configuration. The network is wallet-adapter's shared runtime selector (the standalone build
// selects VITE_NETWORK in main.ts; embedded, the host's selector rules). Everything network-specific
// is resolved for that network:
//   - package ids (sealed_storage, access_gate) come from the published `deployments` — never env;
//   - the key-server committee, threshold and Walrus endpoints are deployment settings baked in as
//     VITE_*_{NET} build vars, with Mysten defaults where they exist;
//   - the ciphertext is stored through a Walrus upload relay with the person's own wallet (D167): the relay host, its access gate
//     (VITE_ACCESS_GATE_ID_{NET}, the same gate the Walrus Storage tool uses) and the tip ceiling are build settings too.
// A configuration fault is shown to a person as a plain "not available right now" (`./availability.js`); the technical cause (which
// variable) is `problemCause`, logged to the console for the developer.
import { computed, watch } from 'vue'
import { committeeServerConfigs, sealCommittee, type KeyServerConfig } from '@meddleware/sealed-storage-client'
import { SEAL_POLICIES_DEPLOYMENTS, type SealPoliciesDeployment } from '@meddleware/sealed-storage-client/deployments'
import { ACCESS_GATE_DEPLOYMENTS, type AccessGateDeployment } from '@meddleware/access-gate-client/deployments'
// The relay's public hosts, the gate configuration pinned to the published deployment, and the https check the Walrus Storage tool uses.
import { MAX_TIP_MIST, PUBLIC_WALRUS_RELAY_HOSTS, relayGateConfig, requireHttpsHost, type RelayGateConfig, type WalrusNetwork } from '@meddleware/walrus-storage-kit'
import { isValidSuiObjectId } from '@mysten/sui/utils'
import { errorMessage } from '@meddleware/web-utils'
import { useNetwork } from '@meddleware/wallet-adapter'
import { withRuntimeEnv } from '@meddleware/ui'
import { notAvailableNow, notAvailableOn } from './availability.js'

/** A source of build-time settings: Vite's `import.meta.env`, or a test's table. */
type EnvSource = Record<string, string | undefined>
// Build-time values, with the runtime endpoint overrides (/runtime-config.json, ADR-0005) on top.
const env: EnvSource = withRuntimeEnv((import.meta as unknown as { env?: EnvSource }).env ?? {})

/** The active network (read-only ref). */
export const network = useNetwork().network

/** The network as the explorer links know it (wallet-adapter's: a network the explorer does not serve links to testnet). */
export const explorerNetwork = useNetwork().explorerNetwork

/** An own-property lookup: a caller-supplied key such as `constructor` never resolves to a prototype member. */
function own<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined
}

/** Split a comma-separated setting into its trimmed, non-empty items. */
function csv(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}

/** A network's default key-server committee: the servers (with their aggregator URLs) and the threshold. */
interface ServerDefaults {
  servers: readonly KeyServerConfig[]
  threshold: number
}

/**
 * Key-server defaults (workspace ADR-0002). Testnet: Mysten's decentralized committee (via its
 * aggregator) plus Mysten's two Open-mode servers, threshold 2 — read from sealed-storage-client's
 * `SEAL_COMMITTEES.testnet`, the one record of those ids (FU-0062), not typed here. Mainnet (D24):
 * three keyless Open-mode servers run by independent providers of key servers — Overclock, NodeInfra,
 * H2O Nodes — at threshold 2, so no single one can decrypt and one may be down. No server needs an
 * API key, so none is ever configured in the bundle. A committee behind an aggregator counts as ONE server.
 */
const testnetCommittee = sealCommittee('testnet')
const SERVER_DEFAULTS: Record<string, ServerDefaults> = {
  testnet: { servers: committeeServerConfigs(testnetCommittee), threshold: testnetCommittee.threshold },
  // TODO(FU-0062): these ids move into sealed-storage-client's `SEAL_COMMITTEES.mainnet` at the mainnet publication (the client's
  // mainnet entry is `undefined` until then); then this entry is replaced by `sealCommittee('mainnet')` like testnet.
  mainnet: {
    servers: [
      { objectId: '0x145540d931f182fef76467dd8074c9839aea126852d90d18e1556fcbbd1208b6', weight: 1 }, // Overclock (Open)
      { objectId: '0x1afb3a57211ceff8f6781757821847e3ddae73f64e78ec8cd9349914ad985475', weight: 1 }, // NodeInfra (Open)
      { objectId: '0x4a65b4ff7ba8f4b538895ee35959f982a95f0db7e2a202ec989d261ea927286a', weight: 1 }, // H2O Nodes (Open)
    ],
    threshold: 2,
  },
}

/**
 * Walrus aggregators, which serve the ciphertext back for decryption (reading is free and needs no wallet). Storing goes through an
 * upload relay instead (below): Walrus runs no public publisher on mainnet, and a publisher would pay for everyone's storage (D167).
 */
const WALRUS_AGGREGATORS: Record<string, string> = {
  testnet: 'https://aggregator.walrus-testnet.walrus.space',
  mainnet: 'https://aggregator.walrus-mainnet.walrus.space',
}

/** The networks Walrus storage exists on; any other (localnet) cannot store. */
function walrusNetworkOf(net: string): WalrusNetwork | null {
  return net === 'testnet' || net === 'mainnet' ? net : null
}

/** The upload relay for a network: `VITE_WALRUS_RELAY_{NET}` (the Meddleware relay, which collects the tip), else the public Walrus relay. */
function relayHostFor(net: WalrusNetwork, envSource: EnvSource): string {
  return envSource[`VITE_WALRUS_RELAY_${net.toUpperCase()}`] || PUBLIC_WALRUS_RELAY_HOSTS[net]
}

/**
 * The relay's access gate for a network, or null when none is set. Only the gate id and the soulbound flag are settings; the package and
 * `PlatformConfig` come from the published `access_gate` deployment (`relayGateConfig` refuses anything else), and the price is read from
 * the gate on the chain. Throws with the cause when the setting cannot be honoured.
 */
function relayGateFor(net: WalrusNetwork, envSource: EnvSource): RelayGateConfig | null {
  const NET = net.toUpperCase()
  const gateId = envSource[`VITE_ACCESS_GATE_ID_${NET}`]
  if (!gateId) return null
  // A malformed id is a setting fault, reported before the deployment lookup so the cause names the variable.
  if (!isValidSuiObjectId(gateId)) throw new Error(`VITE_ACCESS_GATE_ID_${NET} is not a Sui object id: "${gateId}"`)
  return relayGateConfig(net, { gateId, soulbound: envSource[`VITE_ACCESS_GATE_SOULBOUND_${NET}`] === 'true' })
}

/**
 * Default relay tip ceiling (MIST) when `VITE_UPLOAD_RELAY_MAX_TIP_MIST` is unset: the kit's, which is the cost model's (workspace
 * docs/economics/COST_MODEL.md section 6.5), so a re-pricing changes one package, not this app. The relay asks for its published tip;
 * this only stops a relay that asks for more.
 */
export const DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST = Number(MAX_TIP_MIST)

/** The tip ceiling from `VITE_UPLOAD_RELAY_MAX_TIP_MIST`; a missing, non-positive or unparseable value is the default. */
export function uploadRelayMaxTipMist(envSource: EnvSource = env): number {
  const parsed = Number(envSource.VITE_UPLOAD_RELAY_MAX_TIP_MIST)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST
}

/** Walrus accepts 1..53 storage epochs per store/extend. */
export const WALRUS_MAX_EPOCHS = 53

/** Default ciphertext lifetime in Walrus storage epochs. */
export const DEFAULT_WALRUS_EPOCHS = 5

/**
 * The storage lifetime in epochs from a raw `VITE_WALRUS_EPOCHS` value: a missing value is the
 * default; anything that is not an integer in 1..53 is an error (Walrus would refuse it).
 */
export function parseWalrusEpochs(raw: string | undefined): { epochs: number; error: string | null } {
  if (raw === undefined || raw.trim() === '') return { epochs: DEFAULT_WALRUS_EPOCHS, error: null }
  const n = Number(raw)
  if (!/^\d+$/.test(raw.trim()) || !Number.isInteger(n) || n < 1 || n > WALRUS_MAX_EPOCHS) {
    return { epochs: DEFAULT_WALRUS_EPOCHS, error: `VITE_WALRUS_EPOCHS must be an integer in [1, ${WALRUS_MAX_EPOCHS}]; got "${raw}"` }
  }
  return { epochs: n, error: null }
}

/**
 * The threshold error for a committee, or null when the pair is valid. A threshold no committee could
 * meet (or a non-integer one) is reported instead of failing at the first decrypt.
 */
export function thresholdError(threshold: number, servers: readonly { weight?: number }[]): string | null {
  const total = servers.reduce((sum, s) => sum + (s.weight ?? 1), 0)
  if (servers.length === 0) return null // no committee — reported as its own problem
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > total) {
    return `The Seal threshold must be an integer in [1, ${total}] for ${servers.length} configured server(s); got ${threshold}`
  }
  return null
}

/**
 * Who could decrypt content sealed on a network. `independent` (the default): key servers run by
 * parties other than whoever hosts this app, at a threshold no single one meets. `operator`: the
 * host's own key server is in use (the ADR-0002 fallback), so the host could decrypt; the view says
 * so. (The values are the build setting's; a person reads "Meddleware" there.)
 */
export type KeyCustody = 'independent' | 'operator'

/** Everything sealing needs on one network. */
export interface SealConfig {
  network: string
  /** The `sealed_storage` deployment, or null where none is recorded. */
  seal: SealPoliciesDeployment | null
  /** The `access_gate` original id ('' where none is recorded; gate suggestions are then off). */
  accessGateOriginalId: string
  servers: KeyServerConfig[]
  threshold: number
  custody: KeyCustody
  /** The network as Walrus knows it, or null where Walrus storage does not exist (then `problem` is set). */
  walrusNetwork: WalrusNetwork | null
  /** The upload relay the ciphertext is stored through ('' where none applies). */
  walrusRelay: string
  /** The relay's public fallback host: an upload through it is never gated ('' where none applies). */
  walrusPublicRelay: string
  /** The relay's access gate, or null for an open relay (testnet without a gate setting). */
  relayGate: RelayGateConfig | null
  walrusAggregator: string
  /** Storage epochs for the ciphertext (`VITE_WALRUS_EPOCHS`, default 5). Meaningless when `problem` is set. */
  walrusEpochs: number
  /** Why sealing is unavailable on this network, in words for a person, or null when it is configured. */
  problem: string | null
  /** The technical cause of a configuration fault (which setting), for the console and the developer; null when there is none. */
  problemCause: string | null
}

/**
 * The technical cause of a configuration fault on a network that has a deployment, or null when the
 * configuration is usable (pure). Names the build variables, so it is for the console, never the page.
 */
export function configCause(c: {
  network: string
  /** The raw `VITE_SEAL_KEY_CUSTODY_{NET}` value. */
  rawCustody: string
  epochsError: string | null
  servers: readonly { weight?: number }[]
  threshold: number
  /** Why the relay or its gate cannot be used (a host that is not https, a gate setting that cannot be honoured), or null. */
  relayError: string | null
  /** Whether a relay gate is configured. */
  gated: boolean
}): string | null {
  const NET = c.network.toUpperCase()
  if (c.rawCustody !== 'independent' && c.rawCustody !== 'operator') {
    return `VITE_SEAL_KEY_CUSTODY_${NET} must be "independent" or "operator"; got "${c.rawCustody}"`
  }
  if (c.epochsError) return c.epochsError
  if (c.servers.length === 0) {
    return `No Seal key servers are configured on ${c.network}: set VITE_SEAL_SERVER_OBJECT_IDS_${NET} (and VITE_SEAL_AGGREGATOR_URLS_${NET} for a committee).`
  }
  const threshold = thresholdError(c.threshold, c.servers)
  if (threshold) return `${threshold} (VITE_SEAL_THRESHOLD_${NET})`
  if (c.relayError) return c.relayError
  // Mainnet stores only through the gated relay (D167, D168): an open relay would take uploads without the pass and its platform commission.
  if (c.network === 'mainnet' && !c.gated) {
    return `VITE_ACCESS_GATE_ID_${NET} is not set: on mainnet Sealed Storage stores only through the gated upload relay (the gate the Walrus Storage tool uses).`
  }
  return null
}

/** Resolve the configuration for `net` (pure; `envSource` is injectable for tests). */
export function sealConfig(net: string, envSource: EnvSource = env): SealConfig {
  const NET = net.toUpperCase()
  const netEnv = (base: string) => envSource[`${base}_${NET}`]
  const seal = own(SEAL_POLICIES_DEPLOYMENTS as Record<string, SealPoliciesDeployment>, net) ?? null
  const accessGate = own(ACCESS_GATE_DEPLOYMENTS as Record<string, AccessGateDeployment>, net) ?? null

  const defaults = own(SERVER_DEFAULTS, net)
  const envIds = csv(netEnv('VITE_SEAL_SERVER_OBJECT_IDS'))
  const envAggs = csv(netEnv('VITE_SEAL_AGGREGATOR_URLS'))
  // Never an API key: a key in a VITE_* var ships in the public bundle (sealed-storage-ui audit I5).
  // Ids from the build replace the defaults (weight 1 each); aggregator URLs from the build replace the default ones, by position.
  const baseServers: readonly KeyServerConfig[] = envIds.length ? envIds.map((objectId) => ({ objectId, weight: 1 })) : (defaults?.servers ?? [])
  const servers: KeyServerConfig[] = baseServers.map((s, i) => ({
    objectId: s.objectId,
    weight: s.weight,
    aggregatorUrl: envAggs.length ? envAggs[i] : s.aggregatorUrl,
  }))
  const rawThreshold = netEnv('VITE_SEAL_THRESHOLD')
  const threshold = rawThreshold ? Number(rawThreshold) : (defaults?.threshold ?? 1)

  const rawCustody = netEnv('VITE_SEAL_KEY_CUSTODY') ?? 'independent'
  const custody: KeyCustody = rawCustody === 'operator' ? 'operator' : 'independent'

  const lifetime = parseWalrusEpochs(envSource.VITE_WALRUS_EPOCHS)
  // The relay and its gate: a fault here is a setting this site cannot serve, kept as the cause rather than thrown.
  const walrusNetwork = walrusNetworkOf(net)
  let walrusRelay = ''
  let relayGate: RelayGateConfig | null = null
  let relayError: string | null = null
  if (walrusNetwork) {
    walrusRelay = relayHostFor(walrusNetwork, envSource)
    try {
      requireHttpsHost(walrusRelay, `VITE_WALRUS_RELAY_${NET}`)
      relayGate = relayGateFor(walrusNetwork, envSource)
    } catch (e) {
      relayError = errorMessage(e)
    }
  }
  // No recorded deployment (or no Walrus on this network) is the plain "not available on <network>" (nothing is wrong); a deployment this
  // site cannot serve is a configuration fault, which a person reads as "not available right now" while the cause goes to the console.
  const problemCause =
    seal && walrusNetwork
      ? configCause({ network: net, rawCustody, epochsError: lifetime.error, servers, threshold, relayError, gated: relayGate !== null })
      : null
  const problem = !seal || !walrusNetwork ? notAvailableOn(net) : problemCause ? notAvailableNow(net) : null

  return {
    network: net,
    seal,
    accessGateOriginalId: accessGate?.originalId ?? '',
    servers,
    threshold,
    custody,
    walrusNetwork,
    walrusRelay,
    walrusPublicRelay: walrusNetwork ? PUBLIC_WALRUS_RELAY_HOSTS[walrusNetwork] : '',
    relayGate,
    walrusAggregator: netEnv('VITE_WALRUS_AGGREGATOR') || own(WALRUS_AGGREGATORS, net) || '',
    walrusEpochs: lifetime.epochs,
    problem,
    problemCause,
  }
}

/**
 * The aggregator URL for a committee server on `net`, from the current configuration or the
 * defaults (independent servers publish their URL on-chain and need none). Used to reach the servers
 * an older ciphertext was sealed to.
 */
export function aggregatorUrlFor(net: string, objectId: string, envSource: EnvSource = env): string | undefined {
  const norm = (id: string) => `0x${id.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`
  const fromConfig = sealConfig(net, envSource).servers.find((s) => norm(s.objectId) === norm(objectId))
  if (fromConfig?.aggregatorUrl) return fromConfig.aggregatorUrl
  return own(SERVER_DEFAULTS, net)?.servers.find((s) => norm(s.objectId) === norm(objectId))?.aggregatorUrl
}

/** The configuration for the active network. */
export const activeConfig = computed(() => sealConfig(network.value))

// A configuration fault is told to the developer once per cause (a person sees only "not available right now").
const reported = new Set<string>()
watch(
  activeConfig,
  (c) => {
    if (!c.problemCause || reported.has(c.problemCause)) return
    reported.add(c.problemCause)
    console.error(`sealed-storage-ui: Sealed Storage is unavailable on ${c.network} (${c.problemCause})`)
  },
  { immediate: true },
)

/**
 * Largest ciphertext the app stores. The browser holds the file, its ciphertext and the encoded slivers in memory at once, so the default
 * stays at 10 MiB; a deployment may allow more via VITE_WALRUS_MAX_UPLOAD_BYTES (the relay's own limit still applies).
 */
export const WALRUS_MAX_UPLOAD_BYTES = Number(env.VITE_WALRUS_MAX_UPLOAD_BYTES || String(10 * 1024 * 1024))

/** Optional read-indexer for sealed-content discovery (display data; falls back to the full node). */
export const INDEXER_URL: string = env.VITE_INDEXER_URL || ''
