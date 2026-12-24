// Ambient types: Vite's client types, and a declaration so TypeScript accepts imports of single-file components.
/// <reference types="vite/client" />

// Every .vue file is a component; vue-tsc checks the real props and emits.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

// The end-to-end build's name for the real upload flow (`vite.config.ts` points it at the file), so its stand-in can pass the rest through.
declare module '@e2e-real/walrus-flow' {
  export * from '@meddleware/walrus-storage-client/flow'
}
