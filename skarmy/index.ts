/**
 * Skarmy agent harness — public surface (the harness-team deliverable).
 *
 * Per boundaries.md, this ships a key-agnostic headless agent runtime behind a
 * documented unix-socket command/event protocol, with checkpoints, capability
 * metadata, and a fake harness. Product-owned subsystems (broker, in-sandbox
 * adapter, billing, gateway server) are NOT part of this package.
 */

export * as core from './core/index.ts'
export * as checkpoint from './checkpoint/index.ts'
export * as headless from './headless/index.ts'
export * as protocol from './protocol/wire.ts'
export { SocketHarnessServer, DEFAULT_CAPABILITIES } from './server/socketServer.ts'
export { GatewayModelRuntime } from './gateway-client/client.ts'
export {
  loadGatewayConfig,
  assertNoProviderCredentials,
} from './gateway-client/config.ts'
export { FakeHarness } from './fake-harness/fakeHarness.ts'
export { RealHarnessBackend } from './real-harness/realHarness.ts'
