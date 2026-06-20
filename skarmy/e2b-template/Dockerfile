# Skarmy agent-harness — E2B template image (boundaries.md §32, §33).
#
# Deterministic build of the headless harness for the product team's E2B template.
# Usable directly or renamed to `e2b.Dockerfile`. The product owns the E2B
# lifecycle, the in-sandbox adapter, and privilege separation for tool execution;
# this image provides the harness runtime + the unix-socket server entrypoint.
#
# Package manager is bun (lockfile: bun.lock). A pnpm-lock.yaml is also committed
# for teams whose template requires pnpm (boundaries.md §3 P1 — see README).

FROM oven/bun:1.3.11 AS base

# node-pty and other deps build native addons; provide a toolchain.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# §32.3 users: a runtime user that owns the harness install, and a workspace user
# that runs generated project code and cannot modify the runtime binaries.
RUN groupadd -r harness && useradd -r -g harness -d /opt/skarmy -m harness \
  && groupadd -r workspace && useradd -r -g workspace -d /workspace -m workspace

# §32.2 filesystem layout.
RUN mkdir -p /opt/skarmy/harness /workspace/project /var/lib/skarmy/session /run/skarmy

WORKDIR /opt/skarmy/harness

# Deterministic install: copy manifests first for layer caching, frozen lockfile.
COPY --chown=harness:harness package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy the rest of the harness source (owned by the runtime user).
COPY --chown=harness:harness . .

# Ownership: workspace user owns /workspace and session/run dirs the harness writes.
RUN chown -R harness:harness /opt/skarmy /var/lib/skarmy /run/skarmy \
  && chown -R workspace:workspace /workspace

# Build-time smoke: boot the socket server (fake backend) and run one turn.
RUN bun run smoke

# Pinned version metadata (override at build: --build-arg SKARMY_HARNESS_SHA=...).
ARG SKARMY_HARNESS_VERSION=0.0.0-dev
ARG SKARMY_HARNESS_SHA=dev
ARG SKARMY_TEMPLATE_VERSION=dev
ENV SKARMY_HARNESS_VERSION=${SKARMY_HARNESS_VERSION} \
    SKARMY_HARNESS_SHA=${SKARMY_HARNESS_SHA} \
    SKARMY_TEMPLATE_VERSION=${SKARMY_TEMPLATE_VERSION}

# The harness runs as the runtime user; it never holds provider credentials and
# reaches the model only via SKARMY_MODEL_GATEWAY_URL (injected at runtime).
USER harness

# ENTRYPOINT is the headless server; CMD carries the default flags (override as
# needed). `--backend real` requires SKARMY_MODEL_GATEWAY_URL at runtime.
ENTRYPOINT ["bun", "/opt/skarmy/harness/skarmy/server/cli.ts", "server"]
CMD ["--workspace", "/workspace/project", \
     "--session-dir", "/var/lib/skarmy/session", \
     "--socket", "/run/skarmy/agent.sock", \
     "--backend", "real"]
