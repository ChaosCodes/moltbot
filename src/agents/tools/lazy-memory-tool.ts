/**
 * Lazy Memory Tool - Agent tools for LLM-based memory
 *
 * Tools for searching and retrieving memories without embedding.
 * The LLM does the heavy lifting through summaries.
 */

import { Type } from "@sinclair/typebox";
import type { AnyAgentTool } from "./common.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import {
  searchLazyMemory,
  readLazyMemory,
  getLazyMemoryStats,
  listAllTopics,
} from "../../memory/lazy-memory.js";
import { loadAllSummaries } from "../../memory/session-summarizer.js";
import { jsonResult, readStringParam, readNumberParam } from "./common.js";

const log = createSubsystemLogger("tools/lazy-memory");

// ============================================================================
// Tool Schemas
// ============================================================================

const LazyMemorySearchSchema = Type.Object({
  query: Type.String({
    description: "Search query - keywords or natural language describing what you're looking for",
  }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 20,
      description: "Max results (default: 5)",
    }),
  ),
  sessionKey: Type.Optional(Type.String({ description: "Filter to specific session" })),
  topics: Type.Optional(Type.Array(Type.String(), { description: "Filter by topics" })),
});

const LazyMemoryReadSchema = Type.Object({
  sessionKey: Type.String({ description: "Session to read from" }),
  chunkId: Type.Optional(Type.String({ description: "Chunk ID to read (from search results)" })),
  startLine: Type.Optional(Type.Number({ description: "Start line number" })),
  endLine: Type.Optional(Type.Number({ description: "End line number" })),
});

const LazyMemoryStatsSchema = Type.Object({});

const LazyMemoryTopicsSchema = Type.Object({
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 50,
      description: "Max topics to return (default: 20)",
    }),
  ),
});

// ============================================================================
// Tool Implementations
// ============================================================================

export interface LazyMemoryToolOptions {
  workspaceDir: string;
  agentId: string;
  agentSessionKey?: string;
}

/**
 * Create lazy_memory_search tool.
 *
 * Searches across all conversation summaries using keywords.
 * Returns relevant chunks with their summaries - use lazy_memory_read
 * to get the full original conversation.
 */
export function createLazyMemorySearchTool(opts: LazyMemoryToolOptions): AnyAgentTool {
  return {
    label: "Search Memory",
    name: "lazy_memory_search",
    description: `Search through past conversations using keywords or natural language.
Returns summaries of relevant conversation chunks.
Use this to find past discussions, decisions, or context.
For full details, use lazy_memory_read with the returned chunkId.`,
    parameters: LazyMemorySearchSchema,
    execute: async (_toolCallId, args) => {
      const params = args as Record<string, unknown>;
      const query = readStringParam(params, "query", { required: true });

      if (!query || query.trim().length < 2) {
        return jsonResult({ error: "Query must be at least 2 characters" });
      }

      const limit = readNumberParam(params, "limit") ?? 5;
      const sessionKey = readStringParam(params, "sessionKey");
      const topics = Array.isArray(params.topics)
        ? (params.topics as string[]).filter((t) => typeof t === "string")
        : undefined;

      try {
        const results = await searchLazyMemory({
          workspaceDir: opts.workspaceDir,
          agentId: opts.agentId,
          query: query.trim(),
          limit,
          sessionKey,
          topics,
        });

        if (results.length === 0) {
          return jsonResult({
            query: query.trim(),
            matchCount: 0,
            hint: "No matches found. Try different keywords or use lazy_memory_topics to see available topics.",
            results: [],
          });
        }

        // Format results for agent
        const formatted = results.map((r) => ({
          chunkId: r.chunk.chunkId,
          sessionKey: r.chunk.sessionKey,
          summary: r.chunk.summary,
          topics: r.chunk.topics,
          userFocus: r.chunk.participants.user,
          assistantFocus: r.chunk.participants.assistant,
          importance: r.chunk.importance,
          timestamp: r.chunk.startTimestamp,
          score: Math.round(r.score * 100) / 100,
          // Include line info for lazy_memory_read
          startLine: r.chunk.startLine,
          endLine: r.chunk.endLine,
        }));

        log.info(`lazy_memory_search: query="${query}" found ${results.length} matches`);

        return jsonResult({
          query: query.trim(),
          matchCount: results.length,
          results: formatted,
        });
      } catch (err) {
        log.error(`lazy_memory_search failed: ${err}`);
        return jsonResult({ error: `Search failed: ${err}` });
      }
    },
  };
}

/**
 * Create lazy_memory_read tool.
 *
 * Reads the full original conversation for a specific chunk.
 * Use after lazy_memory_search to get detailed context.
 */
export function createLazyMemoryReadTool(opts: LazyMemoryToolOptions): AnyAgentTool {
  return {
    label: "Read Memory",
    name: "lazy_memory_read",
    description: `Read the full original conversation for a memory chunk.
Use this after lazy_memory_search to get the complete context.
Provide either chunkId (from search results) or startLine/endLine.`,
    parameters: LazyMemoryReadSchema,
    execute: async (_toolCallId, args) => {
      const params = args as Record<string, unknown>;
      const sessionKey = readStringParam(params, "sessionKey", { required: true });

      if (!sessionKey) {
        return jsonResult({ error: "sessionKey is required" });
      }

      let startLine = readNumberParam(params, "startLine");
      let endLine = readNumberParam(params, "endLine");

      // If chunkId provided, look up the lines from summary
      const chunkId = readStringParam(params, "chunkId");
      if (chunkId && (startLine === undefined || endLine === undefined)) {
        const summaries = await loadAllSummaries(opts.workspaceDir);
        for (const summary of summaries) {
          const chunk = summary.chunks.find((c) => c.chunkId === chunkId);
          if (chunk) {
            startLine = chunk.startLine;
            endLine = chunk.endLine;
            break;
          }
        }
      }

      if (startLine === undefined || endLine === undefined) {
        return jsonResult({
          error: "Must provide either chunkId or both startLine and endLine",
        });
      }

      try {
        const result = await readLazyMemory({
          workspaceDir: opts.workspaceDir,
          agentId: opts.agentId,
          sessionKey,
          startLine,
          endLine,
        });

        if (!result) {
          return jsonResult({ error: `Session not found: ${sessionKey}` });
        }

        log.info(
          `lazy_memory_read: session=${sessionKey} lines=${startLine}-${endLine} messages=${result.messages.length}`,
        );

        return jsonResult({
          sessionKey: result.sessionKey,
          lineRange: { start: startLine, end: endLine },
          messageCount: result.messages.length,
          messages: result.messages,
        });
      } catch (err) {
        log.error(`lazy_memory_read failed: ${err}`);
        return jsonResult({ error: `Read failed: ${err}` });
      }
    },
  };
}

/**
 * Create lazy_memory_stats tool.
 *
 * Get statistics about the memory system.
 */
export function createLazyMemoryStatsTool(opts: LazyMemoryToolOptions): AnyAgentTool {
  return {
    label: "Memory Stats",
    name: "lazy_memory_stats",
    description: `Get statistics about the memory system.
Shows session count, chunk count, topics, and time range.`,
    parameters: LazyMemoryStatsSchema,
    execute: async () => {
      try {
        const stats = await getLazyMemoryStats(opts.workspaceDir);

        return jsonResult({
          sessionCount: stats.sessionCount,
          chunkCount: stats.chunkCount,
          topicCount: stats.totalTopics.length,
          timeRange: {
            oldest: stats.oldestChunk,
            newest: stats.newestChunk,
          },
          sampleTopics: stats.totalTopics.slice(0, 10),
        });
      } catch (err) {
        log.error(`lazy_memory_stats failed: ${err}`);
        return jsonResult({ error: `Stats failed: ${err}` });
      }
    },
  };
}

/**
 * Create lazy_memory_topics tool.
 *
 * List all topics available for filtering searches.
 */
export function createLazyMemoryTopicsTool(opts: LazyMemoryToolOptions): AnyAgentTool {
  return {
    label: "Memory Topics",
    name: "lazy_memory_topics",
    description: `List all topics extracted from conversations.
Use these topics to filter lazy_memory_search.`,
    parameters: LazyMemoryTopicsSchema,
    execute: async (_toolCallId, args) => {
      const params = args as Record<string, unknown>;
      const limit = readNumberParam(params, "limit") ?? 20;

      try {
        const topicCounts = await listAllTopics(opts.workspaceDir);

        // Sort by count descending
        const sorted = Array.from(topicCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit);

        return jsonResult({
          topicCount: topicCounts.size,
          topics: sorted.map(([topic, count]) => ({ topic, count })),
        });
      } catch (err) {
        log.error(`lazy_memory_topics failed: ${err}`);
        return jsonResult({ error: `Topics failed: ${err}` });
      }
    },
  };
}

// ============================================================================
// Tool Registration Helper
// ============================================================================

/**
 * Create all lazy memory tools.
 *
 * Note: Summarization is handled by watcher (real-time) and cron (scheduled).
 * No manual summarize tool is exposed to agents.
 */
export function createLazyMemoryTools(opts: LazyMemoryToolOptions): AnyAgentTool[] {
  return [
    createLazyMemorySearchTool(opts),
    createLazyMemoryReadTool(opts),
    createLazyMemoryStatsTool(opts),
    createLazyMemoryTopicsTool(opts),
  ];
}
