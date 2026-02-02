import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createLazyMemoryWatcher } from "./lazy-memory-watcher.js";
import {
  summarizeByGroup,
  loadGroupedSummary,
  extractMessageGroup,
  type LlmGenerator,
} from "./session-summarizer.js";

// Mock the session paths module
vi.mock("../config/sessions/paths.js", () => ({
  resolveSessionTranscriptsDirForAgent: vi.fn(),
}));

import { resolveSessionTranscriptsDirForAgent } from "../config/sessions/paths.js";

describe("lazy-memory-watcher catchUp", () => {
  let tmpDir: string;
  let workspaceDir: string;
  let transcriptsDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "lazy-memory-watcher-test-"));
    workspaceDir = path.join(tmpDir, "workspace");
    transcriptsDir = path.join(tmpDir, "transcripts");
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(transcriptsDir, { recursive: true });

    // Configure mock to return our test directory
    vi.mocked(resolveSessionTranscriptsDirForAgent).mockReturnValue(transcriptsDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  describe("extractMessageGroup", () => {
    it("should extract Slack channel from message", () => {
      const result = extractMessageGroup("Slack message in #general: Hello");
      expect(result).toEqual({ groupType: "channel", groupKey: "general" });
    });

    it("should extract Slack DM from message", () => {
      const result = extractMessageGroup("Slack DM from alice: How are you?");
      expect(result).toEqual({ groupType: "dm", groupKey: "alice" });
    });

    it("should identify cron messages", () => {
      const result = extractMessageGroup("[cron:heartbeat] Running check");
      expect(result).toEqual({ groupType: "cron", groupKey: "cron" });
    });

    it("should default to cron for unrecognized messages", () => {
      const result = extractMessageGroup("Some random message");
      expect(result).toEqual({ groupType: "cron", groupKey: "cron" });
    });
  });

  describe("summarizeByGroup", () => {
    it("should create summary files for each group", async () => {
      // Create test session with messages from different groups
      // Note: assistant messages default to "cron" group, so we have 3 groups total
      const session1 = [
        {
          type: "message",
          timestamp: "2025-01-30T10:00:00Z",
          message: { role: "user", content: "Slack message in #general: Hello team" },
        },
        {
          type: "message",
          timestamp: "2025-01-30T10:01:00Z",
          message: { role: "assistant", content: "Hello! How can I help?" },
        },
        {
          type: "message",
          timestamp: "2025-01-30T10:02:00Z",
          message: { role: "user", content: "Slack DM from alice: Quick question" },
        },
        {
          type: "message",
          timestamp: "2025-01-30T10:03:00Z",
          message: { role: "assistant", content: "Sure, what's up?" },
        },
      ];

      // Write session file
      const sessionPath = path.join(transcriptsDir, "main.jsonl");
      await fs.writeFile(sessionPath, session1.map((m) => JSON.stringify(m)).join("\n"));

      // Mock LLM
      const mockLlm: LlmGenerator = vi.fn().mockResolvedValue(`SUMMARY: Test conversation summary

TOPICS: test, greeting

USER_FOCUS: User wanted help

ASSISTANT_FOCUS: Assistant provided help

IMPORTANCE: 0.5`);

      // Run summarization with small chunk size to force processing
      const result = await summarizeByGroup({
        llm: mockLlm,
        workspaceDir,
        agentId: "test-agent",
        chunkSize: 2, // Small chunk to ensure processing
      });

      // Should have 3 groups: channel-general, dm-alice, and cron (assistant messages default to cron)
      expect(result.totalGroups).toBe(3);
      expect(result.groupsProcessed).toBeGreaterThan(0);
      expect(mockLlm).toHaveBeenCalled();

      // Verify summary files were created
      const channelSummary = await loadGroupedSummary(workspaceDir, "channel-general");
      expect(channelSummary).not.toBeNull();
      expect(channelSummary?.chunks.length).toBeGreaterThan(0);

      const dmSummary = await loadGroupedSummary(workspaceDir, "dm-alice");
      expect(dmSummary).not.toBeNull();
    });

    it("should process even small groups as a single chunk", async () => {
      // Even with just 1 message, summarizeByGroup creates a chunk
      // because Math.ceil(1/200) = 1 chunk needed
      const session = [
        {
          type: "message",
          timestamp: "2025-01-30T10:00:00Z",
          message: { role: "user", content: "Slack message in #general: Hello" },
        },
      ];

      await fs.writeFile(
        path.join(transcriptsDir, "main.jsonl"),
        session.map((m) => JSON.stringify(m)).join("\n"),
      );

      const mockLlm: LlmGenerator = vi.fn().mockResolvedValue(`SUMMARY: Short greeting

TOPICS: greeting

USER_FOCUS: Quick hello

ASSISTANT_FOCUS: N/A

IMPORTANCE: 0.1`);

      const result = await summarizeByGroup({
        llm: mockLlm,
        workspaceDir,
        agentId: "test-agent",
        chunkSize: 200, // Default chunk size
      });

      // Will create 1 chunk for the small group
      expect(mockLlm).toHaveBeenCalled();
      expect(result.chunksProcessed).toBeGreaterThan(0);
    });

    it("should not reprocess already summarized chunks", async () => {
      // Create session with enough messages
      const messages = Array.from({ length: 10 }, (_, i) => ({
        type: "message",
        timestamp: `2025-01-30T10:${String(i).padStart(2, "0")}:00Z`,
        message: {
          role: i % 2 === 0 ? "user" : "assistant",
          content: i % 2 === 0 ? "Slack message in #general: Message " + i : "Response " + i,
        },
      }));

      await fs.writeFile(
        path.join(transcriptsDir, "main.jsonl"),
        messages.map((m) => JSON.stringify(m)).join("\n"),
      );

      const mockLlm: LlmGenerator = vi.fn().mockResolvedValue(`SUMMARY: Test

TOPICS: test

USER_FOCUS: Testing

ASSISTANT_FOCUS: Helping

IMPORTANCE: 0.5`);

      // First run
      const result1 = await summarizeByGroup({
        llm: mockLlm,
        workspaceDir,
        agentId: "test-agent",
        chunkSize: 5,
      });

      const callCount1 = vi.mocked(mockLlm).mock.calls.length;
      expect(result1.chunksProcessed).toBeGreaterThan(0);

      // Second run - should skip already processed chunks
      const result2 = await summarizeByGroup({
        llm: mockLlm,
        workspaceDir,
        agentId: "test-agent",
        chunkSize: 5,
      });

      const callCount2 = vi.mocked(mockLlm).mock.calls.length;
      expect(callCount2).toBe(callCount1); // No new LLM calls
      expect(result2.chunksProcessed).toBe(0);
      expect(result2.groupsSkipped).toBeGreaterThan(0);
    });
  });

  describe("createLazyMemoryWatcher.catchUp", () => {
    it("should call summarizeByGroup on catchUp", async () => {
      // Create session with messages
      const messages = Array.from({ length: 10 }, (_, i) => ({
        type: "message",
        timestamp: `2025-01-30T10:${String(i).padStart(2, "0")}:00Z`,
        message: {
          role: i % 2 === 0 ? "user" : "assistant",
          content: i % 2 === 0 ? "Slack message in #test: Msg " + i : "Response " + i,
        },
      }));

      await fs.writeFile(
        path.join(transcriptsDir, "main.jsonl"),
        messages.map((m) => JSON.stringify(m)).join("\n"),
      );

      const mockLlm: LlmGenerator = vi.fn().mockResolvedValue(`SUMMARY: Catch-up test

TOPICS: catchup

USER_FOCUS: Testing catchup

ASSISTANT_FOCUS: Verifying functionality

IMPORTANCE: 0.6`);

      const watcher = createLazyMemoryWatcher({
        workspaceDir,
        agentId: "test-agent",
        llm: mockLlm,
        chunkSize: 5,
        minNewMessages: 5,
      });

      // Call catchUp without starting the watcher (startup scenario)
      const result = await watcher.catchUp();

      expect(result.chunksProcessed).toBeGreaterThan(0);
      expect(mockLlm).toHaveBeenCalled();

      // Verify summary was created
      const summary = await loadGroupedSummary(workspaceDir, "channel-test");
      expect(summary).not.toBeNull();
      expect(summary?.chunks.length).toBeGreaterThan(0);
    });
  });
});
