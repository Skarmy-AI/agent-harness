Skarmy Provider-Agnostic Agent Runtime
Architecture and Migration Specification
Status: Proposed
Target: Production-hosted coding agent running in E2B sandboxes
Primary objective: Preserve the authorized harness’s capabilities while removing product-level coupling to any single model provider, credential type, hosted service, CLI identity, configuration format, or branding.

1. Executive summary
Skarmy will transform the authorized source harness into a provider-agnostic coding-agent runtime.

The resulting system will preserve the high-value capabilities of the original harness:

Autonomous tool loop

File reading, writing, editing, search, and shell execution

Git and worktree operations

Streaming responses

Tool permissions

Interrupt, steering, and queued messages

Context compaction

Session resume

Checkpointing

MCP

Skills and plugins

Hooks

Tasks and subagents

Multi-agent orchestration

Browser and preview workflows

Usage reporting

Error recovery

The system will remove or replace:

Original product branding

Original package and binary names

Original authentication flows

Original subscription and quota logic

Original analytics and telemetry

Original hosted service dependencies

Original configuration paths

Hardcoded model-provider APIs

Hardcoded provider credentials

Hardcoded model families

Provider-specific billing assumptions

Original update, referral, remote-session, and account services

Model access will be routed through a trusted Skarmy inference gateway. No underlying model-provider credential will enter an E2B sandbox.

The initial gateway implementation may expose an Anthropic-compatible wire protocol because the current harness already understands it. Internally, however, the runtime and gateway must use provider-neutral abstractions so additional model providers can be added later without rewriting the core agent system.

2. Goals
2.1 Product goals
The system must:

Run the full coding-agent harness inside an isolated E2B sandbox.

Support at least five concurrent users initially.

Stream agent activity to the browser in real time.

Preserve work through sandbox pauses, crashes, replacements, and cold rebuilds.

Allow multiple observers while enforcing one active driver.

Meter model and compute usage accurately.

Support paid wallet credits and promotional credits.

Keep model-provider credentials outside the sandbox.

Store canonical project source in Git.

Store canonical agent history in an append-only event model.

Present a provider-neutral Skarmy product identity.

Retain feature parity with the authorized harness wherever technically practical.

2.2 Engineering goals
The system must:

Avoid rewriting the harness all at once.

Introduce provider neutrality through narrow interfaces.

Keep the existing tool loop and orchestration logic largely intact.

Isolate harness-specific behavior inside an adapter.

Allow the product UI and broker to develop against a fake harness.

Support versioned templates and versioned checkpoint formats.

Survive duplicate delivery, network interruption, and broker restart.

Allow future model-provider adapters without modifying the product layer.

Support incremental rollout behind feature flags.

3. Non-goals
The initial release will not:

Guarantee identical behavior across every model provider.

Implement all model providers before launch.

Normalize every provider-specific caching or reasoning feature.

Provide perfect deterministic replay of external side effects.

Support unrestricted public access to sandbox ports.

Use R2 as a Git server.

Build a custom Git hosting platform.

Replace GitHub in the first version.

Horizontally scale every internal service independently on day one.

Preserve original product cloud services that are not required for the Skarmy product.

Preserve original branding or account flows.

Promise exact session restoration when a checkpoint is incompatible or corrupt.

4. Legal and source-control premise
The source migration is based on explicit written authorization from the original rights holder.

Before implementation begins, Skarmy should preserve:

The original authorization

Any attribution requirements

Any redistribution limitations

Any restrictions on branding removal

Any restrictions on prompts or proprietary assets

Any required copyright or legal notices

Legally required notices may remain in private legal documentation or distributed notice files even when product-facing branding is removed.

The authorized source must be preserved in an immutable internal reference branch or repository.

Recommended layout:

skarmy-ai/authorized-harness-reference
└── original-authorized/<exact-import-sha>

skarmy-ai/agent-runtime
├── main
├── integration/provider-abstraction
├── integration/headless-server
└── migration/product-neutralization
The product should not build directly from the public source repository or a moving upstream branch.

Every production E2B template must pin:

harnessCommitSha
adapterCommitSha
templateVersion
protocolVersion
checkpointFormatVersion
5. Terminology
5.1 Harness
The core coding-agent runtime responsible for:

Model interaction

Tool selection

Tool execution

Context management

Session logic

Compaction

Subagents

Skills

Plugins

Permissions

Checkpointable internal state

5.2 Adapter
The thin harness-aware component running inside the sandbox.

It:

Starts and resumes the harness

Translates Skarmy commands into harness-native commands

Translates harness-native events into Skarmy normalized events

Assigns stable source event IDs when necessary

Performs broker authentication

Handles checkpoint requests

Reports health and lifecycle status

The adapter is the only product component allowed to depend directly on harness internals.

5.3 Broker
The trusted session coordinator.

It:

Authenticates browser connections

Owns driver and observer roles

Sequences canonical events

Persists events before broadcasting

Replays missed events

Dispatches commands

Deduplicates commands

Enforces session ownership

Coordinates sandbox lifecycle

Streams normalized events to clients

5.4 Skarmy edge service
The initial unified deployment containing:

WebSocket broker

Inference gateway

Preview proxy

These remain separate internal modules even if deployed together.

5.5 Inference gateway
The trusted model-access service.

It:

Holds model-provider credentials

Authenticates sandbox requests

Routes requests to configured providers

Enforces model, token, and spend limits

Streams responses

Records authoritative usage

Supports provider adapters

5.6 Canonical event
An immutable, sequenced record of meaningful session activity stored in Postgres and eventually archived to R2.

5.7 Session branch
A Git branch used as a durable scratch workspace for one agent session.

5.8 Published main
The user-approved canonical project state.

6. Target architecture
Browser
  │
  │ Authenticated WebSocket
  ▼
Skarmy Edge
  ├── Session Broker
  ├── Inference Gateway
  └── Preview Proxy
  │
  │ Authenticated server-side WebSocket
  ▼
E2B Sandbox
  ├── In-sandbox Adapter
  ├── Agent Harness
  ├── Project Workspace
  ├── Dev Server
  └── Session Runtime State
Durable systems:

GitHub
- Published project source
- Session branches
- Commit history

Postgres
- Projects
- Sessions
- Runs
- Canonical events
- Wallet and ledger
- Usage events
- Command outbox
- Driver lease mirror
- Commit and checkpoint references

Redis
- Live pub/sub
- Hot replay buffer
- Temporary token deltas
- Driver lease
- Active-run budget state
- Short-lived command deduplication

R2
- Event archive chunks
- Harness checkpoints
- Uploads
- Screenshots
- Build artifacts
- Large logs
- Large partial snapshots

E2B Snapshot
- Warm runtime cache
- Filesystem
- Running processes
- Dev server state
- Harness process state
7. Repository structure
Recommended internal repositories:

skarmy-ai/agent-runtime
- authorized harness derivative
- provider-neutral core interfaces
- headless runtime
- tool loop
- sessions
- compaction
- skills/plugins/MCP
- provider gateway client
- runtime tests

skarmy-ai/agent-adapter
- broker protocol client
- command translation
- event normalization
- checkpoint integration
- adapter health
- fake harness

skarmy-ai/product
- browser UI
- broker
- inference gateway
- preview proxy
- persistence
- billing
- GitHub integration
- E2B orchestration

skarmy-ai/e2b-template
- template Dockerfile
- runtime installation
- adapter installation
- CI build scripts
- template version metadata
A monorepo is acceptable initially, but the boundaries must remain explicit.

8. Capability-preservation requirement
Before major refactoring, create a capability inventory and parity test suite.

The migration is not complete unless the system preserves or deliberately replaces the following.

8.1 Core coding capabilities
Read files

Write files

Patch files

Create and delete files

Search files

Glob files

Grep repository contents

Run shell commands

Run builds

Run tests

Install dependencies

Inspect Git status

Generate diffs

Create commits

Work with worktrees

Start development servers

Inspect running processes

8.2 Agent capabilities
Multi-turn sessions

Streaming assistant output

Tool calls

Tool results

Parallel tool calls where supported

Tool failure recovery

Automatic retries

Context compaction

Session resume

Interrupt

Mid-run steering

Queued next-turn messages

Permission requests

Plan mode

Subagents

Tasks

Skills

Plugins

Hooks

MCP servers

Agent teams if included in the authorized source

8.3 Operational capabilities
Headless mode

Structured event output

Stable run/message/tool identifiers

Checkpoint export

Checkpoint restore

Usage reporting

Health checks

Graceful shutdown

Crash recovery

OOM recovery

Dev-server restart

Each capability must have at least one test fixture and one explicit migration status:

UNCHANGED
WRAPPED
REIMPLEMENTED
REMOVED
DEFERRED
9. Product-neutralization requirements
“No trace of the original product” means no original product identity in user-facing or distributed runtime artifacts, except where legally required.

The following must be replaced:

Package name

Binary name

CLI commands

Process titles

UI titles

Help text

Error messages

Documentation

Config directories

Environment variable names

Telemetry event names

HTTP user agents

Product URLs

Login flows

Subscription messaging

Quota messaging

Referral flows

Update flows

Hosted-service references

Model-family UI labels

Generated metadata

Docker labels

Source maps distributed to customers

Public error stack traces

Recommended identity:

Package: @skarmy-ai/agent-runtime
Binary: skarmy-agent
Config directory: ~/.skarmy-agent
Project config: .skarmy/
Instruction file: AGENTS.md
Protocol scheme: skarmy-agent://
Environment prefix: SKARMY_AGENT_
Provider names may exist only in:

Private provider adapter code

Internal observability fields

Legal notices

Provider configuration controlled by administrators

They must not define the product identity.

10. Forbidden-brand CI scan
CI must scan all distributed artifacts.

Example:

rg -n -i \
  'anthropic|claude|claude-code|claude_code|claude\.ai|sonnet|opus|haiku|\.claude' \
  dist/ \
  public/ \
  web/ \
  docs/ \
  package.json \
  Dockerfile
The scan must cover:

Compiled JavaScript

Source maps

Browser bundles

Docker layers

Binary strings

CLI output

Help output

Error strings

Public documentation

Telemetry event names

Configuration output

Generated project files

HTTP headers

Use a small explicit allowlist for:

Private provider adapters

Internal tests

Legally required notices

Compatibility migration code that is not distributed

11. Provider-neutral model interface
The core harness must not directly import a provider SDK.

Introduce a provider-neutral interface:

export interface ModelRuntime {
  stream(
    request: ModelRequest,
    context: ModelContext
  ): AsyncIterable<ModelEvent>;

  estimateTokens?(
    request: ModelRequest
  ): Promise<TokenEstimate>;

  capabilities(): Promise<ModelCapabilities>;
}
11.1 Canonical model request
export interface ModelRequest {
  requestId: string;
  sessionId: string;
  runId: string;

  modelAlias: string;

  system: ContentBlock[];
  messages: CanonicalMessage[];
  tools: ToolDefinition[];

  toolChoice?: ToolChoice;
  reasoning?: ReasoningOptions;
  cacheHints?: CacheHint[];

  maxOutputTokens?: number;
  temperature?: number;

  metadata?: Record<string, unknown>;
}
11.2 Canonical streamed events
export type ModelEvent =
  | {
      type: "message_started";
      messageId: string;
    }
  | {
      type: "text_delta";
      messageId: string;
      deltaIndex: number;
      utf8ByteOffset: number;
      text: string;
    }
  | {
      type: "reasoning_delta";
      messageId: string;
      deltaIndex: number;
      text: string;
    }
  | {
      type: "tool_call_started";
      messageId: string;
      toolCallId: string;
      toolName: string;
    }
  | {
      type: "tool_call_delta";
      toolCallId: string;
      jsonDelta: string;
    }
  | {
      type: "tool_call_completed";
      toolCall: ToolCall;
    }
  | {
      type: "usage";
      usage: ModelUsage;
    }
  | {
      type: "message_completed";
      result: ModelResult;
    }
  | {
      type: "error";
      error: ModelError;
    };
11.3 Canonical usage
export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;

  providerRequestId?: string;
  resolvedProvider?: string;
  resolvedModel?: string;
}
The sandbox-reported usage is diagnostic only. The inference gateway is the authoritative billing source.

12. Model capability negotiation
The runtime must not infer behavior solely from model names.

export interface ModelCapabilities {
  streaming: boolean;
  toolUse: boolean;
  parallelToolUse: boolean;
  structuredOutput: boolean;

  reasoning:
    | "none"
    | "opaque"
    | "summary"
    | "streaming";

  promptCaching:
    | "none"
    | "automatic"
    | "explicit";

  images: boolean;
  documents: boolean;
  continuation: boolean;

  contextWindow: number;
  maxOutputTokens: number;
}
Fallback behavior:

No prompt caching
→ Ignore cache hints

No parallel tool calls
→ Execute tool calls serially

No streamed reasoning
→ Emit reasoning-status events only

No provider-native continuation
→ Resume from canonical transcript

No image input
→ Reject or preprocess images

Smaller context window
→ Trigger compaction earlier
The runtime must preserve graceful degradation instead of crashing.

13. Provider-agnostic inference gateway
13.1 Sandbox configuration
The sandbox receives:

SKARMY_MODEL_GATEWAY_URL
SKARMY_MODEL_GATEWAY_TOKEN
SKARMY_MODEL_ALIAS
SKARMY_MODEL_PROTOCOL
SKARMY_SESSION_ID
SKARMY_RUN_ID
The sandbox must not receive:

ANTHROPIC_API_KEY
OPENAI_API_KEY
OPENROUTER_API_KEY
AWS provider credentials
Vertex provider credentials
Any long-lived model-provider credential
13.2 Gateway token
The gateway token is:

Short-lived

Run-scoped

Session-scoped

User-scoped

Budget-scoped

Model-scoped

Revocable

Suggested claims:

{
  "sub": "session-id",
  "runId": "run-id",
  "userId": "user-id",
  "projectId": "project-id",
  "generation": 12,
  "allowedModels": ["balanced"],
  "maxSpendMicros": 500000,
  "expiresAt": "..."
}
13.3 Gateway responsibilities
The gateway must:

Authenticate the token.

Validate session generation.

Validate the active run.

Validate the user and organization.

Check wallet reservation.

Resolve model alias.

Enforce allowed model.

Enforce maximum input and output limits.

Enforce run, session, and daily spend caps.

Inject provider credentials.

Translate protocol if required.

Stream the response.

Record provider request IDs.

Record authoritative usage.

Calculate raw provider cost.

Calculate billed cost.

Emit immutable usage events.

Stop or reject requests when budget is exhausted.

Redact sensitive headers and logs.

Expose independent health and latency metrics.

13.4 Initial provider strategy
Phase 1 implementation:

Provider-neutral gateway interface
        ↓
Anthropic-compatible request surface
        ↓
Single configured provider
Later:

Gateway
├── Provider adapter A
├── Provider adapter B
├── Provider adapter C
└── OpenRouter-style routing adapter
The initial implementation may be protocol-compatible with the current harness without making that protocol the permanent internal architecture.

14. Headless harness server
The primary production entrypoint must be headless.

Recommended entrypoints:

src/entrypoints/server.ts
src/entrypoints/cli.ts
src/entrypoints/interactive.tsx
Production command:

skarmy-agent server \
  --workspace /workspace/project \
  --session-dir /var/lib/skarmy/session \
  --socket /run/skarmy/agent.sock
The interactive terminal UI may remain for internal debugging but must not define the production runtime.

14.1 Required commands
The headless runtime must support:

start_session
resume_session
user_message
steer
queue
interrupt
permission_response
checkpoint
health
shutdown
14.2 Harness interface
export interface AgentBackend {
  start(options: StartOptions): Promise<AgentSession>;
  resume(options: ResumeOptions): Promise<AgentSession>;
}

export interface AgentSession {
  send(message: UserMessage): Promise<void>;
  steer(message: UserMessage): Promise<void>;
  queue(message: UserMessage): Promise<void>;
  interrupt(): Promise<void>;

  respondToPermission(
    response: PermissionResponse
  ): Promise<void>;

  checkpoint(): Promise<CheckpointDescriptor>;

  events(): AsyncIterable<NativeAgentEvent>;

  close(): Promise<void>;
}
The Skarmy adapter depends on this interface, not on internal UI code.

15. Canonical session format
Raw provider messages must not be the durable session format.

export interface CanonicalMessage {
  id: string;
  runId?: string;

  role:
    | "system"
    | "user"
    | "assistant"
    | "tool";

  blocks: ContentBlock[];

  createdAt: string;

  providerMetadata?: Record<string, unknown>;
}
Content blocks:

export type ContentBlock =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "reasoning";
      text?: string;
      opaqueReference?: string;
    }
  | {
      type: "image";
      mediaType: string;
      reference: string;
    }
  | {
      type: "document";
      reference: string;
    }
  | {
      type: "tool_call";
      call: ToolCall;
    }
  | {
      type: "tool_result";
      result: ToolResult;
    };
Provider-specific continuation or cache information must be stored as optional metadata and must not be required for basic replay.

16. In-sandbox adapter
The adapter wraps the harness without requiring the product broker to understand harness internals.

16.1 Adapter responsibilities
Connect to the broker

Authenticate with a short-lived sandbox credential

Track session generation

Reject stale-generation commands

Deduplicate broker commands

Start or resume the harness

Forward messages

Forward steering commands

Queue messages

Interrupt runs

Resolve permission responses

Normalize native events

Assign stable source event IDs

Export checkpoints

Report runtime health

Report dev-server readiness

Report workspace changes

Gracefully stop the harness

16.2 Adapter exclusions
The adapter must not:

Hold provider credentials

Perform wallet billing

Publish directly to main

Create GitHub repositories

Trust browser commands directly

Become the canonical event store

Perform customer authentication

Decide organization authorization

Calculate authoritative model cost

17. Browser-to-broker protocol
17.1 Browser commands
attach
user_message
interrupt
permission_response
request_driver
release_driver
cancel_queued_message
publish
pause
resume
Example:

{
  "type": "user_message",
  "cmdId": "uuid",
  "mode": "queue",
  "text": "Add authentication",
  "attachments": []
}
17.2 Roles
driver
- may send prompts
- may interrupt
- may resolve permissions
- may publish
- may pause/resume
- may cancel queue items

observer
- may attach
- may replay events
- may view preview
- may request driver role
The broker must enforce roles server-side for every command.

18. Broker-to-browser protocol
Canonical messages:

attached
lifecycle
event
text_delta
preview
command_ack
driver_changed
balance_updated
run_started
run_ended
error
Example canonical event envelope:

{
  "type": "event",
  "sessionId": "session-id",
  "seq": 1042,
  "generation": 12,
  "runId": "run-id",
  "kind": "TOOL_CALL",
  "payload": {},
  "createdAt": "..."
}
19. Canonical event kinds
All durable semantic events share one per-session sequence stream.

Recommended kinds:

SESSION_CREATED
SESSION_RESUMED
SESSION_PAUSED
SESSION_FAILED
SESSION_RECOVERED

DRIVER_CHANGED

USER_INPUT
QUEUED_MESSAGE_ADDED
QUEUED_MESSAGE_CANCELLED
QUEUED_MESSAGE_DISPATCHED

RUN_STARTED
RUN_INTERRUPTING
RUN_INTERRUPTED
RUN_COMPLETED
RUN_FAILED

ASSISTANT_MESSAGE_STARTED
ASSISTANT_PARTIAL
ASSISTANT_TEXT
THINKING_STATUS

TOOL_CALL
TOOL_PERMISSION_REQUEST
TOOL_PERMISSION_RESPONSE
TOOL_RESULT

WORKSPACE_CHANGED
CHECKPOINT_CREATED
COMMIT_CREATED
PUBLISH_STARTED
PUBLISH_COMPLETED
PUBLISH_FAILED

PREVIEW_READY
PREVIEW_CHANGED
PREVIEW_FAILED

USAGE_RECORDED
BALANCE_LOW
OUT_OF_CREDITS

ERROR
Message and Fragment tables remain compacted/materialized read models.

Events
- Canonical append-only history

Messages
- Thread-oriented projection

Fragments
- Tool/file/output-oriented projection
20. Sequencing and fencing
20.1 Sequence authority
Postgres is authoritative for durable sequence assignment in the initial implementation.

Safe order:

assign sequence
→ persist event
→ commit transaction
→ publish to Redis
→ broadcast to clients
Never broadcast an event before persistence.

Sequences must be:

Unique per session

Strictly increasing

Allowed to contain gaps

Never reused

Recommended constraint:

UNIQUE(sessionId, seq)
20.2 Session generation
sessionGeneration fences brokers and sandbox runtimes.

It changes when:

A broker takes ownership

A sandbox is replaced

A sandbox resumes under a new coordinator

A stale coordinator must be fenced

Every broker-to-adapter command carries sessionGeneration.

The adapter rejects commands from older generations.

20.3 Driver epoch
driverEpoch is separate from sessionGeneration.

It changes when:

A driver is granted

A driver is replaced

A driver lease expires

A takeover occurs

Every browser write command carries driverEpoch.

A browser command with a stale driver epoch is rejected.

21. Idempotency
21.1 Browser command idempotency
Every browser command includes cmdId.

Uniqueness:

UNIQUE(sessionId, cmdId)
Duplicate commands return the existing acknowledgement without reapplying the operation.

21.2 Adapter event idempotency
Every adapter event includes sourceEventId.

Uniqueness:

UNIQUE(sessionId, sessionGeneration, sourceEventId)
If the same source event is redelivered, the broker returns the previously assigned sequence.

A reused sourceEventId with a different payload hash is a protocol violation.

21.3 Event immutability
Canonical events are append-only.

Do not update event payloads after insertion.

Use:

INSERT ... ON CONFLICT DO NOTHING
Do not use a general overwrite-style upsert.

22. Durable outbound command log
The broker must not rely only on in-memory command dispatch.

OutboundCommand
- id
- cmdId
- sessionId
- sessionGeneration
- type
- payload
- status
- attempts
- createdAt
- sentAt
- acknowledgedAt
- completedAt
Statuses:

PENDING
SENT
ACKED
COMPLETED
FAILED
CANCELLED
Flow:

Accept browser command
→ Persist command
→ Persist canonical command event
→ Dispatch to adapter
→ Adapter deduplicates cmdId
→ Adapter acknowledges
→ Mark ACKED
After broker restart, resend unacknowledged commands.

23. Streaming and partial messages
Raw token deltas are temporary transport data.

Each delta includes:

{
  "runId": "run-id",
  "messageId": "message-id",
  "deltaIndex": 42,
  "utf8ByteOffset": 1837,
  "text": "..."
}
Do not use JavaScript character count as the only offset.

Use:

deltaIndex for ordering and duplicate detection

utf8ByteOffset for reconstruction validation

23.1 Snapshot cadence
Redis snapshot:
approximately every 250–500 ms

Postgres snapshot:
every 2–5 seconds
or every 8–32 KB

Final snapshot:
on completion
on interruption
on failure
on timeout
At completion, produce one canonical ASSISTANT_TEXT event.

Abandoned partial messages must be marked interrupted or failed by a recovery process.

24. Queue, steer, and interrupt semantics
24.1 Queue
A queued message is persisted into a durable FIFO.

It starts only after the current run terminates.

24.2 Steer
A steering message is injected into the active run when the harness supports it.

If there is no active run, it starts a new run.

24.3 Interrupt
Interrupt transitions:

RUNNING
→ INTERRUPTING
→ INTERRUPTED
The system must not report interruption until the harness acknowledges termination.

A forced driver takeover does not automatically interrupt the current run.

The UI may provide a separate:

Take control and interrupt
action.

25. Driver lease
One session may have one driver.

Lease:

sessionId
driverConnId
driverUserId
driverEpoch
expiresAt
Implementation:

Redis holds the live lease

Postgres mirrors durable ownership history

Lease TTL is approximately 30–60 seconds

Heartbeats renew the lease

Missed renewal makes the session driverless

An observer may request control

A forced takeover increments driverEpoch

The old driver becomes an observer

Old commands are rejected

Driver takeover must not modify sessionGeneration.

26. Persistence model
26.1 Git
Git stores:

Published source

Session branch checkpoints

User-approved project history

Diffs

Reverts

Merge history

26.2 Postgres
Postgres stores:

Users

Organizations

Projects

Sessions

Runs

Events

Message projections

Fragment projections

Usage events

Wallets

Credit transactions

Outbound commands

Queue items

Driver history

Commit references

Checkpoint references

Sandbox lifecycle records

26.3 R2
R2 stores:

Archived event chunks

Harness checkpoint objects

Large partial snapshots

Uploaded files

Screenshots

Large tool outputs

Build artifacts

Long logs

26.4 E2B
E2B stores temporary active state:

Working filesystem

Dev server

Running harness

Local caches

Local package installations

Process memory

E2B is a warm cache, not the ultimate source of truth.

27. GitHub repository model
27.1 Repository creation
On project creation:

Control plane creates a private repository.

Repository is seeded from the Skarmy base scaffold.

main becomes the published canonical branch.

Project stores mainSha.

Suggested name:

skarmy-ai/vibe-<projectId>
27.2 GitHub Apps
Use separate trust levels.

Provisioner/publisher App
Server-side only:

Repository administration

Repository creation

Contents write

Publish to protected main

Sandbox workspace App
Injected only through short-lived credential retrieval:

One repository

Contents write

Push to session/*

No ability to update protected main

No repository administration

Prefer separate GitHub Apps so a compromised sandbox token cannot impersonate the trusted publisher.

27.3 Session branch
Each session uses:

session/<sessionId>
The session records:

baseMainSha
lastCommitSha
lastPublishedSha
28. Commit cadence
Create one durable commit per completed run.

Also create WIP commits:

Every 2–5 minutes while dirty

Every 20–50 file-changing operations

Before pause

Before interruption

Before template upgrade

Before sandbox destruction

WIP commits must be pushed immediately.

Example commit metadata:

skarmy-wip: session=<id> run=<id> checkpoint=<number>
Run-complete commit:

skarmy-run: session=<id> run=<id>
The adapter or trusted workspace controller should own commit creation.

Publishing to main remains server-side.

29. Publish model
Use explicit Publish.

Flow:

Driver clicks Publish
→ Acquire project publish lock
→ Fetch current main
→ Compare current mainSha with session baseMainSha
→ Rebase or merge session checkpoint
→ Run validation
→ Squash session changes
→ Trusted publisher updates main
→ Record published SHA
→ Emit PUBLISH_COMPLETED
If main changed:

No conflict
→ Rebase and validate

Conflict
→ Start in-product conflict-resolution run
or
→ Create optional GitHub PR
The system must never silently overwrite another session.

Only the trusted publisher identity may update main.

30. R2 event archival
Do not store one indefinitely rewritten transcript object.

Use immutable chunks:

sessions/<sessionId>/events/000000001-000010000.jsonl.zst
sessions/<sessionId>/events/000010001-000020000.jsonl.zst
sessions/<sessionId>/manifest.json
Manifest entry:

firstSeq
lastSeq
objectKey
checksum
eventSchemaVersion
compression
createdAt
At initial scale, retain semantic events in Postgres longer than seven days. Implement archival interfaces early, but defer aggressive pruning until necessary.

31. Harness checkpoints
Checkpoint metadata:

{
  "sessionId": "...",
  "harnessVersion": "...",
  "harnessCommitSha": "...",
  "checkpointVersion": 1,
  "templateVersion": "...",
  "protocolVersion": "...",
  "commitSha": "...",
  "lastEventSeq": 1042,
  "createdAt": "...",
  "checksum": "..."
}
Recovery order:

Compatible checkpoint
→ Resume exact supported state

Checkpoint unavailable or incompatible
→ Restore Git workspace
→ Seed harness from canonical event transcript

Transcript unavailable
→ Start fresh session with compacted summary
Exact resume must only be claimed when tested after process death and fresh-sandbox restoration.

32. E2B template
32.1 Template purpose
The template provides a reusable execution environment.

It must not bake one customer application.

It contains:

Node

Git

pnpm

Required system utilities

Harness build

Adapter build

Warm package cache

Runtime users

Startup scripts

Health checks

OOM self-heal logic

Dev-server restart logic

32.2 Suggested filesystem
/opt/skarmy/harness
/opt/skarmy/adapter
/workspace/project
/var/lib/skarmy/session
/run/skarmy
32.3 Users
harness user
- owns runtime
- owns adapter
- owns session state
- cannot be modified by project code

workspace user
- owns project files
- runs generated application code
- has no sudo
- cannot modify runtime binaries
The generated project must not have write access to the harness or adapter installation.

32.4 Template sizing
Initial target:

2–4 vCPU
4–8 GiB RAM
Actual size must be chosen from measured:

Idle RSS

Peak RSS

Build memory

Tool concurrency

Repository indexing

Next.js build load

Browser automation load

33. E2B startup lifecycle
Cold start:

Provision sandbox from versioned template
→ Start adapter
→ Adapter authenticates with broker
→ Clone repository
→ Checkout session branch
→ Restore checkpoint from R2
→ Start harness
→ Resume session
→ Start dev server
→ Report preview readiness
Warm resume:

Reconnect to paused sandbox
→ Reauthenticate adapter
→ Rotate gateway token
→ Refresh Git credential access
→ Verify processes
→ Restart dead processes
→ Resume live session
The system must test repeated pause/resume cycles, not only one pause.

34. Secret handling
No long-lived secret may enter the sandbox.

34.1 Allowed sandbox credentials
Short-lived Skarmy gateway token

Short-lived broker credential

Short-lived Git credential

Short-lived checkpoint upload credential

Short-lived preview registration credential

34.2 Forbidden sandbox credentials
Model-provider keys

Database admin credentials

Stripe secrets

GitHub App private key

E2B account-level secret

R2 master credentials

Clerk secret key

Publisher GitHub token

34.3 Runtime credential delivery
Do not rely only on environment variables restored from snapshots.

On resume:

Adapter reconnects.

Broker validates generation.

Broker supplies new runtime credentials.

Adapter stores them in memory.

Old credentials expire.

Restart processes that cannot safely rotate credentials.

Git credentials should be fetched only when required through a credential helper.

35. Network isolation
Set:

allowPublicTraffic: false
All sandbox traffic must pass through authenticated Skarmy services.

35.1 Control port
Broker
→ E2B traffic token
→ Adapter control port
The browser never connects directly.

35.2 Preview port
Browser
→ Signed preview URL or first-party cookie
→ Skarmy preview proxy
→ E2B traffic token
→ Sandbox dev server
The preview proxy must support:

HTTP streaming

WebSocket upgrade

Turbopack/Next.js HMR

Clerk organization authorization

Signed short-lived preview URLs

Cookie rewriting

Header filtering

Rate limiting

Timeout controls

Preview revocation

35.3 Egress
Initial allowed control destinations:

Skarmy inference gateway

GitHub

Approved package registries

Skarmy checkpoint APIs

Approved project-specific services

Generated applications may request additional domains.

These must be:

Logged

Explicitly approved

Applied per project where possible

Denied by default for high-risk destinations

36. Billing and metering
36.1 Wallet model
One displayed balance, backed by separate balances:

Promotional credits
- consumed first
- may expire

Purchased credits
- consumed second
- do not silently expire
Use integer microdollars:

1 USD = 1,000,000 micros
36.2 Compute meter
The trusted control plane records:

sandboxId
sessionId
configuration
startedAt
stoppedAt
lastMeteredAt
rawCostMicros
billedCostMicros
Compute usage is based on authoritative sandbox lifecycle intervals.

Accrual may be emitted approximately every 60 seconds and on pause or shutdown.

36.3 Model meter
The inference gateway records:

provider
model
inputTokens
outputTokens
cacheReadTokens
cacheWriteTokens
reasoningTokens
providerRequestId
rawCostMicros
billedCostMicros
rateCardVersion
The sandbox cannot determine the authoritative billed amount.

36.4 Usage event
UsageEvent
- id
- idempotencyKey
- walletId
- organizationId
- userId
- projectId
- sessionId
- runId
- meter
- quantity
- unit
- rawCostMicros
- billedCostMicros
- rateCardVersion
- source
- periodStart
- periodEnd
- createdAt
Meters:

COMPUTE
MODEL
STORAGE
NETWORK
OTHER
36.5 Budget reservation
Before a run:

Determine maximum allowed run spend.

Reserve that amount from available balance.

Mint a gateway token with maxSpendMicros.

Start the run.

Settle actual usage.

Release unused reservation.

The gateway must stop additional model spending when the run budget is exhausted.

36.6 Guardrails
Idle auto-pause

Pre-run minimum balance

Per-run spend cap

Per-session spend cap

Per-day spend cap

Organization spend cap

Maximum concurrent sandboxes

Maximum output tokens

Maximum tool-run duration

Pause on insufficient balance

Never destroy the workspace because of balance

36.7 Trial credits
Initial free-tier policy:

$3–$5 one-time promotional credit
14–30 day expiration
One concurrent sandbox
$1–$2 maximum per session
No recurring monthly grant
37. Error handling
37.1 Broker failure
New broker takes ownership
→ Increment sessionGeneration
→ Recover durable sequence state
→ Reconnect adapter
→ Replay unacknowledged commands
→ Replay events to clients
37.2 Sandbox OOM
Detect process failure
→ Restart harness or dev server
→ If sandbox survives, resume locally
→ If sandbox is unrecoverable, cold rebuild from Git and checkpoint
37.3 Provider overload
Gateway receives overload/rate limit
→ Apply bounded retry/backoff
→ Emit lifecycle event
→ Preserve run state
→ Fail cleanly after retry budget
37.4 Out of credits
Stop new provider calls
→ Finish safe accounting
→ Interrupt or terminate active run
→ Commit dirty workspace
→ Pause sandbox
→ Preserve Git and checkpoint state
→ Emit OUT_OF_CREDITS
37.5 Preview failure
Detect dev-server death
→ Attempt restart
→ Emit PREVIEW_FAILED
→ Preserve agent session
37.6 Checkpoint corruption
Reject corrupt checkpoint
→ Restore project from Git
→ Resume from canonical transcript
→ Emit recovery event
38. Observability
The system must record:

38.1 Broker metrics
Active sessions

Active WebSockets

Events per second

Replay duration

Replay source

Command acknowledgement latency

Duplicate command count

Fencing rejection count

Driver takeover count

Broker reconnect count

38.2 Gateway metrics
Requests per provider

Time to first token

Total request latency

Streaming disconnects

Provider errors

Rate-limit responses

Token counts

Cache hit counts

Cost per run

Margin per run

Budget rejections

38.3 Sandbox metrics
Provision time

Resume time

Cold rebuild time

Harness RSS

Dev-server RSS

CPU

Disk usage

Process restart count

OOM count

Pause/resume success

Checkpoint duration

38.4 Git metrics
Commit latency

Push failure count

Publish success

Publish conflict count

Rebase failure count

Repository creation failure

38.5 Security metrics
Unauthorized preview attempts

Invalid gateway tokens

Stale-generation commands

Cross-organization access attempts

Egress denials

Secret-scan findings

Logs must redact:

Provider credentials

Gateway tokens

Git tokens

File contents by default

User prompts by default

Tool arguments containing secrets

Reasoning content

Database credentials

39. Telemetry replacement
Replace all original telemetry with Skarmy-controlled events.

Recommended names:

agent.session.started
agent.session.resumed
agent.session.paused
agent.run.started
agent.run.completed
agent.run.failed
agent.tool.started
agent.tool.completed
agent.permission.requested
agent.permission.resolved
agent.compaction.completed
agent.checkpoint.created
agent.provider.requested
agent.provider.completed
agent.provider.failed
agent.workspace.changed
agent.publish.completed
Telemetry must be opt-in or governed by the product’s privacy policy.

Do not transmit source code or prompts as routine analytics.

40. Migration strategy
Do not begin with a global rename.

Use the following sequence.

Phase A: Baseline and inventory
Deliver:

Exact source commit

Capability inventory

Provider-dependency inventory

Hosted-service inventory

Branding-string inventory

Environment-variable inventory

Config-path inventory

Prompt inventory

Current session-format documentation

Current event-format documentation

Resource benchmark

No behavior changes.

Phase B: Parity fixtures
Create fixtures for:

Simple response

File edit

Multi-tool run

Permission request

Interrupt

Queue

Steering

Tool retry

Compaction

Resume

Subagent

MCP

Parallel tools

Crash during streaming

Provider error

These become the regression baseline.

Phase C: Introduce canonical interfaces
Add:

ModelRuntime

ModelRequest

ModelEvent

CanonicalMessage

ContentBlock

ModelCapabilities

AgentBackend

AgentSession

Keep the existing provider implementation behind a compatibility adapter.

Phase D: Extract model access
Move direct provider calls out of the core query engine.

Target:

QueryEngine
→ ModelRuntime
→ GatewayClient
No provider SDK imports remain in the core orchestration package.

Phase E: Add headless server
Implement:

Start

Resume

Send

Steer

Queue

Interrupt

Permission response

Checkpoint

Health

Shutdown

The existing interactive UI becomes an optional client.

Phase F: Replace hosted services
Replace or remove:

Original login

Original subscription detection

Original quota service

Original remote session service

Original managed settings

Original update service

Original analytics

Original referral APIs

Original hosted MCP registry

Original account bootstrap

Phase G: Product neutralization
Replace:

Package identity

CLI identity

Config paths

Environment variables

Process names

UI strings

Documentation

Prompts

Error messages

Telemetry

URLs

Model labels

Phase H: E2B adapter integration
Implement:

Broker connection

Generation fencing

Command dedupe

Event normalization

Checkpoint upload

Git session branch

Dev-server lifecycle

Preview registration

Phase I: Provider-neutral gateway
Implement:

Short-lived tokens

Budget enforcement

Model alias resolution

Provider credential injection

Usage metering

Streaming

Provider error normalization

Initial implementation may use one provider-compatible protocol.

Phase J: Second provider validation
Add one additional provider adapter to prove that provider neutrality is real.

This may happen after production launch, but before claiming broad multi-provider parity.

41. Phased product rollout
Phase 0: De-risking
Required proofs:

Harness builds reproducibly

Harness image fits E2B limits

Measured RSS is acceptable

Adapter controls real harness

Structured streaming works

Pause/resume works repeatedly

Cold rebuild works

Checkpoint restores on fresh sandbox

Gateway pass-through works

Preview proxy supports HMR WebSockets

Browser-to-broker-to-adapter WSS works

No provider credential enters sandbox

Exit criteria:

Three successful pause/resume cycles

Successful cold rebuild after sandbox destruction

Successful prompt-to-edit-to-preview flow

Resource report completed

No critical blocker

Phase 1: Closed internal prototype
Includes:

One project

One internal user

Real harness

Adapter

Live streaming

Preview

Session branch

Internal direct or gateway-backed model access

Restrictions:

No external customers

No public sandbox provider keys

No production billing

No claims of high availability

Phase 2A: Core production path
Includes:

Broker

Clerk authorization

Canonical events

Sequencing

Idempotency

Command outbox

Driver lease

Inference gateway

Authoritative metering

Spend reservations

Spend caps

Wallet integration

Phase 2B: Durable workspace
Includes:

GitHub App

Repo per project

Session branch

Explicit Publish

Pause/resume

Cold rebuild

Harness checkpoints

Authenticated preview proxy

Phase 2C: Cutover
Includes:

R2 archive interface

Promotional credits

Billing migration

Organization isolation

Feature-flag rollout

Old-path fallback

Production monitoring

Customer rollout

Phase 3: Hardening and scale
Includes:

Additional provider adapters

Horizontal broker scaling

Independent gateway scaling

More granular egress controls

Collaboration polish

Advanced conflict resolution

Aggressive event archival

Enterprise audit controls

42. Testing strategy
42.1 Unit tests
Required areas:

Model request normalization

Provider event normalization

Canonical session serialization

Tool-call mapping

Permission mapping

Sequence allocation

Generation fencing

Driver epoch validation

Command deduplication

Source-event deduplication

Usage calculations

Wallet settlement

Git commit and publish logic

Checkpoint validation

Forbidden-brand scanning

42.2 Integration tests
Required scenarios:

Broker to adapter

Adapter to real harness

Adapter to fake harness

Gateway streaming

Queue

Steering

Interrupt

Permission flow

Broker reconnect

Sandbox reconnect

Event replay

Duplicate commands

Duplicate adapter events

Stale-generation commands

Driver takeover

Git push

Publish conflict

Preview proxy HMR

Checkpoint restore

42.3 End-to-end tests
Required flows:

Prompt
→ stream
→ tool call
→ file edit
→ preview
→ commit
→ publish
→ pause
→ resume
Additional flows:

Kill broker mid-stream

Kill adapter mid-stream

Kill sandbox during file edit

Destroy sandbox and cold rebuild

Exhaust wallet mid-run

Force provider rate limit

Duplicate browser command after reconnect

Attempt stale-driver command

Attempt cross-organization preview access

Publish from two concurrent sessions

Resume from old checkpoint version

42.4 Load tests
Initial target:

Five concurrent active users

Five active sandboxes

Multiple observers per session

Long-running streamed responses

Large token delta volume

Concurrent preview traffic

Concurrent Git pushes

Measure:

Broker memory

Gateway latency

Event persistence latency

Replay latency

Preview proxy throughput

Postgres connection usage

Redis memory growth

42.5 Soak tests
Run for several hours with:

Repeated prompts

Repeated pause/resume

Repeated dev-server restarts

Large workspace changes

Continuous streaming

Periodic broker restart

Periodic adapter reconnect

43. Fake harness requirement
A fake harness must implement the same adapter-facing contract.

Scenarios:

normal
slow-stream
permission
tool-failure
retry
interrupt
queue
steer
crash-mid-message
duplicate-events
out-of-order-events
checkpoint
resume
provider-rate-limit
large-output
Example:

fake-harness --scenario crash-mid-message
The broker and UI teams should be able to work without access to the full authorized harness source.

44. Security requirements
44.1 Trust boundaries
Trusted:

Control plane

Broker

Inference gateway

Publisher

Wallet ledger

Postgres

Partially trusted:

Adapter

Harness runtime

Untrusted:

Generated project code

User-provided repository code

Shell commands

Build scripts

Package-install scripts

Preview application

Sandbox filesystem contents controlled by the project

44.2 Required controls
No provider keys in sandbox

No publisher key in sandbox

Protected main

Session-scoped Git access

Short-lived credentials

Separate runtime and workspace users

No passwordless sudo

Authenticated preview proxy

Broker-side organization checks

Gateway-side wallet checks

Event persistence before broadcast

Command idempotency

Session generation fencing

Driver epoch fencing

Dependency lockfiles

Secret scanning

Artifact scanning

Egress restrictions

Audit logging

45. CI/CD requirements
Every pull request must run:

Type checking

Unit tests

Integration tests

Capability parity tests

Dependency audit

License scan

Secret scan

Forbidden-brand scan

Docker build

Container smoke test

Fake harness tests

Gateway compatibility tests

Template build pipeline:

Select pinned harness SHA
→ Select pinned adapter SHA
→ Build immutable image
→ Run smoke tests
→ Run harness scenario test
→ Publish versioned E2B template
→ Record template metadata
→ Mark candidate
→ Promote after validation
Do not use a mutable production template tag without an immutable version record.

46. Version compatibility
Maintain an explicit compatibility table:

Template	Harness	Adapter	Protocol	Checkpoint
2026.06.19.1	abc123	def456	1	1
2026.06.20.1	abc789	def900	1	1
2026.07.01.1	ghi123	jkl456	2	2
Existing paused sessions should resume using a compatible runtime.

Checkpoint migration must be explicit. Do not silently load unknown checkpoint versions.

47. Acceptance criteria
The migration is complete when:

The runtime builds without direct provider credentials.

Core orchestration imports no provider SDK.

Model traffic passes through the Skarmy gateway.

Product-facing artifacts pass the forbidden-brand scan.

All required capabilities have parity tests.

The headless interface supports start, resume, queue, steer, interrupt, permissions, checkpoint, and shutdown.

The adapter emits normalized events.

Broker sequencing survives restart.

Duplicate commands are not re-executed.

Duplicate adapter events are not duplicated.

Stale broker commands are fenced.

Stale driver commands are fenced.

The workspace survives sandbox destruction through Git and checkpoint recovery.

Explicit Publish safely updates main.

Provider credentials never enter user-accessible sandboxes.

Preview traffic is authenticated.

Billing is based on gateway and control-plane meters.

Spend caps are enforced before negative balance exposure.

Five concurrent active users pass load testing.

Three consecutive pause/resume cycles pass.

A full cold rebuild passes.

Capability parity is documented.

Legally required attribution is preserved.

Distributed documentation and UI contain only Skarmy branding.

48. Immediate engineering deliverables
Before implementation planning, prepare:

1. Exact authorized source commit
2. Written authorization stored internally
3. Capability inventory
4. Provider-coupling inventory
5. Hosted-service dependency inventory
6. Branding-string inventory
7. Prompt inventory
8. Current event schema
9. Current session/checkpoint schema
10. Resource benchmark
11. Parity fixtures
12. HARNESS_INTEGRATION.md
13. Fake harness
14. Proposed canonical interfaces
15. Proposed repository structure
16. Migration dependency graph
49. First implementation milestone
The first code milestone should prove one narrow path:

Real authorized harness
→ ModelRuntime abstraction
→ Skarmy gateway client
→ Headless adapter
→ Fake broker
→ One streamed coding turn
→ One tool call
→ One file edit
→ One checkpoint
→ Resume in a fresh process
This milestone must not include broad renaming or UI changes.

It proves that the highest-risk abstraction boundary works before large-scale product neutralization begins.

50. Engineering directive
The project is not a cosmetic rebrand.

The engineering task is:

Preserve the authorized harness’s tool loop, permission system, workspace tooling, session management, context compaction, MCP, plugins, skills, tasks, subagents, and orchestration behavior. Extract all model access behind a provider-neutral ModelRuntime, route inference through the trusted Skarmy gateway, replace original hosted-product services with Skarmy services, create canonical provider-neutral session and event formats, expose a headless server, and remove original product identity from all user-facing and distributed artifacts while preserving any legally required notices.

No engineer or coding agent should perform a broad global rename until the provider, session, event, checkpoint, and hosted-service boundaries are documented and covered by parity tests.