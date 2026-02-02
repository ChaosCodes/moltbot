/**
 * Lazy Memory Configuration Resolver
 *
 * Resolves lazy memory configuration with defaults.
 */

import type { OpenClawConfig } from "../config/config.js";
import type { LazyMemoryConfig } from "../config/types.tools.js";
import { resolveAgentConfig } from "./agent-scope.js";

// ============================================================================
// Types
// ============================================================================

export type ResolvedLazyMemoryConfig = {
  enabled: boolean;
  autoSummarize: boolean;
  chunkSize: number;
  minNewMessages: number;
  debounceMs: number;
};

// ============================================================================
// Defaults (single source of truth for all lazy memory components)
// ============================================================================

const DEFAULT_ENABLED = true;
const DEFAULT_AUTO_SUMMARIZE = true;
/** Messages per summary chunk */
export const DEFAULT_CHUNK_SIZE = 100;
/** Minimum new messages before triggering summarization */
export const DEFAULT_MIN_NEW_MESSAGES = 100;
/** Debounce time before summarization triggers */
export const DEFAULT_DEBOUNCE_MS = 30_000; // 30 seconds

// ============================================================================
// Resolver
// ============================================================================

function mergeConfig(
  defaults: LazyMemoryConfig | undefined,
  overrides: LazyMemoryConfig | undefined,
): ResolvedLazyMemoryConfig {
  const enabled = overrides?.enabled ?? defaults?.enabled ?? DEFAULT_ENABLED;
  const autoSummarize =
    overrides?.autoSummarize ?? defaults?.autoSummarize ?? DEFAULT_AUTO_SUMMARIZE;
  const chunkSize = overrides?.chunkSize ?? defaults?.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const minNewMessages =
    overrides?.minNewMessages ?? defaults?.minNewMessages ?? DEFAULT_MIN_NEW_MESSAGES;
  const debounceMs = overrides?.debounceMs ?? defaults?.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  return {
    enabled,
    autoSummarize,
    chunkSize: Math.max(5, chunkSize),
    minNewMessages: Math.max(5, minNewMessages),
    debounceMs: Math.max(1000, debounceMs),
  };
}

/**
 * Resolve lazy memory configuration for an agent.
 */
export function resolveLazyMemoryConfig(
  cfg: OpenClawConfig,
  agentId: string,
): ResolvedLazyMemoryConfig | null {
  // Note: Currently there's no global defaults for lazyMemory,
  // so we only look at agent-specific config
  const agentConfig = resolveAgentConfig(cfg, agentId);
  const overrides = agentConfig?.lazyMemory;

  // For now, use empty defaults (will use the hardcoded defaults above)
  const resolved = mergeConfig(undefined, overrides);

  if (!resolved.enabled) return null;
  return resolved;
}
