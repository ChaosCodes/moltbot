/**
 * Lazy Memory Watcher - Automatic summarization trigger
 *
 * Watches session transcripts and triggers LLM summarization
 * when conversations accumulate beyond thresholds.
 *
 * Groups messages by channel/user (not by session file) and
 * only summarizes affected groups when sessions update.
 */

import path from "node:path";
import {
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MIN_NEW_MESSAGES,
  DEFAULT_DEBOUNCE_MS,
} from "../agents/lazy-memory-config.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { onSessionTranscriptUpdate } from "../sessions/transcript-events.js";
import {
  extractGroupsFromSession,
  loadGroupedSummary,
  loadMessagesForGroup,
  summarizeByGroup,
  summarizeSingleGroup,
  type LlmGenerator,
  type MessageGroup,
} from "./session-summarizer.js";

const log = createSubsystemLogger("memory/lazy-memory-watcher");

// ============================================================================
// Types
// ============================================================================

export interface LazyMemoryWatcherOptions {
  /** Workspace directory for storing summaries */
  workspaceDir: string;
  /** Agent ID */
  agentId: string;
  /** LLM generator for summarization */
  llm: LlmGenerator;
  /** Messages per chunk (default: 200) */
  chunkSize?: number;
  /** Minimum new messages before triggering summary (default: 200) */
  minNewMessages?: number;
  /** Debounce time in ms (default: 30000 = 30s) */
  debounceMs?: number;
}

export interface LazyMemoryWatcher {
  /** Start watching */
  start(): void;
  /** Stop watching */
  stop(): void;
  /** Process historical messages accumulated since last run */
  catchUp(): Promise<{ chunksProcessed: number; groupsProcessed: number }>;
  /** Force summarization of a specific group */
  summarizeGroup(groupType: MessageGroup, groupKey: string): Promise<void>;
  /** Check if watcher is active */
  isActive(): boolean;
}

// ============================================================================
// Implementation
// ============================================================================

/**
 * Generate a unique key for a group.
 */
function groupKey(groupType: MessageGroup, groupKeyName: string): string {
  return `${groupType}:${groupKeyName}`;
}

/**
 * Create a lazy memory watcher that auto-summarizes groups.
 */
export function createLazyMemoryWatcher(opts: LazyMemoryWatcherOptions): LazyMemoryWatcher {
  const {
    workspaceDir,
    agentId,
    llm,
    chunkSize = DEFAULT_CHUNK_SIZE,
    minNewMessages = DEFAULT_MIN_NEW_MESSAGES,
    debounceMs = DEFAULT_DEBOUNCE_MS,
  } = opts;

  let unsubscribe: (() => void) | null = null;
  // Track pending groups (not sessions) for debouncing
  const pendingGroups = new Map<string, NodeJS.Timeout>();
  let active = false;

  /**
   * Check if a group needs summarization based on accumulated messages.
   */
  async function groupNeedsSummarization(
    groupType: MessageGroup,
    groupKeyName: string,
  ): Promise<boolean> {
    try {
      // Load all messages for this group
      const messages = await loadMessagesForGroup(agentId, groupType, groupKeyName);
      const currentCount = messages.length;

      if (currentCount < minNewMessages) {
        return false;
      }

      // Generate summary key for lookup
      const sanitizedKey = groupKeyName.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_").slice(0, 50);
      const summaryKey = `${groupType}-${sanitizedKey}`;

      // Get existing summary
      const existingSummary = await loadGroupedSummary(workspaceDir, summaryKey);

      if (!existingSummary) {
        // No summary yet, need at least minNewMessages
        return currentCount >= minNewMessages;
      }

      // Check if enough new messages for a new chunk
      const summarizedCount = existingSummary.totalMessages;
      const newMessages = currentCount - summarizedCount;

      return newMessages >= minNewMessages;
    } catch (err) {
      log.debug(`Error checking summarization need for ${groupType}-${groupKeyName}: ${err}`);
      return false;
    }
  }

  /**
   * Process a group that may need summarization.
   */
  async function processGroup(groupType: MessageGroup, groupKeyName: string) {
    try {
      const shouldSummarize = await groupNeedsSummarization(groupType, groupKeyName);
      if (!shouldSummarize) {
        log.debug(`Group ${groupType}-${groupKeyName} does not need summarization yet`);
        return;
      }

      log.info(`Auto-summarizing group ${groupType}-${groupKeyName}`);

      const result = await summarizeSingleGroup({
        llm,
        workspaceDir,
        agentId,
        groupType,
        groupKey: groupKeyName,
        chunkSize,
      });

      if (result.processed) {
        log.info(
          `Group ${groupType}-${groupKeyName} summarized: ${result.chunksProcessed} new chunks`,
        );
      } else {
        log.debug(`Group ${groupType}-${groupKeyName} skipped: ${result.reason}`);
      }
    } catch (err) {
      log.error(`Failed to auto-summarize group ${groupType}-${groupKeyName}: ${err}`);
    }
  }

  /**
   * Handle session update event.
   * Extracts affected groups and schedules them for summarization.
   */
  async function handleSessionUpdate(update: { sessionFile: string }) {
    // Check if this session belongs to our agent
    if (!update.sessionFile.includes(agentId)) {
      return;
    }

    // Extract groups from the updated session
    const groups = await extractGroupsFromSession(update.sessionFile);

    if (groups.length === 0) {
      log.debug(`No groups found in session ${path.basename(update.sessionFile)}`);
      return;
    }

    // Schedule each affected group for summarization (with debounce)
    for (const group of groups) {
      const key = groupKey(group.groupType, group.groupKey);

      // Cancel existing timer for this group
      const existingTimer = pendingGroups.get(key);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      // Set new debounced timer
      const timer = setTimeout(() => {
        pendingGroups.delete(key);
        void processGroup(group.groupType, group.groupKey);
      }, debounceMs);

      pendingGroups.set(key, timer);
    }

    log.debug(
      `Session ${path.basename(update.sessionFile)} updated, ` +
        `scheduled ${groups.length} group(s) for summarization`,
    );
  }

  return {
    start() {
      if (active) return;

      unsubscribe = onSessionTranscriptUpdate((update) => {
        void handleSessionUpdate(update);
      });
      active = true;

      log.info(`Lazy memory watcher started for agent ${agentId}`);
    },

    stop() {
      if (!active) return;

      // Cancel all pending timers
      for (const timer of pendingGroups.values()) {
        clearTimeout(timer);
      }
      pendingGroups.clear();

      // Unsubscribe from events
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }

      active = false;
      log.info(`Lazy memory watcher stopped for agent ${agentId}`);
    },

    async catchUp() {
      log.info(`Catching up historical messages for agent ${agentId}`);
      const result = await summarizeByGroup({
        llm,
        workspaceDir,
        agentId,
        chunkSize,
      });
      if (result.chunksProcessed > 0) {
        log.info(
          `Catch-up complete: ${result.chunksProcessed} chunks processed across ${result.groupsProcessed} groups`,
        );
      } else {
        log.debug(`Catch-up: no new chunks needed`);
      }
      return {
        chunksProcessed: result.chunksProcessed,
        groupsProcessed: result.groupsProcessed,
      };
    },

    async summarizeGroup(groupType: MessageGroup, groupKeyName: string) {
      const result = await summarizeSingleGroup({
        llm,
        workspaceDir,
        agentId,
        groupType,
        groupKey: groupKeyName,
        chunkSize,
        force: true,
      });

      log.info(
        `Group ${groupType}-${groupKeyName} force-summarized: ${result.chunksProcessed} chunks`,
      );
    },

    isActive() {
      return active;
    },
  };
}

// ============================================================================
// Global Watcher Registry
// ============================================================================

const watchers = new Map<string, LazyMemoryWatcher>();

/**
 * Get or create a watcher for an agent.
 */
export function getOrCreateWatcher(opts: LazyMemoryWatcherOptions): LazyMemoryWatcher {
  const key = `${opts.agentId}:${opts.workspaceDir}`;

  let watcher = watchers.get(key);
  if (!watcher) {
    watcher = createLazyMemoryWatcher(opts);
    watchers.set(key, watcher);
  }

  return watcher;
}

/**
 * Stop all watchers.
 */
export function stopAllWatchers(): void {
  for (const watcher of watchers.values()) {
    watcher.stop();
  }
  watchers.clear();
}
