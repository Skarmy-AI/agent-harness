/**
 * Provider-credential blocklist (boundaries.md §2.6, §34.2).
 *
 * This file necessarily names provider credential environment variables so the
 * harness can assert they are ABSENT from a sandbox. Naming them is a security
 * control, not product identity, so it is allowlisted by the forbidden-brand
 * scan (by filename).
 */

/** Long-lived provider/secret credentials that must never enter a sandbox. */
export const FORBIDDEN_SANDBOX_ENV = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SESSION_TOKEN',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'CLERK_SECRET_KEY',
  'STRIPE_SECRET_KEY',
] as const

/**
 * Throw if any forbidden long-lived provider credential is present (§34.2).
 * Call at sandbox/harness startup. Lists the offending keys for redacted logging.
 */
export function assertNoProviderCredentials(
  env: NodeJS.ProcessEnv = process.env,
): void {
  const found = FORBIDDEN_SANDBOX_ENV.filter((k) => env[k] != null && env[k] !== '')
  if (found.length > 0) {
    throw new Error(
      `Forbidden provider credentials present in sandbox environment: ${found.join(', ')}. ` +
        'Model access must go through the Skarmy inference gateway (boundaries.md §2.6).',
    )
  }
}
