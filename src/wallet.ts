// sealed-storage-ui's wallet: the shared @meddleware/wallet-adapter singleton, bound to the selected network. Seal needs
// `sui:signPersonalMessage` (the SessionKey and the relay's access proof) and `sui:signTransaction` (the discovery pointer, and the
// register, certify and pass transactions of storing through the relay), so only wallets that offer both are listed. Because the adapter
// is a module singleton, the connection is shared with any other tool view in the same window.
import { createToolWallet } from '@meddleware/wallet-adapter'

// `buildExecutor` gives the relay upload its signer: it signs and runs the register, certify and pass transactions with the wallet.
export const { useWallet, getSuiClient, signPersonalMessage, signAndExecute, buildExecutor } = createToolWallet({
  requiredFeatures: ['sui:signPersonalMessage', 'sui:signTransaction'],
})
