// The build configuration (src/config.ts): the Seal threshold rules, the per-network defaults and overrides, the Walrus lifetime, the technical causes of a
// configuration fault (for the console) against the plain words a person reads, and what changes once mainnet has a recorded deployment.
import { afterEach, describe, it, expect, vi } from 'vitest'
import { thresholdError } from '../src/config.js'

// A threshold must be an integer between 1 and the total server weight.
describe('thresholdError', () => {
  const one = [{ weight: 1 }]
  const three = [{ weight: 1 }, { weight: 1 }, { weight: 1 }]

  // Accepts a threshold within the total server weight.
  it('accepts a threshold within the total server weight', () => {
    expect(thresholdError(1, one)).toBeNull()
    expect(thresholdError(2, three)).toBeNull()
  })

  // Rejects the old mainnet default of 5 against a single committee.
  it('rejects the old mainnet default of 5 against a single committee', () => {
    expect(thresholdError(5, one)).toMatch(/\[1, 1\]/)
  })

  // Rejects zero, fractions and NaN.
  it('rejects zero, fractions and NaN', () => {
    expect(thresholdError(0, three)).not.toBeNull()
    expect(thresholdError(1.5, three)).not.toBeNull()
    expect(thresholdError(Number.NaN, three)).not.toBeNull()
  })
})

// What the configuration resolves to on each network, from the records, the defaults and the build settings.
describe('sealConfig', () => {
  // Takes the package ids from the deployments and the testnet committee defaults.
  it('takes the package ids from the deployments and the testnet committee defaults', async () => {
    const { sealConfig } = await import('../src/config.js')
    const { sealPoliciesDeployment } = await import('@meddleware/sealed-storage-client/deployments')
    const { accessGateDeployment } = await import('@meddleware/access-gate-client/deployments')
    const c = sealConfig('testnet', {})
    expect(c.seal).toEqual(sealPoliciesDeployment('testnet'))
    expect(c.accessGateOriginalId).toBe(accessGateDeployment('testnet').originalId)
    expect(c.servers).toHaveLength(3)
    expect(c.servers[0].aggregatorUrl).toBe('https://seal-aggregator-testnet.mystenlabs.com')
    expect(c.threshold).toBe(2)
    // Testnet stores through the public Walrus relay with no gate unless the build names one.
    expect(c.walrusNetwork).toBe('testnet')
    expect(c.walrusRelay).toBe('https://upload-relay.testnet.walrus.space')
    expect(c.walrusPublicRelay).toBe('https://upload-relay.testnet.walrus.space')
    expect(c.relayGate).toBeNull()
    expect(c.walrusAggregator).toBe('https://aggregator.walrus-testnet.walrus.space')
    expect(c.problem).toBeNull()
  })

  // The build's relay and gate: the gate is pinned to the published access_gate deployment, and the soulbound flag is read.
  it("reads the build's relay and its gate, pinned to the published deployment", async () => {
    const { sealConfig } = await import('../src/config.js')
    const { accessGateDeployment } = await import('@meddleware/access-gate-client/deployments')
    const c = sealConfig('testnet', {
      VITE_WALRUS_RELAY_TESTNET: 'https://relay.example',
      VITE_ACCESS_GATE_ID_TESTNET: '0xabababababababababababababababababababababababababababababababab',
      VITE_ACCESS_GATE_SOULBOUND_TESTNET: 'true',
    })
    expect(c.walrusRelay).toBe('https://relay.example')
    expect(c.relayGate).toMatchObject({ gateId: '0xabababababababababababababababababababababababababababababababab', soulbound: true, packageId: accessGateDeployment('testnet').originalId })
    expect(c.problem).toBeNull()
  })

  // A relay that is not https, or a gate id that is not an object id, is a setting fault named for the console.
  it('reports a relay that is not https and a gate id that is not an object id', async () => {
    const { sealConfig } = await import('../src/config.js')
    const http = sealConfig('testnet', { VITE_WALRUS_RELAY_TESTNET: 'http://relay.example' })
    // A person reads the plain sentence; the variable is only in the cause.
    expect(http.problem).toMatch(/^Sealed Storage is not available here right now\./)
    expect(http.problem).not.toMatch(/VITE_|relay/i)
    expect(http.problemCause).toMatch(/VITE_WALRUS_RELAY_TESTNET/)
    const badGate = sealConfig('testnet', { VITE_ACCESS_GATE_ID_TESTNET: 'not-an-id' })
    expect(badGate.problemCause).toMatch(/VITE_ACCESS_GATE_ID_TESTNET is not a Sui object id/)
  })

  // The tip ceiling: the build's value when it is a positive number, the shared default otherwise.
  it('reads the relay tip ceiling, with the shared default', async () => {
    const { uploadRelayMaxTipMist, DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST } = await import('../src/config.js')
    // The default is the shared ceiling (0.005 SUI today), not a number of this app's own.
    expect(DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST).toBe(Number((await import('@meddleware/walrus-storage-kit')).MAX_TIP_MIST))
    expect(uploadRelayMaxTipMist({})).toBe(DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST)
    expect(uploadRelayMaxTipMist({ VITE_UPLOAD_RELAY_MAX_TIP_MIST: '1000' })).toBe(1000)
    for (const bad of ['0', '-5', 'lots']) expect(uploadRelayMaxTipMist({ VITE_UPLOAD_RELAY_MAX_TIP_MIST: bad })).toBe(DEFAULT_UPLOAD_RELAY_MAX_TIP_MIST)
  })

  // Takes the testnet committee from sealed-storage-client's SEAL_COMMITTEES, typing none of it (FU-0062).
  it("takes the testnet committee from sealed-storage-client's SEAL_COMMITTEES, typing none of it (FU-0062)", async () => {
    const { sealConfig, aggregatorUrlFor } = await import('../src/config.js')
    const { SEAL_COMMITTEES, committeeServerConfigs } = await import('@meddleware/sealed-storage-client')
    const record = SEAL_COMMITTEES.testnet
    const c = sealConfig('testnet', {})
    expect(c.servers).toEqual(committeeServerConfigs(record))
    expect(c.servers.map((x) => x.objectId)).toEqual(record.servers.map((x) => x.objectId))
    expect(c.servers.map((x) => x.weight)).toEqual(record.servers.map((x) => x.weight))
    expect(c.threshold).toBe(record.threshold)
    expect(c.threshold).toBe(2)
    // the aggregator of the committee entry, and no other server has one
    expect(c.servers.map((x) => x.aggregatorUrl)).toEqual(record.servers.map((x) => x.url))
    for (const s of record.servers) expect(aggregatorUrlFor('testnet', s.objectId, {})).toBe(s.url)
    expect(aggregatorUrlFor('testnet', record.servers[0].objectId.toUpperCase().replace('0X', '0x'), {})).toBe(record.servers[0].url)
  })

  // Keeps the build\.
  it('keeps the build\'s aggregator URLs by position over the committee ids', async () => {
    const { sealConfig } = await import('../src/config.js')
    const c = sealConfig('testnet', { VITE_SEAL_AGGREGATOR_URLS_TESTNET: 'https://a.example,https://b.example' })
    expect(c.servers.map((x) => x.aggregatorUrl)).toEqual(['https://a.example', 'https://b.example', undefined])
  })

  // Says plainly that a network without a recorded sealed_storage deployment is not available, and offers the networks that have one.
  it('says plainly that a network without a recorded sealed_storage deployment is not available, and offers the networks that have one', async () => {
    const { sealConfig } = await import('../src/config.js')
    const { SEAL_POLICIES_DEPLOYMENTS } = await import('@meddleware/sealed-storage-client/deployments')
    const c = sealConfig('mainnet', {})
    expect(c.seal).toBeNull()
    // The records decide: this holds only while mainnet has no recorded deployment, and the suggestion is a network that has one.
    expect(Object.keys(SEAL_POLICIES_DEPLOYMENTS)).not.toContain('mainnet')
    expect(c.problem).toBe('Sealed Storage is not available on mainnet. Switch to testnet.')
    expect(c.problemCause).toBeNull() // nothing is misconfigured: it is simply not offered there
    expect(c.problem).not.toMatch(/VITE_|sealed_storage|deployment|operator/i)
  })

  // Does not hide a missing deployment behind a bad setting.
  it('does not hide a missing deployment behind a bad setting', async () => {
    const { sealConfig } = await import('../src/config.js')
    const c = sealConfig('mainnet', { VITE_SEAL_THRESHOLD_MAINNET: '9', VITE_WALRUS_EPOCHS: 'many' })
    expect(c.problem).toBe('Sealed Storage is not available on mainnet. Switch to testnet.')
  })

  // Reads per-network overrides of servers and threshold.
  it('reads per-network overrides of servers and threshold', async () => {
    const { sealConfig } = await import('../src/config.js')
    const c = sealConfig('testnet', {
      VITE_SEAL_SERVER_OBJECT_IDS_TESTNET: '0xa,0xb',
      VITE_SEAL_AGGREGATOR_URLS_TESTNET: 'https://agg.example',
      VITE_SEAL_THRESHOLD_TESTNET: '1',
    })
    expect(c.servers).toEqual([
      { objectId: '0xa', weight: 1, aggregatorUrl: 'https://agg.example' },
      { objectId: '0xb', weight: 1, aggregatorUrl: undefined },
    ])
    expect(c.threshold).toBe(1)
  })

  // Reports a threshold the committee cannot meet: a person reads "not available right now", the cause names the variable.
  it('reports a threshold the committee cannot meet: a person reads "not available right now", the cause names the variable', async () => {
    const { sealConfig } = await import('../src/config.js')
    const c = sealConfig('testnet', { VITE_SEAL_THRESHOLD_TESTNET: '5' })
    // testnet is the only network with a recorded deployment, so there is no other network to switch to
    expect(c.problem).toBe('Sealed Storage is not available here right now. Try again later.')
    expect(c.problemCause).toMatch(/\[1, 3\].*VITE_SEAL_THRESHOLD_TESTNET/)
  })

  // Reports a network with no deployment.
  it('reports a network with no deployment', async () => {
    const { sealConfig } = await import('../src/config.js')
    expect(sealConfig('localnet', {}).problem).toBe('Sealed Storage is not available on localnet. Switch to testnet.')
  })

  // Mainnet defaults to three independent Open-mode servers at threshold 2 (ADR-0002, D24).
  it('mainnet defaults to three independent Open-mode servers at threshold 2 (ADR-0002, D24)', async () => {
    const { sealConfig } = await import('../src/config.js')
    const c = sealConfig('mainnet', {})
    expect(c.servers.map((x) => x.objectId)).toEqual([
      '0x145540d931f182fef76467dd8074c9839aea126852d90d18e1556fcbbd1208b6',
      '0x1afb3a57211ceff8f6781757821847e3ddae73f64e78ec8cd9349914ad985475',
      '0x4a65b4ff7ba8f4b538895ee35959f982a95f0db7e2a202ec989d261ea927286a',
    ])
    expect(c.servers.every((x) => x.aggregatorUrl === undefined)).toBe(true)
    expect(c.threshold).toBe(2)
    expect(c.custody).toBe('independent')
  })

  // Never configures an API key, even when one is supplied (it would ship in the bundle).
  it('never configures an API key, even when one is supplied (it would ship in the bundle)', async () => {
    const { sealConfig } = await import('../src/config.js')
    for (const net of ['testnet', 'mainnet']) {
      const NET = net.toUpperCase()
      const c = sealConfig(net, { [`VITE_SEAL_AGGREGATOR_API_KEY_${NET}`]: 'leaked' })
      for (const server of c.servers) {
        expect(server).not.toHaveProperty('apiKey')
        expect(server).not.toHaveProperty('apiKeyName')
      }
    }
  })

  // Reports operator custody and rejects an unknown custody value.
  it('reports operator custody and rejects an unknown custody value', async () => {
    const { sealConfig } = await import('../src/config.js')
    const op = sealConfig('testnet', { VITE_SEAL_KEY_CUSTODY_TESTNET: 'operator' })
    expect(op.custody).toBe('operator')
    expect(op.problem).toBeNull()
    expect(sealConfig('testnet', {}).custody).toBe('independent')
    const bad = sealConfig('testnet', { VITE_SEAL_KEY_CUSTODY_TESTNET: 'mine' })
    expect(bad.problem).toMatch(/not available here right now/)
    expect(bad.problem).not.toMatch(/VITE_/)
    expect(bad.problemCause).toMatch(/VITE_SEAL_KEY_CUSTODY_TESTNET must be "independent" or "operator"/)
  })
})

// The Walrus lifetime: a default, and only integers from 1 to 53.
describe('parseWalrusEpochs', () => {
  it('defaults to 5 when unset or empty (an unset Docker build arg is the empty string)', async () => {
    const { parseWalrusEpochs } = await import('../src/config.js')
    expect(parseWalrusEpochs(undefined)).toEqual({ epochs: 5, error: null })
    expect(parseWalrusEpochs('')).toEqual({ epochs: 5, error: null })
  })

  it('accepts integers in 1..53', async () => {
    const { parseWalrusEpochs } = await import('../src/config.js')
    expect(parseWalrusEpochs('1').epochs).toBe(1)
    expect(parseWalrusEpochs('53')).toEqual({ epochs: 53, error: null })
  })

  it('rejects zero, too many, fractions, signs and text', async () => {
    const { parseWalrusEpochs } = await import('../src/config.js')
    for (const bad of ['0', '54', '2.5', '-3', '1e1', 'ten', '0x5']) {
      expect(parseWalrusEpochs(bad).error, bad).toMatch(/integer in \[1, 53\]/)
    }
  })
})

// The lifetime reaches the configuration, and a caller-supplied network name never resolves to a prototype member.
describe('sealConfig lifetime and lookups', () => {
  it('carries the requested epochs, and reports an invalid value as a problem', async () => {
    const { sealConfig } = await import('../src/config.js')
    expect(sealConfig('testnet', {}).walrusEpochs).toBe(5)
    expect(sealConfig('testnet', { VITE_WALRUS_EPOCHS: '12' }).walrusEpochs).toBe(12)
    const bad = sealConfig('testnet', { VITE_WALRUS_EPOCHS: '99' })
    expect(bad.problem).toMatch(/not available here right now/)
    expect(bad.problemCause).toMatch(/VITE_WALRUS_EPOCHS/)
  })

  it('never resolves a prototype member for a caller-supplied network name', async () => {
    const { sealConfig, aggregatorUrlFor } = await import('../src/config.js')
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const c = sealConfig(name, {})
      expect(c.seal, name).toBeNull()
      expect(c.servers, name).toEqual([])
      expect(c.walrusRelay, name).toBe('')
      expect(c.walrusAggregator, name).toBe('')
      expect(c.accessGateOriginalId, name).toBe('')
      expect(aggregatorUrlFor(name, '0x1', {}), name).toBeUndefined()
    }
  })
})

// The technical cause names the setting behind each fault, in a fixed order, for the console.
describe('configCause', () => {
  const ok = { network: 'mainnet', rawCustody: 'independent', epochsError: null, servers: [{ weight: 1 }, { weight: 1 }, { weight: 1 }], threshold: 2, relayError: null, gated: true }

  it('is null for a usable configuration', async () => {
    const { configCause } = await import('../src/config.js')
    expect(configCause(ok)).toBeNull()
    expect(configCause({ ...ok, rawCustody: 'operator' })).toBeNull()
  })

  it('names the setting behind each fault, for the console', async () => {
    const { configCause } = await import('../src/config.js')
    expect(configCause({ ...ok, rawCustody: 'mine' })).toMatch(/VITE_SEAL_KEY_CUSTODY_MAINNET/)
    expect(configCause({ ...ok, epochsError: 'VITE_WALRUS_EPOCHS must be an integer in [1, 53]; got "0"' })).toMatch(/VITE_WALRUS_EPOCHS/)
    expect(configCause({ ...ok, servers: [] })).toMatch(/VITE_SEAL_SERVER_OBJECT_IDS_MAINNET/)
    expect(configCause({ ...ok, threshold: 4 })).toMatch(/\[1, 3\].*VITE_SEAL_THRESHOLD_MAINNET/)
    expect(configCause({ ...ok, relayError: 'VITE_WALRUS_RELAY_MAINNET must be an https URL' })).toMatch(/VITE_WALRUS_RELAY_MAINNET/)
    // Mainnet stores only through the gated relay (D167, D168).
    expect(configCause({ ...ok, gated: false })).toMatch(/VITE_ACCESS_GATE_ID_MAINNET is not set/)
    expect(configCause({ ...ok, network: 'testnet', gated: false })).toBeNull()
  })

  it('checks the first fault in a fixed order', async () => {
    const { configCause } = await import('../src/config.js')
    expect(configCause({ ...ok, rawCustody: 'mine', servers: [], gated: false })).toMatch(/CUSTODY/)
  })
})

// The records decide, not this app: mainnet stays unavailable until its relay gate is configured.
describe('once mainnet has a recorded deployment (the records decide, not this app)', () => {
  /** withMainnetRecord(): load the configuration against records that include a mainnet deployment. */
  async function withMainnetRecord() {
    vi.resetModules()
    vi.doMock('@meddleware/sealed-storage-client/deployments', () => ({
      SEAL_POLICIES_DEPLOYMENTS: {
        testnet: { originalId: '0x1', publishedAt: '0x1', policyConfigId: '0x2' },
        mainnet: { originalId: '0x3', publishedAt: '0x3', policyConfigId: '0x4' },
      },
    }))
    // No access_gate is recorded on mainnet yet either: the kit's pinning is stood in for, so only this app's rule is under test.
    vi.doMock('@meddleware/walrus-storage-kit', async (original) => ({
      ...(await original<typeof import('@meddleware/walrus-storage-kit')>()),
      relayGateConfig: (network: string, input: { gateId: string; soulbound?: boolean }) => ({ network, ...input }),
    }))
    return import('../src/config.js')
  }
  afterEach(() => {
    vi.doUnmock('@meddleware/sealed-storage-client/deployments')
    vi.doUnmock('@meddleware/walrus-storage-kit')
    vi.resetModules()
  })

  it('stays unavailable, in plain words, until the relay gate is configured (mainnet stores only through the gated relay)', async () => {
    const { sealConfig } = await withMainnetRecord()
    const c = sealConfig('mainnet', {})
    expect(c.seal).not.toBeNull()
    expect(c.problem).toBe('Sealed Storage is not available here right now. Try again later or switch to testnet.')
    expect(c.problemCause).toMatch(/VITE_ACCESS_GATE_ID_MAINNET/)
  })

  it('is available with the relay gate, on the three independent key servers', async () => {
    const { sealConfig } = await withMainnetRecord()
    const c = sealConfig('mainnet', { VITE_ACCESS_GATE_ID_MAINNET: '0xabababababababababababababababababababababababababababababababab' })
    expect(c.walrusRelay).toBe('https://upload-relay.mainnet.walrus.space')
    expect(c.problem).toBeNull()
    expect(c.problemCause).toBeNull()
    expect(c.servers).toHaveLength(3)
  })

  it('logs the technical cause for the developer once, when the active network cannot be served', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await withMainnetRecord()
    const { useNetwork } = await import('@meddleware/wallet-adapter')
    const { nextTick } = await import('vue')
    useNetwork().setNetwork('testnet')
    await nextTick()
    expect(logged).not.toHaveBeenCalled()
    useNetwork().setNetwork('mainnet')
    await nextTick()
    useNetwork().setNetwork('testnet')
    useNetwork().setNetwork('mainnet')
    await nextTick()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0]?.[0]).toContain('VITE_ACCESS_GATE_ID_MAINNET')
    useNetwork().setNetwork('testnet')
    logged.mockRestore()
  })
})
