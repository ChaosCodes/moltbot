/**
 * Sessions Search Tool - Keyword search across all session transcripts
 *
 * Simple grep-like search without embedding or indexing.
 * Agent extracts keywords from user query and searches directly.
 */

import { Type } from "@sinclair/typebox";
import fs from "node:fs/promises";
import path from "node:path";
import type { AnyAgentTool } from "./common.js";
import { resolveSessionTranscriptsDirForAgent } from "../../config/sessions/paths.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import { extractSessionText } from "../../memory/session-files.js";
import { resolveAgentIdFromSessionKey } from "../../routing/session-key.js";
import { jsonResult, readStringParam } from "./common.js";

const log = createSubsystemLogger("tools/sessions-search");

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const SNIPPET_CONTEXT_CHARS = 80;

export interface SessionSearchMatch {
  sessionKey: string;
  timestamp: string;
  role: "user" | "assistant";
  text: string;
  /** Highlighted snippet around the match */
  snippet: string;
}

export interface SessionSearchResult {
  query: string;
  matchCount: number;
  sessionCount: number;
  matches: SessionSearchMatch[];
  truncated: boolean;
}

const SessionsSearchToolSchema = Type.Object({
  query: Type.String({ description: "Keywords to search for (case-insensitive)" }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_LIMIT,
      description: `Max results to return (default: ${DEFAULT_LIMIT}, max: ${MAX_LIMIT})`,
    }),
  ),
  sessionKey: Type.Optional(Type.String({ description: "Search only in this specific session" })),
});

/**
 * Extract a snippet around the match with context
 */
function extractSnippet(
  text: string,
  query: string,
  contextChars: number = SNIPPET_CONTEXT_CHARS,
): string {
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const index = lowerText.indexOf(lowerQuery);

  if (index === -1) {
    // Shouldn't happen, but fallback to start of text
    return text.slice(0, contextChars * 2) + (text.length > contextChars * 2 ? "..." : "");
  }

  const start = Math.max(0, index - contextChars);
  const end = Math.min(text.length, index + query.length + contextChars);

  let snippet = text.slice(start, end);
  if (start > 0) snippet = "..." + snippet;
  if (end < text.length) snippet = snippet + "...";

  return snippet;
}

/**
 * Parse timestamp from JSONL record
 */
function parseTimestamp(record: Record<string, unknown>): string {
  // Try common timestamp fields
  const ts = record.timestamp ?? record.ts ?? record.createdAt ?? record.time;
  if (typeof ts === "string") return ts;
  if (typeof ts === "number") return new Date(ts).toISOString();
  return "";
}

/**
 * Search a single session file for keywords
 */
async function searchSessionFile(
  filePath: string,
  query: string,
  limit: number,
): Promise<SessionSearchMatch[]> {
  const matches: SessionSearchMatch[] = [];
  const lowerQuery = query.toLowerCase();
  const sessionKey = path.basename(filePath, ".jsonl");

  try {
    const content = await fs.readFile(filePath, "utf-8");
    const lines = content.split("\n");

    for (const line of lines) {
      if (!line.trim()) continue;
      if (matches.length >= limit) break;

      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }

      // Only search message records
      if (record.type !== "message") continue;

      const message = record.message as { role?: string; content?: unknown } | undefined;
      if (!message || typeof message.role !== "string") continue;
      if (message.role !== "user" && message.role !== "assistant") continue;

      const text = extractSessionText(message.content);
      if (!text) continue;

      // Case-insensitive search
      if (!text.toLowerCase().includes(lowerQuery)) continue;

      matches.push({
        sessionKey,
        timestamp: parseTimestamp(record),
        role: message.role as "user" | "assistant",
        text: text.length > 500 ? text.slice(0, 500) + "..." : text,
        snippet: extractSnippet(text, query),
      });
    }
  } catch (err) {
    log.debug(`Failed to search session file ${filePath}: ${err}`);
  }

  return matches;
}

/**
 * List all session files for an agent
 */
async function listSessionFiles(agentId: string): Promise<string[]> {
  const dir = resolveSessionTranscriptsDirForAgent(agentId);
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

export function createSessionsSearchTool(opts?: { agentSessionKey?: string }): AnyAgentTool {
  return {
    label: "Search Sessions",
    name: "sessions_search",
    description: `Search across all conversation history using keywords.
Returns matching messages with context snippets.
Use this to find past discussions, decisions, or information from previous conversations.`,
    parameters: SessionsSearchToolSchema,
    execute: async (_toolCallId, args) => {
      const params = args as Record<string, unknown>;
      const query = readStringParam(params, "query", { required: true });

      if (!query || query.trim().length < 2) {
        return jsonResult({
          error: "Query must be at least 2 characters",
        });
      }

      const limit = Math.min(
        MAX_LIMIT,
        typeof params.limit === "number" && Number.isFinite(params.limit)
          ? Math.max(1, Math.floor(params.limit))
          : DEFAULT_LIMIT,
      );

      // Resolve agent ID from session key
      const agentId = opts?.agentSessionKey
        ? resolveAgentIdFromSessionKey(opts.agentSessionKey)
        : "main";

      // Get session files to search
      let sessionFiles: string[];
      const specificSessionKey = readStringParam(params, "sessionKey");

      if (specificSessionKey) {
        // Search only specific session
        const dir = resolveSessionTranscriptsDirForAgent(agentId);
        const filePath = path.join(dir, `${specificSessionKey}.jsonl`);
        try {
          await fs.access(filePath);
          sessionFiles = [filePath];
        } catch {
          return jsonResult({
            error: `Session not found: ${specificSessionKey}`,
          });
        }
      } else {
        // Search all sessions
        sessionFiles = await listSessionFiles(agentId);
      }

      if (sessionFiles.length === 0) {
        return jsonResult({
          query: query.trim(),
          matchCount: 0,
          sessionCount: 0,
          matches: [],
          truncated: false,
        } satisfies SessionSearchResult);
      }

      // Search all files in parallel
      const allMatches: SessionSearchMatch[] = [];
      const sessionsWithMatches = new Set<string>();

      const searchPromises = sessionFiles.map(async (file) => {
        const matches = await searchSessionFile(file, query.trim(), limit);
        return matches;
      });

      const results = await Promise.all(searchPromises);

      for (const matches of results) {
        for (const match of matches) {
          if (allMatches.length >= limit) break;
          allMatches.push(match);
          sessionsWithMatches.add(match.sessionKey);
        }
        if (allMatches.length >= limit) break;
      }

      // Sort by timestamp (newest first)
      allMatches.sort((a, b) => {
        if (!a.timestamp || !b.timestamp) return 0;
        return b.timestamp.localeCompare(a.timestamp);
      });

      const truncated = allMatches.length >= limit;
      const finalMatches = allMatches.slice(0, limit);

      log.info(
        `sessions_search: query="${query}" found ${finalMatches.length} matches in ${sessionsWithMatches.size} sessions`,
      );

      return jsonResult({
        query: query.trim(),
        matchCount: finalMatches.length,
        sessionCount: sessionsWithMatches.size,
        matches: finalMatches,
        truncated,
      } satisfies SessionSearchResult);
    },
  };
}
