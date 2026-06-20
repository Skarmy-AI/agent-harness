/**
 * Real harness adapter (spec §49) — the harness-coupled boundary that satisfies
 * the provider-neutral {@link import('../core/backend.ts').AgentBackend}.
 *
 * Lives outside the brand-scan runtime roots: it is the one component allowed to
 * reference harness/provider-shaped data (spec §5.2).
 */
export * from './sdkTypes.ts'
export * from './translate.ts'
export * from './realHarness.ts'
export * from './connectRealQueryEngine.ts'
