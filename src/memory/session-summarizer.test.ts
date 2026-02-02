import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  parseSessionTranscript,
  chunkMessages,
  buildSummaryPrompt,
  parseSummaryResponse,
  summarizeChunk,
  saveSessionSummary,
  loadSessionSummary,
  type SessionChunk,
  type LlmGenerator,
} from "./session-summarizer.js";

describe("session-summarizer", () => {
  describe("parseSessionTranscript", () => {
    let tmpDir: string;

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "session-summarizer-test-"));
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it("should parse valid JSONL transcript", async () => {
      const transcript = [
        JSON.stringify({
          type: "message",
          timestamp: "2025-01-30T10:00:00Z",
          message: { role: "user", content: "Hello" },
        }),
        JSON.stringify({
          type: "message",
          timestamp: "2025-01-30T10:01:00Z",
          message: { role: "assistant", content: "Hi there!" },
        }),
      ].join("\n");

      const filePath = path.join(tmpDir, "test.jsonl");
      await fs.writeFile(filePath, transcript);

      const messages = await parseSessionTranscript(filePath);

      expect(messages).toHaveLength(2);
      expect(messages[0]).toMatchObject({
        role: "user",
        content: "Hello",
        lineNumber: 0,
      });
      expect(messages[1]).toMatchObject({
        role: "assistant",
        content: "Hi there!",
        lineNumber: 1,
      });
    });

    it("should skip non-message records", async () => {
      const transcript = [
        JSON.stringify({ type: "system", data: "init" }),
        JSON.stringify({
          type: "message",
          message: { role: "user", content: "Hello" },
        }),
        JSON.stringify({ type: "tool_call", tool: "test" }),
      ].join("\n");

      const filePath = path.join(tmpDir, "test.jsonl");
      await fs.writeFile(filePath, transcript);

      const messages = await parseSessionTranscript(filePath);

      expect(messages).toHaveLength(1);
      expect(messages[0]?.content).toBe("Hello");
    });

    it("should handle empty file", async () => {
      const filePath = path.join(tmpDir, "empty.jsonl");
      await fs.writeFile(filePath, "");

      const messages = await parseSessionTranscript(filePath);

      expect(messages).toHaveLength(0);
    });
  });

  describe("chunkMessages", () => {
    it("should chunk messages correctly", () => {
      const messages = Array.from({ length: 25 }, (_, i) => ({
        role: "user" as const,
        content: `Message ${i}`,
        timestamp: `2025-01-30T10:${String(i).padStart(2, "0")}:00Z`,
        lineNumber: i,
      }));

      const chunks = chunkMessages(messages, "test-session", 10);

      expect(chunks).toHaveLength(3);
      expect(chunks[0]?.messages).toHaveLength(10);
      expect(chunks[1]?.messages).toHaveLength(10);
      expect(chunks[2]?.messages).toHaveLength(5);
      expect(chunks[0]?.id).toBe("test-session-chunk-0");
      expect(chunks[1]?.id).toBe("test-session-chunk-1");
    });

    it("should handle small message count", () => {
      const messages = [
        { role: "user" as const, content: "Hi", timestamp: "2025-01-30T10:00:00Z", lineNumber: 0 },
      ];

      const chunks = chunkMessages(messages, "test", 20);

      expect(chunks).toHaveLength(1);
      expect(chunks[0]?.messages).toHaveLength(1);
    });
  });

  describe("buildSummaryPrompt", () => {
    it("should build valid prompt", () => {
      const chunk: SessionChunk = {
        id: "test-chunk-0",
        sessionKey: "test-session",
        startLine: 0,
        endLine: 2,
        startTimestamp: "2025-01-30T10:00:00Z",
        endTimestamp: "2025-01-30T10:05:00Z",
        messages: [
          {
            role: "user",
            content: "How do I implement lazy loading?",
            timestamp: "2025-01-30T10:00:00Z",
            lineNumber: 0,
          },
          {
            role: "assistant",
            content: "Lazy loading defers initialization until needed...",
            timestamp: "2025-01-30T10:01:00Z",
            lineNumber: 1,
          },
        ],
      };

      const prompt = buildSummaryPrompt(chunk);

      expect(prompt).toContain("CONVERSATION:");
      expect(prompt).toContain("[USER]: How do I implement lazy loading?");
      expect(prompt).toContain("[ASSISTANT]: Lazy loading defers initialization");
      expect(prompt).toContain("SUMMARY:");
      expect(prompt).toContain("TOPICS:");
      expect(prompt).toContain("IMPORTANCE:");
    });
  });

  describe("parseSummaryResponse", () => {
    it("should parse complete LLM response", () => {
      const response = `SUMMARY: The user asked about implementing lazy loading. The assistant explained the concept and provided implementation guidance.

TOPICS: lazy loading, performance, optimization, javascript

USER_FOCUS: Understanding how to implement lazy loading for better performance

ASSISTANT_FOCUS: Explained lazy loading concept and provided implementation examples

IMPORTANCE: 0.7`;

      const chunk: SessionChunk = {
        id: "test-chunk-0",
        sessionKey: "test",
        startLine: 0,
        endLine: 5,
        startTimestamp: "2025-01-30T10:00:00Z",
        endTimestamp: "2025-01-30T10:05:00Z",
        messages: [],
      };

      const summary = parseSummaryResponse(response, chunk);

      expect(summary.summary).toContain("lazy loading");
      expect(summary.topics).toContain("lazy loading");
      expect(summary.topics).toContain("performance");
      expect(summary.participants.user).toContain("lazy loading");
      expect(summary.participants.assistant.toLowerCase()).toContain("explained");
      expect(summary.importance).toBe(0.7);
    });

    it("should handle incomplete response", () => {
      const response = "SUMMARY: Brief discussion";

      const chunk: SessionChunk = {
        id: "test",
        sessionKey: "test",
        startLine: 0,
        endLine: 1,
        startTimestamp: "2025-01-30T10:00:00Z",
        endTimestamp: "2025-01-30T10:01:00Z",
        messages: [],
      };

      const summary = parseSummaryResponse(response, chunk);

      expect(summary.summary).toBe("Brief discussion");
      expect(summary.topics).toEqual([]);
      expect(summary.importance).toBe(0.5); // default
    });
  });

  describe("summarizeChunk", () => {
    it("should call LLM and parse response", async () => {
      const mockLlm: LlmGenerator = vi.fn().mockResolvedValue(`SUMMARY: Test summary

TOPICS: test, mock

USER_FOCUS: Testing the system

ASSISTANT_FOCUS: Helping with tests

IMPORTANCE: 0.6`);

      const chunk: SessionChunk = {
        id: "test-chunk",
        sessionKey: "test",
        startLine: 0,
        endLine: 5,
        startTimestamp: "2025-01-30T10:00:00Z",
        endTimestamp: "2025-01-30T10:05:00Z",
        messages: [
          {
            role: "user",
            content: "Test message",
            timestamp: "2025-01-30T10:00:00Z",
            lineNumber: 0,
          },
        ],
      };

      const summary = await summarizeChunk(chunk, mockLlm);

      expect(mockLlm).toHaveBeenCalledOnce();
      expect(summary.summary).toBe("Test summary");
      expect(summary.topics).toContain("test");
      expect(summary.importance).toBe(0.6);
    });
  });

  describe("saveSessionSummary / loadSessionSummary", () => {
    let tmpDir: string;

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "session-summarizer-store-test-"));
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it("should save and load summary", async () => {
      const summary = {
        sessionKey: "test-session",
        agentId: "test-agent",
        lastUpdated: "2025-01-30T10:00:00Z",
        totalMessages: 10,
        chunks: [
          {
            chunkId: "test-chunk-0",
            sessionKey: "test-session",
            startLine: 0,
            endLine: 5,
            startTimestamp: "2025-01-30T10:00:00Z",
            endTimestamp: "2025-01-30T10:05:00Z",
            summary: "Test summary",
            topics: ["test"],
            participants: { user: "Testing", assistant: "Helping" },
            importance: 0.5,
            generatedAt: "2025-01-30T10:10:00Z",
          },
        ],
      };

      await saveSessionSummary(tmpDir, summary);
      const loaded = await loadSessionSummary(tmpDir, "test-session");

      expect(loaded).toEqual(summary);
    });

    it("should return null for non-existent summary", async () => {
      const loaded = await loadSessionSummary(tmpDir, "non-existent");
      expect(loaded).toBeNull();
    });
  });
});
