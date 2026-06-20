/**
 * Binding to the authorized harness's real `QueryEngine` (boundaries.md §4, §49).
 *
 * `createRealHarnessBackend` bootstraps the harness (cwd/session), assembles a
 * real `QueryEngineConfig` per session (tools, commands, app state, file cache),
 * bridges permissions to Skarmy permission events, and returns an
 * {@link AgentBackend} the socket server can drive.
 *
 * All harness symbols are loaded via **dynamic import** so the provider-coupled
 * `src/` graph never enters the brand-scanned runtime surface or the isolated
 * `skarmy` typecheck. This path is validated in the integration environment (it
 * needs a live Skarmy gateway for model calls); it is not exercised by the unit
 * suite.
 */

import type { AgentBackend } from '../core/backend.ts'
import type {
  CreateEngineOptions,
  EngineFactory,
  PermissionDecision,
  QueryEngineLike,
} from './sdkTypes.ts'
import { RealHarnessBackend, type RealHarnessOptions } from './realHarness.ts'

export interface CreateRealHarnessOptions {
  /** Customer project workspace (boundaries.md §2.8). */
  workspaceDir: string
  /** Provider-neutral model alias; the gateway resolves it (§2.6). */
  modelAlias?: string
  runtimeVersions?: RealHarnessOptions['runtimeVersions']
  /** Module base for the harness source; default is the in-repo `src`. */
  srcBase?: string
  now?: () => string
}

// The harness modules are untyped here (loaded dynamically). We rely on the
// signatures documented in skarmy/docs/HARNESS_INTEGRATION.md.
// biome-ignore lint/suspicious/noExplicitAny: dynamic harness module surface
type AnyModule = Record<string, any>

function buildFileCache(cacheMod: AnyModule): unknown {
  const make = cacheMod.createFileStateCacheWithSizeLimit
  if (typeof make !== 'function') {
    throw new Error('harness fileStateCache.createFileStateCacheWithSizeLimit not found')
  }
  const size = cacheMod.READ_FILE_STATE_CACHE_SIZE ?? 1000
  const bytes = cacheMod.DEFAULT_MAX_CACHE_SIZE_BYTES ?? 25 * 1024 * 1024
  return make(size, bytes)
}

/** Construct an {@link AgentBackend} backed by the real `QueryEngine`. */
export async function createRealHarnessBackend(
  opts: CreateRealHarnessOptions,
): Promise<AgentBackend> {
  const base = opts.srcBase ?? '../../src'

  const [shell, state, toolsMod, appStateMod, commandsMod, cacheMod, engineMod] =
    (await Promise.all([
      import(`${base}/utils/Shell.ts`),
      import(`${base}/bootstrap/state.ts`),
      import(`${base}/tools.ts`),
      import(`${base}/state/AppStateStore.ts`),
      import(`${base}/commands.ts`),
      import(`${base}/utils/fileStateCache.ts`),
      import(`${base}/QueryEngine.ts`),
    ])) as AnyModule[]

  // Bootstrap working directory + session before any tool execution (§5 of the
  // integration map): the harness keys cwd/session off global bootstrap state.
  shell.setCwd?.(opts.workspaceDir)
  state.setOriginalCwd?.(opts.workspaceDir)
  state.setProjectRoot?.(opts.workspaceDir)
  state.getSessionId?.()

  const factory: EngineFactory = async ({
    initialMessages,
    canUseTool,
    abortController,
  }: CreateEngineOptions): Promise<QueryEngineLike> => {
    const appState = appStateMod.getDefaultAppState()
    const tools = toolsMod.getTools(appState.toolPermissionContext)
    const commands = await commandsMod.getCommands(opts.workspaceDir)
    const readFileCache = buildFileCache(cacheMod)

    const config = {
      cwd: opts.workspaceDir,
      tools,
      commands,
      mcpClients: [],
      agents: [],
      getAppState: () => appState,
      // biome-ignore lint/suspicious/noExplicitAny: harness AppState is dynamic
      setAppState: (f: (prev: any) => any) => {
        Object.assign(appState, f(appState))
      },
      readFileCache,
      initialMessages: initialMessages ?? [],
      abortController,
      includePartialMessages: true, // stream `assistant_text_delta` (§2.4)
      userSpecifiedModel: opts.modelAlias,
      // Adapt the harness's 6-arg CanUseToolFn to our 3-arg permission bridge.
      canUseTool: async (
        // biome-ignore lint/suspicious/noExplicitAny: harness tool type is dynamic
        tool: any,
        input: Record<string, unknown>,
        _ctx: unknown,
        _assistantMessage: unknown,
        toolUseID: string,
      ) => {
        const toolName = typeof tool === 'string' ? tool : (tool?.name ?? 'unknown')
        const decision: PermissionDecision = await canUseTool(toolName, input, toolUseID)
        return decision.behavior === 'deny'
          ? { behavior: 'deny', message: decision.message }
          : { behavior: 'allow', updatedInput: decision.updatedInput ?? input }
      },
    }

    return new engineMod.QueryEngine(config) as QueryEngineLike
  }

  return new RealHarnessBackend({
    factory,
    now: opts.now,
    runtimeVersions: opts.runtimeVersions,
  })
}
