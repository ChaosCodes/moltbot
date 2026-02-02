/**
 * Tests for Memory Module Tools
 */

import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../../config/config.js";
import {
  saveModuleIndex,
  saveModuleSummary,
  type ModuleIndex,
  type ModuleSummary,
} from "../../memory/modules.js";
import {
  buildMemoryModulesContext,
  createMemoryModulesTool,
  createMemoryReadTool,
} from "./memory-module-tool.js";

// Helper to extract details from tool result
function getDetails<T>(result: AgentToolResult<unknown>): T {
  return result.details as T;
}

describe("Memory Module Tools", () => {
  let tempDir: string;
  let config: OpenClawConfig;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "memory-tool-test-"));

    // Create minimal config that enables memory search
    config = {
      agents: {
        list: [
          {
            id: "test-agent",
            workspace: tempDir,
            memorySearch: {
              enabled: true,
            },
          },
        ],
      },
    };
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  // Helper to set up a module
  async function setupModule(
    moduleId: string,
    opts: { summary?: Partial<ModuleSummary>; files?: string[] } = {},
  ) {
    const moduleDir = path.join(tempDir, "memory", moduleId);
    await fs.mkdir(moduleDir, { recursive: true });

    if (opts.summary) {
      await saveModuleSummary(tempDir, {
        moduleId,
        title: opts.summary.title ?? `${moduleId} Summary`,
        content: opts.summary.content ?? `Summary of ${moduleId}`,
        keyPoints: opts.summary.keyPoints,
        lastUpdated: opts.summary.lastUpdated,
        itemCount: opts.summary.itemCount,
      });
    }

    if (opts.files) {
      for (const filename of opts.files) {
        await fs.writeFile(path.join(moduleDir, filename), `Content of ${filename}`);
      }
    }
  }

  async function setupIndex(modules: { id: string; name: string; description: string }[]) {
    const index: ModuleIndex = {
      version: 1,
      modules: modules.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        includeInPrompt: true,
      })),
    };
    await saveModuleIndex(tempDir, index);
  }

  // ==========================================================================
  // createMemoryModulesTool
  // ==========================================================================

  describe("createMemoryModulesTool", () => {
    it("returns null when no config provided", () => {
      const tool = createMemoryModulesTool({});
      expect(tool).toBeNull();
    });

    // Note: memory module tools no longer depend on memorySearch config
    // They are always available when config is provided

    it("creates tool when config is provided", () => {
      const tool = createMemoryModulesTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      expect(tool).not.toBeNull();
      expect(tool?.name).toBe("memory_modules");
    });

    it("returns empty modules when none exist", async () => {
      const tool = createMemoryModulesTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", {});
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.modules).toEqual([]);
      expect(parsed.message).toContain("No memory modules");
    });

    it("lists modules with summaries", async () => {
      await setupIndex([
        { id: "reflections", name: "Reflections", description: "My reflections" },
        { id: "projects", name: "Projects", description: "Project notes" },
      ]);

      await setupModule("reflections", {
        summary: {
          content: "Learning journey summary",
          keyPoints: ["Be curious", "Ask questions"],
        },
        files: ["day1.md", "day2.md"],
      });

      await setupModule("projects", {
        files: ["project-a.md"],
      });

      const tool = createMemoryModulesTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", {});
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.modules).toHaveLength(2);

      const reflections = parsed.modules.find((m: { id: string }) => m.id === "reflections");
      expect(reflections.name).toBe("Reflections");
      expect(reflections.fileCount).toBe(2);
      expect(reflections.hasSummary).toBe(true);
      expect(reflections.summaryPreview).toContain("Learning journey");
      expect(reflections.keyPoints).toContain("Be curious");

      const projects = parsed.modules.find((m: { id: string }) => m.id === "projects");
      expect(projects.fileCount).toBe(1);
      expect(projects.hasSummary).toBe(false);
    });
  });

  // ==========================================================================
  // createMemoryReadTool
  // ==========================================================================

  describe("createMemoryReadTool", () => {
    it("returns null when no config provided", () => {
      const tool = createMemoryReadTool({});
      expect(tool).toBeNull();
    });

    it("creates tool when config is provided", () => {
      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      expect(tool).not.toBeNull();
      expect(tool?.name).toBe("memory_read");
    });

    it("returns module summary and files when no file specified", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "My reflections" }]);

      await setupModule("reflections", {
        summary: {
          title: "My Reflections",
          content: "A summary of my learning",
          keyPoints: ["Key 1", "Key 2"],
          lastUpdated: new Date("2025-01-30T12:00:00Z"),
          itemCount: 10,
        },
        files: ["day1.md", "day2.md"],
      });

      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", { module: "reflections" });
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.module).toBe("reflections");
      expect(parsed.summary.title).toBe("My Reflections");
      expect(parsed.summary.content).toContain("summary of my learning");
      expect(parsed.summary.keyPoints).toEqual(["Key 1", "Key 2"]);
      expect(parsed.summary.lastUpdated).toBe("2025-01-30T12:00:00.000Z");
      expect(parsed.summary.itemCount).toBe(10);
      expect(parsed.files).toEqual(["day1.md", "day2.md"]);
    });

    it("reads specific file content", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);

      const moduleDir = path.join(tempDir, "memory", "reflections");
      await fs.mkdir(moduleDir, { recursive: true });
      await fs.writeFile(path.join(moduleDir, "note.md"), "This is my note content.\nLine 2.");

      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", { module: "reflections", file: "note.md" });
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.module).toBe("reflections");
      expect(parsed.file).toBe("note.md");
      expect(parsed.content).toBe("This is my note content.\nLine 2.");
      expect(parsed.lines).toBe(2);
    });

    it("returns error for nonexistent module", async () => {
      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", { module: "nonexistent" });
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.error).toContain("not found");
      expect(parsed.hint).toContain("memory_modules");
    });

    it("returns error for nonexistent file with available files list", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);
      await setupModule("reflections", { files: ["exists.md"] });

      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", { module: "reflections", file: "missing.md" });
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.error).toContain("not found");
      expect(parsed.availableFiles).toContain("exists.md");
    });

    it("prevents path traversal attacks", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);
      await setupModule("reflections", { files: ["note.md"] });

      const tool = createMemoryReadTool({
        config,
        agentSessionKey: "test-agent:main",
      });

      const result = await tool!.execute("call-1", {
        module: "reflections",
        file: "../../../etc/passwd",
      });
      const parsed = getDetails<Record<string, unknown>>(result as AgentToolResult<unknown>);

      expect(parsed.error).toContain("path traversal");
    });
  });

  // ==========================================================================
  // buildMemoryModulesContext
  // ==========================================================================

  describe("buildMemoryModulesContext", () => {
    it("returns empty string when no modules exist", async () => {
      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
      });

      expect(context).toBe("");
    });

    it("builds full context with modules", async () => {
      await setupIndex([
        { id: "reflections", name: "Reflections", description: "My learning reflections" },
      ]);

      await setupModule("reflections", {
        summary: {
          content: "Summary of my learning journey",
          keyPoints: ["Be curious", "Learn daily"],
        },
        files: ["day1.md", "day2.md"],
      });

      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
      });

      expect(context).toContain("## Your Memory");
      expect(context).toContain("### Reflections");
      expect(context).toContain("My learning reflections");
      expect(context).toContain("Summary of my learning");
      expect(context).toContain("Be curious");
      expect(context).toContain("2 file(s) available");
      expect(context).toContain("memory_read");
    });

    it("builds compact context when requested", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);

      await setupModule("reflections", {
        summary: { content: "Short summary" },
        files: ["a.md", "b.md"],
      });

      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
        compact: true,
      });

      expect(context).toContain("**Memory Modules:**");
      expect(context).toContain("**Reflections**");
      expect(context).toContain("(2 files)");
      expect(context).not.toContain("## Your Memory");
    });

    it("truncates long summaries", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);

      await setupModule("reflections", {
        summary: { content: "x".repeat(500) },
      });

      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
      });

      expect(context).toContain("...");
      expect(context.length).toBeLessThan(600);
    });

    it("limits key points to 3", async () => {
      await setupIndex([{ id: "reflections", name: "Reflections", description: "" }]);

      await setupModule("reflections", {
        summary: {
          content: "Summary",
          keyPoints: ["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"],
        },
      });

      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
      });

      // Count bullet points with "Point"
      const pointMatches = context.match(/- Point \d/g) ?? [];
      expect(pointMatches.length).toBe(3);
    });

    it("builds brief context with lazy-loading hints", async () => {
      await setupIndex([
        { id: "reflections", name: "Reflections", description: "My learning reflections" },
      ]);

      await setupModule("reflections", {
        summary: {
          content: "Summary of learnings",
          keyPoints: ["Theme A", "Theme B"],
          itemCount: 15,
        },
        files: ["day1.md", "day2.md"],
      });

      const context = await buildMemoryModulesContext({
        config,
        agentId: "test-agent",
        mode: "brief",
      });

      // Brief mode: has module list with item counts
      expect(context).toContain("## Your Memory");
      expect(context).toContain("**Reflections**");
      expect(context).toContain("(15 items)");
      expect(context).toContain("My learning reflections");
      expect(context).toContain("[Theme A, Theme B]");
      // Brief mode: includes lazy-loading hints
      expect(context).toContain("memory_read(module)");
      expect(context).toContain("memory_search(query)");
      // Brief mode: includes intern personality prompt
      expect(context).toContain("Memory behavior");
      expect(context).toContain("proactively check your memory");
      // Brief mode: does NOT include full summaries
      expect(context).not.toContain("Summary of learnings");
      expect(context).not.toContain("### Reflections");
    });
  });
});
