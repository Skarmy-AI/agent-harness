/**
 * Skarmy provider-neutral core (spec §11–§16).
 *
 * This package defines the narrow interfaces that decouple the harness from any
 * single model provider, credential type, or hosted service. It contains NO
 * provider SDK imports — that is enforced by the forbidden-brand scan.
 */

export * from './model.ts'
export * from './session.ts'
export * from './backend.ts'
export * from './capabilities.ts'
