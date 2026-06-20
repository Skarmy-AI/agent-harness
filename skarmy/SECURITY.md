# SECURITY.md — Harness security posture

**Status:** v1 · Mirrors boundaries.md §2.6, §2.8, §2.10, §44. States the
untrusted-sandbox assumptions the harness is built against so they line up with
the product side.

## 1. Trust model

The harness runs inside an **untrusted, network-isolated E2B sandbox** alongside
**untrusted customer project code**. The harness treats the sandbox as hostile:
anything reachable by generated code is assumed potentially compromised.

| Party | Trust |
|---|---|
| Skarmy control plane / broker / gateway / publisher | trusted (outside sandbox) |
| Harness + adapter runtime | partially trusted (in sandbox, but isolated from project) |
| Customer project code, shell, build scripts, dev server | **untrusted** |

## 2. Credentials — what the harness must NEVER see (§2.6, §34.2)

No long-lived model-provider or cloud credential may exist in the sandbox. The
harness reads **only**:

```
SKARMY_MODEL_GATEWAY_URL   SKARMY_MODEL_GATEWAY_TOKEN (short-lived bearer)
SKARMY_MODEL_ALIAS         SKARMY_MODEL_PROTOCOL
SKARMY_SESSION_ID          SKARMY_RUN_ID
```

Forbidden in the sandbox (enforced by `assertNoProviderCredentials()`, called at
server startup): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`,
AWS/Vertex/Google creds, `CLERK_SECRET_KEY`, `STRIPE_SECRET_KEY`. The harness also
never receives end-user auth, the GitHub **publisher** credential, or the right to
push to `main` (§2.9).

The gateway branch in `src/services/api/client.ts` routes all model traffic to the
gateway bearer token and **skips every provider-credential path** (Bedrock /
Foundry / Vertex / OAuth / direct API key).

## 3. Filesystem isolation (§2.8)

- Customer code: `/workspace/project`. The harness must **not** assume its own
  repo is the workspace.
- Runtime lives separately: `/opt/skarmy/harness`, `/opt/skarmy/adapter`,
  `/var/lib/skarmy/session`, `/run/skarmy`.
- **Generated project code must not be able to modify the harness/adapter
  install.** Enforced by the template's separate runtime vs. workspace users (the
  product/template owns this; the harness must not require write access to its own
  install at runtime).

## 4. Billing authority (§2.10)

Harness `usage_reported` events are **diagnostic only**. The authoritative model
meter is the gateway; authoritative compute is the control plane + E2B lifecycle.
The wallet is never debited from a sandbox-reported cost.

## 5. Git (§2.9)

The harness edits files under `/workspace/project` and reports changed files
(`workspace_changed`). It does **not** create checkpoint commits, push branches,
or publish to `main` — the adapter/workspace controller and trusted publisher own
those, and the publisher credential never enters the sandbox.

## 6. Logging / redaction

The harness must not log the gateway token, git tokens, file contents, user
prompts, reasoning content, or tool arguments containing secrets by default
(§38). Diagnostic logs go to stderr.

## 7. Network

The sandbox runs with `allowPublicTraffic: false`; all traffic egresses through
authenticated Skarmy services (gateway, git proxy, preview proxy). The harness
makes outbound calls only to `SKARMY_MODEL_GATEWAY_URL` (and approved package
registries during build); it must not require arbitrary egress.
