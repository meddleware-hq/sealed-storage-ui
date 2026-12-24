// Vite configuration for the Sealed Storage app: the fleet's shared application preset (@meddleware/frontend-config/vite) plus what is particular to this app
// (the end-to-end build's stand-in for the Seal controller).
// Node's URL helper, the Vue plugin, defineConfig and the shared preset.
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { meddlewareApp } from '@meddleware/frontend-config/vite'

// @mysten/seal is pure JS (no wasm). Storing goes through the Walrus upload relay with @mysten/walrus, whose wasm is imported as a URL
// (`src/walrus.ts`) and loaded only when a person stores. The end-to-end build (`--mode e2e`) includes a mock wallet and stand-ins for the
// Seal controller and the upload; nothing else may (meddlewareApp refuses VITE_E2E in another mode).
//
// The e2e build seals and stores nothing for real (that needs a live key-server committee, a funded wallet and storage nodes): those
// modules are swapped for stand-ins. Like the harness in `main.ts` it needs the mode AND the flag, and `npm run check:bundle` looks for the
// stand-ins in every production build.
/** A file of this repository, as an absolute path for an alias. */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// A function, because the alias depends on the mode.
export default defineConfig((env) => {
  // Only an end-to-end build (the mode AND the flag) swaps the modules for the stand-ins; every other build gets no alias. Exact matches, so
  // `/http` and the client's other entries stay real; `@e2e-real/walrus-flow` lets the upload stand-in pass the rest of the module through.
  const alias =
    env.mode === 'e2e' && process.env.VITE_E2E === '1'
      ? [
          { find: /^@meddleware\/sealed-storage-client\/controller$/, replacement: here('./src/e2e-controller.ts') },
          { find: /^@meddleware\/walrus-storage-client\/flow$/, replacement: here('./src/e2e-walrus-flow.ts') },
          { find: /^@meddleware\/walrus-storage-client$/, replacement: here('./src/e2e-walrus.ts') },
          { find: /^@e2e-real\/walrus-flow$/, replacement: here('./node_modules/@meddleware/walrus-storage-client/src/flow.ts') },
        ]
      : []
  // The shared preset with this app's name and the alias.
  return meddlewareApp({ plugins: [vue()], name: 'Sealed Storage', config: { resolve: { alias } } })(env)
})
