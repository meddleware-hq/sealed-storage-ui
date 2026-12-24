<script setup lang="ts">
// What sealing produced: the manifest (needed to decrypt; it holds no secrets), how long the ciphertext is kept, and, for an access-gate
// policy, the option to publish an on-chain pointer so the gate's pass-holders can find the content without the manifest being shared.
import { computed } from 'vue'
import { ExplorerLink, UiButton, UiCodeBlock, UiExportButton } from '@meddleware/ui'
import { buildPublishSealedContentTransaction, sealedManifestToJson } from '@meddleware/sealed-storage-client'
import { safeFileName, suiExplorerUrl } from '@meddleware/web-utils'
import { explorerNetwork } from '../config.js'
import { useOperation } from '../composables/useOperation.js'
import type { SealedResult } from '../types.js'
import { signAndExecute, useWallet } from '../wallet.js'

// The component's input and event.
const props = defineProps<{ result: SealedResult }>()
const emit = defineEmits<{ published: [digest: string] }>()

// The shared operation and the wallet account.
const op = useOperation()
const { account } = useWallet()
// The manifest as pretty JSON, and whether a discovery pointer can be published (access-gate content only).
// The documented file (`meddleware.sealed-manifest/1`): what is shown below is exactly what is downloaded, and only the known fields are in it, never a key.
const json = computed(() => sealedManifestToJson(props.result.manifest))
// Only access-gate content can have a discovery pointer.
const canPublish = computed(() => props.result.manifest.policyType === 'nft-gate')

// Publish an on-chain discovery pointer (access-gate content only).
/** publish(): publish an on-chain pointer so the gate's pass-holders can find the content; the wallet signs the transaction. */
function publish(): Promise<void> {
  return op.run(async ({ isCurrent, config }) => {
    const m = props.result.manifest
    if (m.policyType !== 'nft-gate' || !m.params?.gateId) throw new Error('On-chain publishing is available for access-gate content only.')
    if (!account.value) throw new Error('Connect your wallet to publish.')
    if (m.network !== config.network) throw new Error(`This manifest is for '${m.network}', but this app is on '${config.network}'.`)
    op.status.value = 'Publishing on-chain pointer — approve the transaction in your wallet…'
    const seal = config.seal
    if (!seal) throw new Error(config.problem ?? 'Sealed Storage is not available on this network.')
    // The pointer carries only the gate, the blob id, the Seal identity and the label: all public data.
    const tx = buildPublishSealedContentTransaction(
      { publishedAt: seal.publishedAt, policyConfigId: seal.policyConfigId },
      { gateId: String(m.params.gateId), blobId: m.blobId, sealId: m.id, label: m.label ?? '' },
    )
    // The wallet signs and executes the pointer transaction.
    const { digest } = await signAndExecute(tx)
    if (!isCurrent()) return
    // Tell the parent, which shows the digest.
    emit('published', digest)
    op.status.value = 'Published — gate pass-holders can now discover and unlock this content.'
  })
}
</script>

<template>
  <UiCodeBlock label="Manifest — save this; it is required to decrypt (it holds no secrets)" :code="json" />
  <!-- Save the manifest to a file. -->
  <p>
    <UiExportButton label="Download manifest (JSON)" :filename="`${safeFileName(result.manifest.label, 'sealed')}.seal.json`" mime="application/json" format="json" :build="() => json" />
  </p>

  <!-- How long the ciphertext is stored, and how to keep it longer. -->
  <p class="lifetime">
    <template v-if="result.stored.endEpoch !== undefined">
      Stored on Walrus through epoch <strong>{{ result.stored.endEpoch }}</strong> ({{ result.stored.epochs }} epochs requested).
    </template>
    <template v-else>Stored on Walrus for {{ result.stored.epochs }} epochs (the end epoch could not be read back from the chain; your wallet shows it on the <code>Blob</code> object).</template>
    After that the content is gone, although the key servers and the manifest still work. To keep it longer, extend your
    <code>Blob</code> object <code v-if="result.stored.blobObjectId">{{ result.stored.blobObjectId }}</code> before then in the
    <a href="https://sui-walrus-storage.meddleware.co.uk/" rel="noopener">Walrus asset manager</a> (My blobs).
  </p>

  <!-- The optional pointer (access-gate content only). -->
  <template v-if="canPublish">
    <p>
      Optional: publish an on-chain pointer so this gate's pass-holders can discover and unlock this content in the Unlock tab (no need to share
      the manifest).
    </p>
    <p>
      <!-- Publishing needs a connected wallet. -->
      <UiButton :busy="op.busy.value" :disabled="!account" @click="publish">Publish discovery pointer</UiButton>
      <template v-if="!account"> Connect a wallet first.</template>
    </p>
    <p v-if="result.publishDigest">
      Published in transaction
      <!-- The pointer's transaction, with an explorer link. -->
      <ExplorerLink :href="suiExplorerUrl('txblock', result.publishDigest, explorerNetwork)" :value="result.publishDigest" :chars="[10, 0]" />.
    </p>
  </template>
</template>

<style scoped>
/* Long ids wrap. */
.lifetime {
  overflow-wrap: anywhere;
}
</style>
