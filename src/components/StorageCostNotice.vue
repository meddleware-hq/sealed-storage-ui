<script setup lang="ts">
// What storing a ciphertext costs and what the wallet will ask, shown on the Confirm step before the person commits (D167: the person
// pays for their own storage through the upload relay; the platform pays nothing and runs no publisher). Shared by Encrypt and Re-seal.
// The shared notice and the active configuration (for the storage lifetime).
import { UiNotice } from '@meddleware/ui'
import { activeConfig } from '../config.js'

// The relay needs a pass, so one use is spent first.
defineProps<{ gated: boolean }>()
</script>

<template>
  <UiNotice type="info">
    <!-- The costs first, then the wallet steps, then what happens if a step is interrupted. -->
    Storing is paid from your wallet: the network fees in SUI, a small tip to the upload relay in SUI, and the storage itself in
    <strong>WAL</strong> for {{ activeConfig.walrusEpochs }} epochs, so your wallet needs some WAL as well as SUI.
    <template v-if="gated"> It also spends <strong>one use</strong> of your relay pass, which pays for an upload attempt.</template>
    Your wallet asks you to approve each step: {{ gated ? 'the pass, ' : '' }}registering the storage, and certifying it. The stored
    <code>Blob</code> object is yours, and you can extend its lifetime later.
  </UiNotice>
</template>
