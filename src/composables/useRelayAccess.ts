// The relay pass for storing ciphertext through a gated Walrus upload relay (D167): one access-gate state per network (the gate is a
// per-network setting), whether the connected wallet holds a pass, and buying one. The view creates it once and provides it; the Encrypt
// and Decrypt (re-seal) panels inject it, ask for a pass before anything is paid, and hand the state to `storeBlob`. The same gate and the
// same kit composable as the Walrus Storage tool, so a pass bought in either tool works in both.
import { computed, inject, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { useAccessGate, type WalrusNetwork } from '@meddleware/walrus-storage-kit'
import { activeConfig, network } from '../config.js'
import { buildExecutor, getSuiClient } from '../wallet.js'

/** One network's access-gate state, as the kit creates it. */
export type RelayGateState = ReturnType<typeof useAccessGate>

/** What the panels read and call. */
export interface RelayAccess {
  /** The active network's gate state (testnet's while the network has no Walrus storage). */
  state: Ref<RelayGateState>
  /** A gate is configured and the ownership check has not decided yet. */
  checking: Ref<boolean>
  /** A gate is configured and the wallet holds no pass: storing must wait for one. */
  needsPass: Ref<boolean>
  /** A pass purchase is running. */
  purchasing: Ref<boolean>
  /** Buy a pass with the connected wallet; a failure is published in the state's `purchaseError`. */
  purchase(): Promise<void>
  /** Read the pass again (after an upload spent a use, or after a purchase elsewhere). */
  refresh(): void
}

// The injection key the view provides and the panels inject.
const KEY: InjectionKey<RelayAccess> = Symbol('sealed-storage-relay-access')

/** Create the relay-pass state for one view, bound to the connected account (`address`), and watch account and network. */
export function createRelayAccess(address: Ref<string | null | undefined>): RelayAccess {
  // Created the first time its network is active, inert until an ownership check runs. The shared client serves the active network only,
  // so a state for another network refuses to read rather than reading the wrong chain.
  const states: Partial<Record<WalrusNetwork, RelayGateState>> = {}
  /** The gate state of `net`, created on first use with the gate the configuration names (null: an open relay). */
  function stateFor(net: WalrusNetwork): RelayGateState {
    return (states[net] ??= useAccessGate({
      network: net,
      gate: activeConfig.value.walrusNetwork === net ? activeConfig.value.relayGate : null,
      getClient: () => {
        if (net !== network.value) throw new Error(`No Sui client for ${net} while ${network.value} is active.`)
        return getSuiClient()
      },
    }))
  }
  const state = computed(() => stateFor(activeConfig.value.walrusNetwork ?? 'testnet'))
  const checking = computed(() => state.value.gateConfigured && state.value.hasAccess.value === null)
  const needsPass = computed(() => state.value.gateConfigured && state.value.hasAccess.value === false)
  const purchasing = ref(false)

  /** Ask the chain whether the connected wallet holds a pass on the active network (nothing to ask for an open relay or no wallet). */
  function refresh(): void {
    const addr = address.value
    if (addr && activeConfig.value.walrusNetwork && state.value.gate) void state.value.checkOwnership(addr)
  }

  // A switched or disconnected wallet never inherits the previous wallet's pass: `reset()` also discards a check in flight.
  watch(
    [() => address.value ?? null, () => activeConfig.value.walrusNetwork],
    ([addr], previous) => {
      const prevAddr = previous?.[0] ?? null
      if (addr !== prevAddr) for (const s of Object.values(states)) s.reset()
      else state.value.reset()
      refresh()
    },
    { immediate: true },
  )

  /** Buy a pass; the reason of a failure is shown by the prompt through `purchaseError`, so nothing is thrown here. */
  async function purchase(): Promise<void> {
    const addr = address.value
    if (!addr) return
    purchasing.value = true
    try {
      await state.value.purchase(await buildExecutor(), addr)
    } catch {
      // Published in `purchaseError` and shown by the prompt.
    } finally {
      purchasing.value = false
    }
  }

  return { state, checking, needsPass, purchasing, purchase, refresh }
}

/** Make the relay-pass state available to the view's panels. */
export function provideRelayAccess(access: RelayAccess): void {
  provide(KEY, access)
}

/** The relay-pass state the view provided; a panel used outside the view is a programming error. */
export function useRelayAccess(): RelayAccess {
  const access = inject(KEY, null)
  if (!access) throw new Error('useRelayAccess() needs SealedStorageView (provideRelayAccess) above it.')
  return access
}
