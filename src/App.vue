<script setup lang="ts">
// Standalone shell for the Sealed Storage SPA: the shared tool shell (header, colour mode, footer) around the core tool view.
// The core UI lives in SealedStorageView.vue (also exported for inline embedding in the dashboard).
// The shared tool shell and badge, the active network and the tool view.
import { computed } from 'vue'
import { AppToolShell, UiBadge, UiVersionBadge, type VersionBadgeChain } from '@meddleware/ui'
import { suiExplorerUrl } from '@meddleware/web-utils'
import { sealPoliciesDeployment } from '@meddleware/sealed-storage-client/deployments'
import { explorerNetwork, network } from './config.js'
import SealedStorageView from './components/SealedStorageView.vue'

// Where the shell's links point: the user and developer documentation, when the build names them.
const DOCS_URL = import.meta.env.VITE_DOCS_URL || undefined
const DEV_URL = import.meta.env.VITE_DEV_URL || undefined
// The app's own version, baked into the build from package.json (`dev` when the app runs unbuilt).
const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || 'dev'
// The on-chain package this build calls on the active network, as the client's generated record states it; nothing where none is recorded.
const chain = computed<VersionBadgeChain | undefined>(() => {
  try {
    const d = sealPoliciesDeployment(network.value)
    return { generation: d.generation, version: d.version, packageId: d.originalId, toolchain: d.toolchain, explorerUrl: suiExplorerUrl('object', d.originalId, explorerNetwork.value) }
  } catch {
    // No deployment is recorded for this network: the footer shows the app version and the network only.
    return undefined
  }
})
</script>

<template>
  <AppToolShell title="Sealed Storage" slug="sealed-storage" :docs-url="DOCS_URL" :dev-url="DEV_URL">
    <template #actions>
      <UiBadge :symbol="false">{{ network }}</UiBadge>
    </template>

    <!-- The tool itself; the dashboard embeds the same view. -->
    <SealedStorageView />

    <!-- The footer says which version of the app and of the on-chain package the person is using. -->
    <template #footer-note>
      <UiVersionBadge :app-version="APP_VERSION" :network="network" :chain="chain" />
    </template>
  </AppToolShell>
</template>
