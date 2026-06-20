/**
 * Sandbox-side gateway configuration (spec §13.1).
 *
 * The sandbox receives ONLY provider-neutral SKARMY_* variables. It must never
 * receive a long-lived model-provider API key or cloud credential. The blocklist
 * of forbidden credential names lives in ./forbidden-credentials.ts (allowlisted
 * by the brand scan, since it must name the vars it guards) and is re-exported here.
 */

import {
  assertNoProviderCredentials,
  FORBIDDEN_SANDBOX_ENV,
} from './forbidden-credentials.ts'

export { assertNoProviderCredentials, FORBIDDEN_SANDBOX_ENV }

/** Provider-neutral variables delivered to the sandbox (spec §13.1). */
export interface GatewayConfig {
  gatewayUrl: string
  gatewayToken: string
  modelAlias: string
  /** Wire protocol the gateway exposes. Default is provider-neutral. */
  protocol: string
  sessionId: string
  runId: string
}

export const SKARMY_ENV_PREFIX = 'SKARMY_AGENT_'

/** Read {@link GatewayConfig} from the environment, validating required fields. */
export function loadGatewayConfig(
  env: NodeJS.ProcessEnv = process.env,
): GatewayConfig {
  assertNoProviderCredentials(env)
  const get = (name: string): string => {
    const v = env[name]
    if (!v) throw new Error(`Missing required environment variable: ${name}`)
    return v
  }
  return {
    gatewayUrl: get('SKARMY_MODEL_GATEWAY_URL'),
    gatewayToken: get('SKARMY_MODEL_GATEWAY_TOKEN'),
    modelAlias: get('SKARMY_MODEL_ALIAS'),
    // Provider-neutral default. Provider-specific wire protocols are selected by
    // administrators via SKARMY_MODEL_PROTOCOL and handled inside the gateway
    // (spec §9: provider names must not define the product identity).
    protocol: env.SKARMY_MODEL_PROTOCOL ?? 'neutral-json-v1',
    sessionId: get('SKARMY_SESSION_ID'),
    runId: get('SKARMY_RUN_ID'),
  }
}
