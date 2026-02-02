/**
 * Lazy Memory - LLM-based memory search and retrieval
 *
 * Instead of embedding + vector search, we use:
 * 1. LLM-generated summaries as semantic index
 * 2. Keyword matching on summaries
 * 3. Lazy loading of original content when needed
 *
 * Philosophy: Let the LLM do the heavy lifting.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { resolveSessionTranscriptsDirForAgent } from "../config/sessions/paths.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import {
  loadAllSummaries,
  loadSessionSummary,
  loadMessagesForGroup,
  parseSessionTranscript,
  type ChunkSummary,
  type LlmGenerator,
  type MessageGroup,
  type SessionSummaryIndex,
} from "./session-summarizer.js";

const log = createSubsystemLogger("memory/lazy-memory");

// ============================================================================
// Types
// ============================================================================

export interface LazyMemorySearchResult {
  /** The chunk summary that matched */
  chunk: ChunkSummary;
  /** Why this chunk matched (for debugging) */
  matchReason: string;
  /** Relevance score (0-1) */
  score: number;
}

export interface LazyMemorySearchOptions {
  /** Workspace directory */
  workspaceDir: string;
  /** Agent ID */
  agentId: string;
  /** Search query (keywords or natural language) */
  query: string;
  /** Max results to return */
  limit?: number;
  /** Min score threshold */
  minScore?: number;
  /** Filter by session key */
  sessionKey?: string;
  /** Filter by topics */
  topics?: string[];
  /** Filter by time range */
  timeRange?: {
    start?: Date;
    end?: Date;
  };
}

export interface LazyMemoryReadOptions {
  /** Workspace directory */
  workspaceDir: string;
  /** Agent ID */
  agentId: string;
  /** Session key */
  sessionKey: string;
  /** Start line (inclusive) */
  startLine: number;
  /** End line (inclusive) */
  endLine: number;
}

export interface LazyMemoryReadResult {
  sessionKey: string;
  startLine: number;
  endLine: number;
  messages: Array<{
    role: "user" | "assistant";
    content: string;
    timestamp: string;
  }>;
}

// ============================================================================
// Search Implementation
// ============================================================================

const DEFAULT_LIMIT = 10;
const DEFAULT_MIN_SCORE = 0.1;

/**
 * Score a chunk against search query using keyword matching.
 *
 * This is intentionally simple - the LLM-generated summaries
 * already capture the semantic meaning.
 */
function scoreChunk(chunk: ChunkSummary, query: string): { score: number; reason: string } {
  const lowerQuery = query.toLowerCase();
  const queryWords = lowerQuery.split(/\s+/).filter((w) => w.length > 2);

  let score = 0;
  const reasons: string[] = [];

  // Check summary text
  const lowerSummary = chunk.summary.toLowerCase();
  for (const word of queryWords) {
    if (lowerSummary.includes(word)) {
      score += 0.3;
      reasons.push(`summary contains "${word}"`);
    }
  }

  // Check topics (higher weight)
  for (const topic of chunk.topics) {
    const lowerTopic = topic.toLowerCase();
    if (lowerQuery.includes(lowerTopic) || lowerTopic.includes(lowerQuery)) {
      score += 0.4;
      reasons.push(`topic match: ${topic}`);
    }
    for (const word of queryWords) {
      if (lowerTopic.includes(word)) {
        score += 0.2;
        reasons.push(`topic contains "${word}"`);
      }
    }
  }

  // Check participant descriptions
  const userFocus = chunk.participants.user.toLowerCase();
  const assistantFocus = chunk.participants.assistant.toLowerCase();
  for (const word of queryWords) {
    if (userFocus.includes(word)) {
      score += 0.15;
      reasons.push(`user focus contains "${word}"`);
    }
    if (assistantFocus.includes(word)) {
      score += 0.15;
      reasons.push(`assistant focus contains "${word}"`);
    }
  }

  // Boost by importance
  score *= 0.5 + chunk.importance * 0.5;

  // Normalize to 0-1
  score = Math.min(1, score);

  return {
    score,
    reason: reasons.length > 0 ? reasons.slice(0, 3).join("; ") : "no direct match",
  };
}

/**
 * Search across all session summaries.
 */
export async function searchLazyMemory(
  opts: LazyMemorySearchOptions,
): Promise<LazyMemorySearchResult[]> {
  const {
    workspaceDir,
    query,
    limit = DEFAULT_LIMIT,
    minScore = DEFAULT_MIN_SCORE,
    sessionKey,
    topics,
    timeRange,
  } = opts;

  // Load summaries
  let summaries: SessionSummaryIndex[];
  if (sessionKey) {
    const summary = await loadSessionSummary(workspaceDir, sessionKey);
    summaries = summary ? [summary] : [];
  } else {
    summaries = await loadAllSummaries(workspaceDir);
  }

  if (summaries.length === 0) {
    log.debug(`No summaries found in ${workspaceDir}`);
    return [];
  }

  // Score all chunks
  const results: LazyMemorySearchResult[] = [];

  for (const summary of summaries) {
    for (const chunk of summary.chunks) {
      // Filter by topics if specified
      if (topics && topics.length > 0) {
        const chunkTopics = new Set(chunk.topics.map((t) => t.toLowerCase()));
        const hasMatchingTopic = topics.some((t) => chunkTopics.has(t.toLowerCase()));
        if (!hasMatchingTopic) continue;
      }

      // Filter by time range if specified
      if (timeRange) {
        const chunkTime = new Date(chunk.startTimestamp);
        if (timeRange.start && chunkTime < timeRange.start) continue;
        if (timeRange.end && chunkTime > timeRange.end) continue;
      }

      // Score the chunk
      const { score, reason } = scoreChunk(chunk, query);

      if (score >= minScore) {
        results.push({
          chunk,
          matchReason: reason,
          score,
        });
      }
    }
  }

  // Sort by score descending
  results.sort((a, b) => b.score - a.score);

  // Limit results
  const limited = results.slice(0, limit);

  log.debug(
    `Lazy memory search: query="${query}" found ${results.length} matches, returning ${limited.length}`,
  );

  return limited;
}

// ============================================================================
// Read Implementation (Lazy Loading)
// ============================================================================

/**
 * Parse sessionKey (summary key) back to groupType and groupKey.
 * Format: "<groupType>-<groupKey>" e.g., "dm-guangtao_zeng", "channel-测"
 */
function parseSummaryKey(sessionKey: string): { groupType: MessageGroup; groupKey: string } | null {
  const validGroupTypes: MessageGroup[] = ["channel", "dm", "cron"];
  for (const groupType of validGroupTypes) {
    const prefix = `${groupType}-`;
    if (sessionKey.startsWith(prefix)) {
      return {
        groupType,
        groupKey: sessionKey.slice(prefix.length),
      };
    }
  }
  return null;
}

/**
 * Read original messages from a session transcript.
 *
 * This is the "lazy load" part - only fetch original content when needed.
 *
 * Note: sessionKey is actually a summary key (e.g., "dm-guangtao_zeng")
 * which maps to messages grouped across multiple session files.
 */
export async function readLazyMemory(
  opts: LazyMemoryReadOptions,
): Promise<LazyMemoryReadResult | null> {
  const { agentId, sessionKey, startLine, endLine } = opts;

  // Parse sessionKey to get groupType and groupKey
  const parsed = parseSummaryKey(sessionKey);
  if (!parsed) {
    log.warn(`Invalid sessionKey format: ${sessionKey}`);
    return null;
  }

  try {
    // Load all messages for this group (across all session files)
    const groupedMessages = await loadMessagesForGroup(agentId, parsed.groupType, parsed.groupKey);

    // Filter to requested line range (using globalIndex as line number)
    const filtered = groupedMessages
      .filter((m) => m.globalIndex >= startLine && m.globalIndex <= endLine)
      .map((m) => ({
        role: m.role,
        content: m.content,
        timestamp: m.timestamp,
      }));

    return {
      sessionKey,
      startLine,
      endLine,
      messages: filtered,
    };
  } catch (err) {
    log.warn(`Failed to read session ${sessionKey}: ${err}`);
    return null;
  }
}

// ============================================================================
// LLM-Assisted Search (Optional Enhancement)
// ============================================================================

/**
 * Build prompt for LLM to refine search results.
 */
export function buildSearchRefinementPrompt(
  query: string,
  results: LazyMemorySearchResult[],
): string {
  const summaries = results
    .map(
      (r, i) =>
        `[${i + 1}] Session: ${r.chunk.sessionKey}
Summary: ${r.chunk.summary}
Topics: ${r.chunk.topics.join(", ")}
Score: ${r.score.toFixed(2)}`,
    )
    .join("\n\n");

  return `User is searching for: "${query}"

Here are the candidate conversation chunks:

${summaries}

Rank these by relevance to the query. Return the indices in order of relevance, comma-separated.
Also note if none are relevant.

Format: RANKING: 1, 3, 2 (or RANKING: none if nothing relevant)`;
}

/**
 * Use LLM to refine search results.
 *
 * This is optional - only use when more precision is needed.
 */
export async function refinedSearch(
  opts: LazyMemorySearchOptions & { llm: LlmGenerator },
): Promise<LazyMemorySearchResult[]> {
  const { llm, ...searchOpts } = opts;

  // Get initial results with more candidates
  const candidates = await searchLazyMemory({
    ...searchOpts,
    limit: Math.min(20, (searchOpts.limit ?? DEFAULT_LIMIT) * 3),
    minScore: 0.05, // Lower threshold for candidates
  });

  if (candidates.length === 0) {
    return [];
  }

  // Ask LLM to rank
  const prompt = buildSearchRefinementPrompt(opts.query, candidates);
  const response = await llm(prompt);

  // Parse ranking
  const rankingMatch = response.match(/RANKING:\s*(.+)/i);
  if (!rankingMatch || rankingMatch[1]?.toLowerCase().includes("none")) {
    return [];
  }

  const indices = rankingMatch[1]
    .split(/[,，]/)
    .map((s) => parseInt(s.trim(), 10) - 1) // Convert to 0-indexed
    .filter((i) => !isNaN(i) && i >= 0 && i < candidates.length);

  // Reorder by LLM ranking
  const refined = indices
    .map((i) => candidates[i])
    .filter((r): r is LazyMemorySearchResult => r !== undefined)
    .slice(0, searchOpts.limit ?? DEFAULT_LIMIT);

  log.debug(`Refined search: ${candidates.length} candidates → ${refined.length} results`);

  return refined;
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get memory statistics.
 */
export async function getLazyMemoryStats(workspaceDir: string): Promise<{
  sessionCount: number;
  chunkCount: number;
  totalTopics: string[];
  oldestChunk: string | null;
  newestChunk: string | null;
}> {
  const summaries = await loadAllSummaries(workspaceDir);

  const allTopics = new Set<string>();
  let oldestTime: string | null = null;
  let newestTime: string | null = null;
  let chunkCount = 0;

  for (const summary of summaries) {
    chunkCount += summary.chunks.length;

    for (const chunk of summary.chunks) {
      // Collect topics
      chunk.topics.forEach((t) => allTopics.add(t));

      // Track time range
      if (!oldestTime || chunk.startTimestamp < oldestTime) {
        oldestTime = chunk.startTimestamp;
      }
      if (!newestTime || chunk.endTimestamp > newestTime) {
        newestTime = chunk.endTimestamp;
      }
    }
  }

  return {
    sessionCount: summaries.length,
    chunkCount,
    totalTopics: Array.from(allTopics).sort(),
    oldestChunk: oldestTime,
    newestChunk: newestTime,
  };
}

/**
 * List all available topics across all summaries.
 */
export async function listAllTopics(workspaceDir: string): Promise<Map<string, number>> {
  const summaries = await loadAllSummaries(workspaceDir);
  const topicCounts = new Map<string, number>();

  for (const summary of summaries) {
    for (const chunk of summary.chunks) {
      for (const topic of chunk.topics) {
        topicCounts.set(topic, (topicCounts.get(topic) ?? 0) + 1);
      }
    }
  }

  return topicCounts;
}
