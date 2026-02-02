import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { searchLazyMemory, getLazyMemoryStats, listAllTopics } from "./lazy-memory.js";
import { saveSessionSummary, type SessionSummaryIndex } from "./session-summarizer.js";

describe("lazy-memory", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "lazy-memory-test-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe("searchLazyMemory", () => {
    beforeEach(async () => {
      // Create test summaries
      const summary1: SessionSummaryIndex = {
        sessionKey: "session-1",
        agentId: "test-agent",
        lastUpdated: "2025-01-30T10:00:00Z",
        totalMessages: 20,
        chunks: [
          {
            chunkId: "session-1-chunk-0",
            sessionKey: "session-1",
            startLine: 0,
            endLine: 10,
            startTimestamp: "2025-01-30T09:00:00Z",
            endTimestamp: "2025-01-30T09:30:00Z",
            summary: "Discussed implementing lazy memory system with LLM summaries",
            topics: ["lazy memory", "llm", "summarization"],
            participants: {
              user: "Wanted to implement memory without embedding",
              assistant: "Designed LLM-based summary system",
            },
            importance: 0.8,
            generatedAt: "2025-01-30T10:00:00Z",
          },
          {
            chunkId: "session-1-chunk-1",
            sessionKey: "session-1",
            startLine: 11,
            endLine: 20,
            startTimestamp: "2025-01-30T09:30:00Z",
            endTimestamp: "2025-01-30T10:00:00Z",
            summary: "Reviewed code structure and created test files",
            topics: ["code review", "testing", "typescript"],
            participants: {
              user: "Asked for code review",
              assistant: "Reviewed and suggested improvements",
            },
            importance: 0.5,
            generatedAt: "2025-01-30T10:00:00Z",
          },
        ],
      };

      const summary2: SessionSummaryIndex = {
        sessionKey: "session-2",
        agentId: "test-agent",
        lastUpdated: "2025-01-30T11:00:00Z",
        totalMessages: 10,
        chunks: [
          {
            chunkId: "session-2-chunk-0",
            sessionKey: "session-2",
            startLine: 0,
            endLine: 10,
            startTimestamp: "2025-01-30T10:30:00Z",
            endTimestamp: "2025-01-30T11:00:00Z",
            summary: "Debugged embedding pipeline issues",
            topics: ["debugging", "embedding", "vector search"],
            participants: {
              user: "Had issues with embedding provider",
              assistant: "Helped troubleshoot and fix",
            },
            importance: 0.6,
            generatedAt: "2025-01-30T11:00:00Z",
          },
        ],
      };

      await saveSessionSummary(tmpDir, summary1);
      await saveSessionSummary(tmpDir, summary2);
    });

    it("should find matches by keyword", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "lazy memory",
      });

      expect(results.length).toBeGreaterThan(0);
      expect(results[0]?.chunk.chunkId).toBe("session-1-chunk-0");
      expect(results[0]?.score).toBeGreaterThan(0);
    });

    it("should find matches by topic", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "embedding",
      });

      expect(results.length).toBeGreaterThan(0);
      // Should find the embedding-related chunk
      const embeddingResult = results.find((r) => r.chunk.topics.includes("embedding"));
      expect(embeddingResult).toBeDefined();
    });

    it("should filter by session", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "memory",
        sessionKey: "session-1",
      });

      expect(results.every((r) => r.chunk.sessionKey === "session-1")).toBe(true);
    });

    it("should filter by topics", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "system",
        topics: ["testing"],
      });

      expect(results.every((r) => r.chunk.topics.includes("testing"))).toBe(true);
    });

    it("should respect limit", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "memory embedding",
        limit: 1,
      });

      expect(results.length).toBe(1);
    });

    it("should return empty for no matches", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "xyznonexistent",
      });

      expect(results.length).toBe(0);
    });

    it("should sort by score descending", async () => {
      const results = await searchLazyMemory({
        workspaceDir: tmpDir,
        agentId: "test-agent",
        query: "llm summary",
        limit: 10,
      });

      for (let i = 1; i < results.length; i++) {
        expect(results[i - 1]!.score).toBeGreaterThanOrEqual(results[i]!.score);
      }
    });
  });

  describe("getLazyMemoryStats", () => {
    beforeEach(async () => {
      const summary: SessionSummaryIndex = {
        sessionKey: "stats-test",
        agentId: "test",
        lastUpdated: "2025-01-30T10:00:00Z",
        totalMessages: 30,
        chunks: [
          {
            chunkId: "chunk-1",
            sessionKey: "stats-test",
            startLine: 0,
            endLine: 10,
            startTimestamp: "2025-01-29T10:00:00Z",
            endTimestamp: "2025-01-29T11:00:00Z",
            summary: "First chunk",
            topics: ["topic-a", "topic-b"],
            participants: { user: "U", assistant: "A" },
            importance: 0.5,
            generatedAt: "2025-01-30T10:00:00Z",
          },
          {
            chunkId: "chunk-2",
            sessionKey: "stats-test",
            startLine: 11,
            endLine: 20,
            startTimestamp: "2025-01-30T10:00:00Z",
            endTimestamp: "2025-01-30T11:00:00Z",
            summary: "Second chunk",
            topics: ["topic-b", "topic-c"],
            participants: { user: "U", assistant: "A" },
            importance: 0.5,
            generatedAt: "2025-01-30T10:00:00Z",
          },
        ],
      };

      await saveSessionSummary(tmpDir, summary);
    });

    it("should return correct stats", async () => {
      const stats = await getLazyMemoryStats(tmpDir);

      expect(stats.sessionCount).toBe(1);
      expect(stats.chunkCount).toBe(2);
      expect(stats.totalTopics).toContain("topic-a");
      expect(stats.totalTopics).toContain("topic-b");
      expect(stats.totalTopics).toContain("topic-c");
      expect(stats.oldestChunk).toBe("2025-01-29T10:00:00Z");
      expect(stats.newestChunk).toBe("2025-01-30T11:00:00Z");
    });
  });

  describe("listAllTopics", () => {
    beforeEach(async () => {
      const summary: SessionSummaryIndex = {
        sessionKey: "topics-test",
        agentId: "test",
        lastUpdated: "2025-01-30T10:00:00Z",
        totalMessages: 20,
        chunks: [
          {
            chunkId: "chunk-1",
            sessionKey: "topics-test",
            startLine: 0,
            endLine: 10,
            startTimestamp: "2025-01-30T10:00:00Z",
            endTimestamp: "2025-01-30T10:30:00Z",
            summary: "Test",
            topics: ["common", "rare"],
            participants: { user: "U", assistant: "A" },
            importance: 0.5,
            generatedAt: "2025-01-30T10:00:00Z",
          },
          {
            chunkId: "chunk-2",
            sessionKey: "topics-test",
            startLine: 11,
            endLine: 20,
            startTimestamp: "2025-01-30T10:30:00Z",
            endTimestamp: "2025-01-30T11:00:00Z",
            summary: "Test 2",
            topics: ["common", "common"], // duplicate
            participants: { user: "U", assistant: "A" },
            importance: 0.5,
            generatedAt: "2025-01-30T10:00:00Z",
          },
        ],
      };

      await saveSessionSummary(tmpDir, summary);
    });

    it("should count topic occurrences", async () => {
      const topics = await listAllTopics(tmpDir);

      expect(topics.get("common")).toBe(3); // appears 3 times total
      expect(topics.get("rare")).toBe(1);
    });
  });
});
