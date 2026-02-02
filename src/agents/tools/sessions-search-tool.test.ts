import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionsSearchTool } from "./sessions-search-tool.js";

// Mock the session paths
vi.mock("../../config/sessions/paths.js", () => ({
  resolveSessionTranscriptsDirForAgent: vi.fn(),
}));

vi.mock("../../routing/session-key.js", () => ({
  resolveAgentIdFromSessionKey: vi.fn(() => "test-agent"),
}));

import { resolveSessionTranscriptsDirForAgent } from "../../config/sessions/paths.js";

describe("sessions-search-tool", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "sessions-search-test-"));
    vi.mocked(resolveSessionTranscriptsDirForAgent).mockReturnValue(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  async function writeSession(
    sessionKey: string,
    messages: Array<{ role: string; content: string; timestamp?: string }>,
  ) {
    const lines = messages.map((msg) =>
      JSON.stringify({
        type: "message",
        timestamp: msg.timestamp ?? new Date().toISOString(),
        message: { role: msg.role, content: msg.content },
      }),
    );
    await fs.writeFile(path.join(tempDir, `${sessionKey}.jsonl`), lines.join("\n"));
  }

  describe("createSessionsSearchTool", () => {
    it("creates tool with correct metadata", () => {
      const tool = createSessionsSearchTool();
      expect(tool.name).toBe("sessions_search");
      expect(tool.label).toBe("Search Sessions");
      expect(tool.description).toContain("Search across all conversation history");
    });

    it("searches across multiple sessions", async () => {
      await writeSession("session-1", [
        { role: "user", content: "How do I configure the memory system?" },
        { role: "assistant", content: "You can configure memory in the config file." },
      ]);
      await writeSession("session-2", [
        { role: "user", content: "What about the database?" },
        { role: "assistant", content: "The database uses SQLite by default." },
      ]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "memory" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(2);
      expect(parsed.sessionCount).toBe(1);
      expect(parsed.matches[0].text).toContain("memory");
    });

    it("returns empty results when no matches", async () => {
      await writeSession("session-1", [{ role: "user", content: "Hello world" }]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "nonexistent" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(0);
      expect(parsed.matches).toEqual([]);
    });

    it("is case-insensitive", async () => {
      await writeSession("session-1", [{ role: "user", content: "Configure the MEMORY system" }]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "memory" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(1);
    });

    it("respects limit parameter", async () => {
      await writeSession("session-1", [
        { role: "user", content: "test message 1" },
        { role: "assistant", content: "test response 1" },
        { role: "user", content: "test message 2" },
        { role: "assistant", content: "test response 2" },
        { role: "user", content: "test message 3" },
      ]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "test", limit: 2 });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(2);
      expect(parsed.truncated).toBe(true);
    });

    it("searches specific session when sessionKey provided", async () => {
      await writeSession("session-1", [{ role: "user", content: "test in session 1" }]);
      await writeSession("session-2", [{ role: "user", content: "test in session 2" }]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", {
        query: "test",
        sessionKey: "session-1",
      });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(1);
      expect(parsed.matches[0].sessionKey).toBe("session-1");
    });

    it("returns error for nonexistent session", async () => {
      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", {
        query: "test",
        sessionKey: "nonexistent",
      });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.error).toContain("Session not found");
    });

    it("rejects queries shorter than 2 characters", async () => {
      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "a" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.error).toContain("at least 2 characters");
    });

    it("extracts snippet with context", async () => {
      await writeSession("session-1", [
        {
          role: "user",
          content: "I have a question about the memory pipeline implementation and how it works",
        },
      ]);

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "pipeline" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matches[0].snippet).toContain("pipeline");
      expect(parsed.matches[0].snippet).toContain("memory");
    });

    it("handles empty session directory", async () => {
      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "test" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(0);
      expect(parsed.sessionCount).toBe(0);
    });

    it("skips non-message records", async () => {
      const lines = [
        JSON.stringify({ type: "system", data: "test system event" }),
        JSON.stringify({
          type: "message",
          message: { role: "user", content: "real test message" },
        }),
        JSON.stringify({ type: "tool_call", name: "test_tool" }),
      ];
      await fs.writeFile(path.join(tempDir, "session-1.jsonl"), lines.join("\n"));

      const tool = createSessionsSearchTool();
      const result = await tool.execute("test-call", { query: "test" });
      const parsed = JSON.parse(result.content[0].text);

      expect(parsed.matchCount).toBe(1);
      expect(parsed.matches[0].text).toContain("real test message");
    });
  });
});
