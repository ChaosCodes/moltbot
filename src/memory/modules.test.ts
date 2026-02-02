/**
 * Tests for Hierarchical Memory Module System
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildCompactModulesPrompt,
  buildMemoryModulesPrompt,
  createDefaultIndex,
  DEFAULT_INDEX_VERSION,
  discoverModules,
  INDEX_FILENAME,
  listModuleFiles,
  loadModule,
  loadModuleIndex,
  loadModules,
  loadModuleSummary,
  type MemoryModule,
  type ModuleConfig,
  type ModuleIndex,
  ModuleManager,
  type ModuleSummary,
  parseModuleIndex,
  parseModuleSummary,
  saveModuleIndex,
  saveModuleSummary,
  serializeModuleIndex,
  serializeModuleSummary,
  SUMMARY_FILENAME,
  validateModuleConfig,
  validateModuleId,
  validateModuleIndex,
} from "./modules.js";

describe("Memory Modules", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "modules-test-"));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  // ==========================================================================
  // Index Parsing Tests
  // ==========================================================================

  describe("parseModuleIndex", () => {
    it("parses valid index with all fields", () => {
      const yaml = `
version: 1
modules:
  - id: reflections
    name: Reflections
    description: Task reflections and insights
    includeInPrompt: true
    priority: 10
    tags: [learning, growth]
    autoManaged: true
  - id: projects
    name: Projects
    description: Project notes
    priority: 5
settings:
  maxPromptModules: 5
  autoDiscover: false
`;

      const index = parseModuleIndex(yaml);

      expect(index.version).toBe(1);
      expect(index.modules).toHaveLength(2);
      expect(index.modules[0]).toEqual({
        id: "reflections",
        name: "Reflections",
        description: "Task reflections and insights",
        includeInPrompt: true,
        priority: 10,
        tags: ["learning", "growth"],
        autoManaged: true,
      });
      expect(index.modules[1].id).toBe("projects");
      expect(index.modules[1].includeInPrompt).toBe(true); // default
      expect(index.settings?.maxPromptModules).toBe(5);
      expect(index.settings?.autoDiscover).toBe(false);
    });

    it("handles minimal module config", () => {
      const yaml = `
modules:
  - id: notes
`;

      const index = parseModuleIndex(yaml);

      expect(index.version).toBe(DEFAULT_INDEX_VERSION);
      expect(index.modules).toHaveLength(1);
      expect(index.modules[0]).toEqual({
        id: "notes",
        name: "notes",
        description: "",
        includeInPrompt: true,
        priority: 0,
        tags: undefined,
        autoManaged: false,
      });
    });

    it("handles empty modules array", () => {
      const yaml = `
version: 1
modules: []
`;

      const index = parseModuleIndex(yaml);

      expect(index.modules).toHaveLength(0);
    });

    it("skips invalid module entries", () => {
      const yaml = `
modules:
  - id: valid
  - name: missing-id
  - null
  - "string-entry"
`;

      const index = parseModuleIndex(yaml);

      expect(index.modules).toHaveLength(1);
      expect(index.modules[0].id).toBe("valid");
    });

    it("throws on non-object content", () => {
      expect(() => parseModuleIndex("invalid")).toThrow("expected object");
      expect(() => parseModuleIndex("null")).toThrow("expected object");
    });
  });

  describe("serializeModuleIndex", () => {
    it("round-trips through parse", () => {
      const index: ModuleIndex = {
        version: 1,
        modules: [
          {
            id: "test",
            name: "Test Module",
            description: "A test",
            includeInPrompt: true,
            priority: 5,
          },
        ],
        settings: {
          maxPromptModules: 10,
        },
      };

      const yaml = serializeModuleIndex(index);
      const parsed = parseModuleIndex(yaml);

      expect(parsed.version).toBe(index.version);
      expect(parsed.modules[0].id).toBe(index.modules[0].id);
      expect(parsed.modules[0].name).toBe(index.modules[0].name);
      expect(parsed.settings?.maxPromptModules).toBe(10);
    });
  });

  describe("createDefaultIndex", () => {
    it("creates index with reflections module", () => {
      const index = createDefaultIndex();

      expect(index.version).toBe(DEFAULT_INDEX_VERSION);
      expect(index.modules).toHaveLength(1);
      expect(index.modules[0].id).toBe("reflections");
      expect(index.modules[0].autoManaged).toBe(true);
      expect(index.settings?.autoDiscover).toBe(true);
    });
  });

  // ==========================================================================
  // Summary Parsing Tests
  // ==========================================================================

  describe("parseModuleSummary", () => {
    it("parses summary with heading and content", () => {
      const content = `# My Reflections

This module contains my learning reflections.

I have learned many things.
`;

      const summary = parseModuleSummary("reflections", content);

      expect(summary.moduleId).toBe("reflections");
      expect(summary.title).toBe("My Reflections");
      expect(summary.content).toContain("This module contains");
      expect(summary.content).toContain("I have learned");
    });

    it("extracts key points", () => {
      const content = `# Summary

Overview text here.

## Key Points

- First important point
- Second important point
- Third point

## Other Section
`;

      const summary = parseModuleSummary("test", content);

      expect(summary.keyPoints).toEqual([
        "First important point",
        "Second important point",
        "Third point",
      ]);
    });

    it("extracts metadata from comments", () => {
      const content = `# Test Module
<!--
last_updated: 2025-01-30T10:00:00Z
item_count: 42
-->

Content here.
`;

      const summary = parseModuleSummary("test", content);

      expect(summary.lastUpdated?.toISOString()).toBe("2025-01-30T10:00:00.000Z");
      expect(summary.itemCount).toBe(42);
    });

    it("uses moduleId as fallback title", () => {
      const content = `Just some content without heading.`;

      const summary = parseModuleSummary("fallback-module", content);

      expect(summary.title).toBe("fallback-module");
      expect(summary.content).toBe("Just some content without heading.");
    });

    it("handles various key points heading formats", () => {
      const content = `# Test
## key points
- Point A
- Point B
`;
      const summary = parseModuleSummary("test", content);
      expect(summary.keyPoints).toEqual(["Point A", "Point B"]);
    });
  });

  describe("serializeModuleSummary", () => {
    it("creates valid markdown", () => {
      const summary: ModuleSummary = {
        moduleId: "test",
        title: "Test Summary",
        content: "This is the main content.",
        keyPoints: ["Point one", "Point two"],
        lastUpdated: new Date("2025-01-30T12:00:00Z"),
        itemCount: 5,
      };

      const md = serializeModuleSummary(summary);

      expect(md).toContain("# Test Summary");
      expect(md).toContain("This is the main content.");
      expect(md).toContain("## Key Points");
      expect(md).toContain("- Point one");
      expect(md).toContain("- Point two");
      expect(md).toContain("last_updated: 2025-01-30T12:00:00.000Z");
      expect(md).toContain("item_count: 5");
    });

    it("round-trips through parse", () => {
      const original: ModuleSummary = {
        moduleId: "roundtrip",
        title: "Round Trip Test",
        content: "Content that should survive.",
        keyPoints: ["Survives", "Also survives"],
      };

      const md = serializeModuleSummary(original);
      const parsed = parseModuleSummary("roundtrip", md);

      expect(parsed.title).toBe(original.title);
      expect(parsed.content).toContain("Content that should survive");
      expect(parsed.keyPoints).toEqual(original.keyPoints);
    });
  });

  // ==========================================================================
  // File System Operations Tests
  // ==========================================================================

  describe("loadModuleIndex / saveModuleIndex", () => {
    it("saves and loads index", async () => {
      const index: ModuleIndex = {
        version: 1,
        modules: [{ id: "test", name: "Test", description: "Desc" }],
      };

      const savedPath = await saveModuleIndex(tempDir, index);
      expect(savedPath).toContain(INDEX_FILENAME);

      const loaded = await loadModuleIndex(tempDir);
      expect(loaded?.version).toBe(1);
      expect(loaded?.modules[0].id).toBe("test");
    });

    it("returns null for missing index", async () => {
      const result = await loadModuleIndex(tempDir);
      expect(result).toBeNull();
    });

    it("creates memory directory if needed", async () => {
      const index = createDefaultIndex();
      await saveModuleIndex(tempDir, index);

      const stat = await fs.stat(path.join(tempDir, "memory"));
      expect(stat.isDirectory()).toBe(true);
    });
  });

  describe("loadModuleSummary / saveModuleSummary", () => {
    it("saves and loads summary", async () => {
      const summary: ModuleSummary = {
        moduleId: "reflections",
        title: "My Reflections",
        content: "Summary content here.",
        keyPoints: ["Key 1", "Key 2"],
      };

      const savedPath = await saveModuleSummary(tempDir, summary);
      expect(savedPath).toContain("reflections");
      expect(savedPath).toContain(SUMMARY_FILENAME);

      const loaded = await loadModuleSummary(tempDir, "reflections");
      expect(loaded?.title).toBe("My Reflections");
      expect(loaded?.content).toContain("Summary content");
      expect(loaded?.keyPoints).toEqual(["Key 1", "Key 2"]);
    });

    it("returns null for missing summary", async () => {
      const result = await loadModuleSummary(tempDir, "nonexistent");
      expect(result).toBeNull();
    });

    it("creates module directory if needed", async () => {
      const summary: ModuleSummary = {
        moduleId: "new-module",
        title: "New",
        content: "Content",
      };

      await saveModuleSummary(tempDir, summary);

      const stat = await fs.stat(path.join(tempDir, "memory", "new-module"));
      expect(stat.isDirectory()).toBe(true);
    });
  });

  describe("listModuleFiles", () => {
    it("lists content files excluding underscore files", async () => {
      const moduleDir = path.join(tempDir, "memory", "test-module");
      await fs.mkdir(moduleDir, { recursive: true });

      await fs.writeFile(path.join(moduleDir, "_summary.md"), "summary");
      await fs.writeFile(path.join(moduleDir, "_index.yaml"), "index");
      await fs.writeFile(path.join(moduleDir, "note-1.md"), "note 1");
      await fs.writeFile(path.join(moduleDir, "note-2.md"), "note 2");
      await fs.mkdir(path.join(moduleDir, "subdir"));

      const files = await listModuleFiles(tempDir, "test-module");

      expect(files).toEqual(["note-1.md", "note-2.md"]);
    });

    it("returns empty array for missing module", async () => {
      const files = await listModuleFiles(tempDir, "nonexistent");
      expect(files).toEqual([]);
    });
  });

  describe("discoverModules", () => {
    it("discovers directories in memory folder", async () => {
      const memoryDir = path.join(tempDir, "memory");
      await fs.mkdir(path.join(memoryDir, "reflections"), { recursive: true });
      await fs.mkdir(path.join(memoryDir, "projects"), { recursive: true });
      await fs.mkdir(path.join(memoryDir, ".hidden"), { recursive: true });
      await fs.writeFile(path.join(memoryDir, "_index.yaml"), "index");

      const discovered = await discoverModules(tempDir);

      expect(discovered).toEqual(["projects", "reflections"]);
    });

    it("returns empty array if memory dir missing", async () => {
      const discovered = await discoverModules(tempDir);
      expect(discovered).toEqual([]);
    });
  });

  // ==========================================================================
  // Module Loading Tests
  // ==========================================================================

  describe("loadModule", () => {
    it("loads module with config and summary", async () => {
      // Set up module
      const moduleDir = path.join(tempDir, "memory", "reflections");
      await fs.mkdir(moduleDir, { recursive: true });
      await fs.writeFile(
        path.join(moduleDir, "_summary.md"),
        `# Reflections Summary
My learning journey.

## Key Points
- Learning is good
`,
      );
      await fs.writeFile(path.join(moduleDir, "day1.md"), "Day 1 notes");

      const config: ModuleConfig = {
        id: "reflections",
        name: "Reflections",
        description: "My reflections",
      };

      const mod = await loadModule(tempDir, config, { includeFiles: true });

      expect(mod.config.id).toBe("reflections");
      expect(mod.summary?.title).toBe("Reflections Summary");
      expect(mod.summary?.keyPoints).toContain("Learning is good");
      expect(mod.files).toEqual(["day1.md"]);
      expect(mod.path).toContain("reflections");
    });

    it("loads module without summary", async () => {
      const moduleDir = path.join(tempDir, "memory", "empty");
      await fs.mkdir(moduleDir, { recursive: true });

      const config: ModuleConfig = {
        id: "empty",
        name: "Empty",
        description: "No summary",
      };

      const mod = await loadModule(tempDir, config);

      expect(mod.config.id).toBe("empty");
      expect(mod.summary).toBeUndefined();
      expect(mod.files).toEqual([]);
    });
  });

  describe("loadModules", () => {
    beforeEach(async () => {
      // Set up test modules
      const memoryDir = path.join(tempDir, "memory");

      // Create index
      const index: ModuleIndex = {
        version: 1,
        modules: [
          {
            id: "reflections",
            name: "Reflections",
            description: "Reflections",
            priority: 10,
            includeInPrompt: true,
          },
          {
            id: "projects",
            name: "Projects",
            description: "Projects",
            priority: 5,
            includeInPrompt: true,
          },
          {
            id: "archive",
            name: "Archive",
            description: "Old stuff",
            priority: 0,
            includeInPrompt: false,
          },
        ],
        settings: { maxPromptModules: 10 },
      };
      await fs.mkdir(memoryDir, { recursive: true });
      await fs.writeFile(path.join(memoryDir, "_index.yaml"), serializeModuleIndex(index));

      // Create module directories
      for (const mod of index.modules) {
        await fs.mkdir(path.join(memoryDir, mod.id), { recursive: true });
      }
    });

    it("loads all modules sorted by priority", async () => {
      const modules = await loadModules(tempDir);

      expect(modules).toHaveLength(3);
      expect(modules[0].config.id).toBe("reflections"); // priority 10
      expect(modules[1].config.id).toBe("projects"); // priority 5
      expect(modules[2].config.id).toBe("archive"); // priority 0
    });

    it("filters by moduleIds", async () => {
      const modules = await loadModules(tempDir, { moduleIds: ["projects"] });

      expect(modules).toHaveLength(1);
      expect(modules[0].config.id).toBe("projects");
    });

    it("filters by promptOnly", async () => {
      const modules = await loadModules(tempDir, { promptOnly: true });

      expect(modules).toHaveLength(2);
      expect(modules.map((m) => m.config.id)).not.toContain("archive");
    });

    it("auto-discovers modules when no index exists", async () => {
      // Remove index
      await fs.rm(path.join(tempDir, "memory", "_index.yaml"));

      const modules = await loadModules(tempDir);

      expect(modules.length).toBeGreaterThan(0);
      expect(modules.map((m) => m.config.id)).toContain("reflections");
    });

    it("returns empty array when no modules exist", async () => {
      const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), "empty-"));
      try {
        const modules = await loadModules(emptyDir);
        expect(modules).toEqual([]);
      } finally {
        await fs.rm(emptyDir, { recursive: true, force: true });
      }
    });
  });

  // ==========================================================================
  // System Prompt Integration Tests
  // ==========================================================================

  describe("buildMemoryModulesPrompt", () => {
    it("builds prompt with module summaries", () => {
      const modules: MemoryModule[] = [
        {
          config: {
            id: "reflections",
            name: "Reflections",
            description: "My learning reflections",
          },
          summary: {
            moduleId: "reflections",
            title: "Reflections",
            content: "I have learned many important lessons.",
            keyPoints: ["Be curious", "Ask questions"],
          },
          path: "/test/memory/reflections",
          files: ["day1.md", "day2.md"],
        },
      ];

      const prompt = buildMemoryModulesPrompt(modules);

      expect(prompt).toContain("## Available Memory Modules");
      expect(prompt).toContain("### Reflections");
      expect(prompt).toContain("*My learning reflections*");
      expect(prompt).toContain("I have learned many important lessons");
      expect(prompt).toContain("**Key Points:**");
      expect(prompt).toContain("- Be curious");
      expect(prompt).toContain("2 file(s) available");
      expect(prompt).toContain("memory_read");
      expect(prompt).toContain("lazy_memory_search");
    });

    it("truncates long summary content", () => {
      const longContent = "x".repeat(600);
      const modules: MemoryModule[] = [
        {
          config: { id: "test", name: "Test", description: "" },
          summary: { moduleId: "test", title: "Test", content: longContent },
          path: "/test/memory/test",
          files: [],
        },
      ];

      const prompt = buildMemoryModulesPrompt(modules);

      expect(prompt).toContain("...");
      expect(prompt.length).toBeLessThan(longContent.length + 200);
    });

    it("returns empty string for no modules", () => {
      const prompt = buildMemoryModulesPrompt([]);
      expect(prompt).toBe("");
    });

    it("handles modules without summaries", () => {
      const modules: MemoryModule[] = [
        {
          config: { id: "empty", name: "Empty Module", description: "No summary here" },
          path: "/test/memory/empty",
          files: [],
        },
      ];

      const prompt = buildMemoryModulesPrompt(modules);

      expect(prompt).toContain("### Empty Module");
      expect(prompt).toContain("*No summary here*");
    });

    it("limits key points to 5", () => {
      const modules: MemoryModule[] = [
        {
          config: { id: "test", name: "Test", description: "" },
          summary: {
            moduleId: "test",
            title: "Test",
            content: "Content",
            keyPoints: ["1", "2", "3", "4", "5", "6", "7"],
          },
          path: "/test/memory/test",
          files: [],
        },
      ];

      const prompt = buildMemoryModulesPrompt(modules);

      // Count bullet points
      const bullets = (prompt.match(/^- \d$/gm) || []).length;
      expect(bullets).toBe(5);
    });
  });

  describe("buildCompactModulesPrompt", () => {
    it("builds compact one-line-per-module format", () => {
      const modules: MemoryModule[] = [
        {
          config: { id: "reflections", name: "Reflections", description: "" },
          summary: {
            moduleId: "reflections",
            title: "Reflections",
            content: "Learning and growth insights.",
          },
          path: "/test/memory/reflections",
          files: ["a.md", "b.md", "c.md"],
        },
        {
          config: { id: "projects", name: "Projects", description: "" },
          path: "/test/memory/projects",
          files: [],
        },
      ];

      const prompt = buildCompactModulesPrompt(modules);

      expect(prompt).toContain("**Memory Modules:**");
      expect(prompt).toContain("**Reflections** (3 files)");
      expect(prompt).toContain("Learning and growth");
      expect(prompt).toContain("**Projects**");
      expect(prompt).not.toContain("(0 files)");
    });

    it("returns empty string for no modules", () => {
      const prompt = buildCompactModulesPrompt([]);
      expect(prompt).toBe("");
    });

    it("truncates long summaries at 100 chars", () => {
      const modules: MemoryModule[] = [
        {
          config: { id: "test", name: "Test", description: "" },
          summary: { moduleId: "test", title: "Test", content: "A".repeat(150) },
          path: "/test/memory/test",
          files: [],
        },
      ];

      const prompt = buildCompactModulesPrompt(modules);

      expect(prompt).toContain("...");
      expect(prompt.length).toBeLessThan(200);
    });
  });

  // ==========================================================================
  // Validation Tests
  // ==========================================================================

  describe("validateModuleId", () => {
    it("accepts valid IDs", () => {
      expect(validateModuleId("reflections").valid).toBe(true);
      expect(validateModuleId("my-module").valid).toBe(true);
      expect(validateModuleId("a").valid).toBe(true);
      expect(validateModuleId("a1").valid).toBe(true);
      expect(validateModuleId("module123").valid).toBe(true);
    });

    it("rejects invalid IDs", () => {
      expect(validateModuleId("").valid).toBe(false);
      expect(validateModuleId("-invalid").valid).toBe(false);
      expect(validateModuleId("invalid-").valid).toBe(false);
      expect(validateModuleId("_private").valid).toBe(false);
      expect(validateModuleId(".hidden").valid).toBe(false);
      expect(validateModuleId("UPPERCASE").valid).toBe(false);
      expect(validateModuleId("has spaces").valid).toBe(false);
    });

    it("rejects very long IDs", () => {
      const longId = "a".repeat(51);
      expect(validateModuleId(longId).valid).toBe(false);
      expect(validateModuleId(longId).errors[0]).toContain("50 characters");
    });
  });

  describe("validateModuleConfig", () => {
    it("validates complete config", () => {
      const config: ModuleConfig = {
        id: "test",
        name: "Test Module",
        description: "A test module",
      };

      const result = validateModuleConfig(config);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("warns for missing name", () => {
      const config: ModuleConfig = {
        id: "test",
        name: "",
        description: "A test",
      };

      const result = validateModuleConfig(config);
      expect(result.valid).toBe(true); // warnings don't make it invalid
      expect(result.warnings.some((w) => w.includes("name"))).toBe(true);
    });

    it("warns for missing description", () => {
      const config: ModuleConfig = {
        id: "test",
        name: "Test",
        description: "",
      };

      const result = validateModuleConfig(config);
      expect(result.warnings.some((w) => w.includes("description"))).toBe(true);
    });

    it("warns for out-of-range priority", () => {
      const config: ModuleConfig = {
        id: "test",
        name: "Test",
        description: "Test",
        priority: 200,
      };

      const result = validateModuleConfig(config);
      expect(result.warnings.some((w) => w.includes("Priority"))).toBe(true);
    });
  });

  describe("validateModuleIndex", () => {
    it("validates complete index", () => {
      const index: ModuleIndex = {
        version: 1,
        modules: [
          { id: "reflections", name: "Reflections", description: "My reflections" },
          { id: "projects", name: "Projects", description: "My projects" },
        ],
      };

      const result = validateModuleIndex(index);
      expect(result.valid).toBe(true);
    });

    it("detects duplicate module IDs", () => {
      const index: ModuleIndex = {
        version: 1,
        modules: [
          { id: "test", name: "Test 1", description: "" },
          { id: "test", name: "Test 2", description: "" },
        ],
      };

      const result = validateModuleIndex(index);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("Duplicate"))).toBe(true);
    });

    it("rejects invalid version", () => {
      const index: ModuleIndex = {
        version: 0,
        modules: [],
      };

      const result = validateModuleIndex(index);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("version"))).toBe(true);
    });

    it("rejects invalid maxPromptModules", () => {
      const index: ModuleIndex = {
        version: 1,
        modules: [],
        settings: { maxPromptModules: 0 },
      };

      const result = validateModuleIndex(index);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("maxPromptModules"))).toBe(true);
    });
  });

  // ==========================================================================
  // ModuleManager Tests
  // ==========================================================================

  describe("ModuleManager", () => {
    let manager: ModuleManager;

    beforeEach(() => {
      manager = new ModuleManager(tempDir);
    });

    describe("initialize", () => {
      it("creates default index and reflections directory", async () => {
        const index = await manager.initialize();

        expect(index.version).toBe(DEFAULT_INDEX_VERSION);
        expect(index.modules.some((m) => m.id === "reflections")).toBe(true);

        // Check reflections directory was created
        const stat = await fs.stat(path.join(tempDir, "memory", "reflections"));
        expect(stat.isDirectory()).toBe(true);
      });

      it("returns existing index if present", async () => {
        // Create existing index
        const existingIndex: ModuleIndex = {
          version: 1,
          modules: [{ id: "custom", name: "Custom", description: "Custom module" }],
        };
        await saveModuleIndex(tempDir, existingIndex);

        const index = await manager.initialize();

        expect(index.modules[0].id).toBe("custom");
      });
    });

    describe("getModule", () => {
      beforeEach(async () => {
        await manager.initialize();
      });

      it("returns module by ID", async () => {
        const mod = await manager.getModule("reflections");

        expect(mod).not.toBeNull();
        expect(mod?.config.id).toBe("reflections");
      });

      it("returns null for unknown module", async () => {
        const mod = await manager.getModule("nonexistent");
        expect(mod).toBeNull();
      });
    });

    describe("registerModule", () => {
      beforeEach(async () => {
        await manager.initialize();
      });

      it("registers new module", async () => {
        await manager.registerModule({
          id: "projects",
          name: "Projects",
          description: "Project notes",
        });

        const mod = await manager.getModule("projects");
        expect(mod).not.toBeNull();
        expect(mod?.config.name).toBe("Projects");

        // Check directory was created
        const stat = await fs.stat(path.join(tempDir, "memory", "projects"));
        expect(stat.isDirectory()).toBe(true);
      });

      it("throws on duplicate module ID", async () => {
        await expect(
          manager.registerModule({
            id: "reflections", // already exists from initialize
            name: "Duplicate",
            description: "Duplicate module",
          }),
        ).rejects.toThrow("already exists");
      });

      it("throws on invalid module ID", async () => {
        await expect(
          manager.registerModule({
            id: "Invalid ID",
            name: "Invalid",
            description: "Invalid module",
          }),
        ).rejects.toThrow("Invalid module config");
      });
    });

    describe("updateModule", () => {
      beforeEach(async () => {
        await manager.initialize();
      });

      it("updates module configuration", async () => {
        await manager.updateModule("reflections", {
          name: "Updated Reflections",
          priority: 20,
        });

        const mod = await manager.getModule("reflections");
        expect(mod?.config.name).toBe("Updated Reflections");
        expect(mod?.config.priority).toBe(20);
      });

      it("throws for unknown module", async () => {
        await expect(manager.updateModule("nonexistent", { name: "Updated" })).rejects.toThrow(
          "not found",
        );
      });
    });

    describe("updateSummary / getSummary", () => {
      beforeEach(async () => {
        await manager.initialize();
      });

      it("saves and retrieves summary", async () => {
        await manager.updateSummary({
          moduleId: "reflections",
          title: "My Reflections",
          content: "Learning journey summary",
          keyPoints: ["Be curious", "Ask questions"],
        });

        const summary = await manager.getSummary("reflections");
        expect(summary?.title).toBe("My Reflections");
        expect(summary?.keyPoints).toContain("Be curious");
      });
    });

    describe("buildPrompt", () => {
      beforeEach(async () => {
        await manager.initialize();
        await manager.updateSummary({
          moduleId: "reflections",
          title: "Reflections",
          content: "My learning journey",
          keyPoints: ["Learning is good"],
        });
      });

      it("builds full prompt", async () => {
        const prompt = await manager.buildPrompt();

        expect(prompt).toContain("## Available Memory Modules");
        expect(prompt).toContain("Reflections");
        expect(prompt).toContain("My learning journey");
      });

      it("builds compact prompt", async () => {
        const prompt = await manager.buildPrompt(true);

        expect(prompt).toContain("**Memory Modules:**");
        expect(prompt).toContain("**Reflections**");
        expect(prompt).not.toContain("## Available");
      });
    });

    describe("discoverUnregistered", () => {
      beforeEach(async () => {
        await manager.initialize();
        // Create an unregistered module directory
        await fs.mkdir(path.join(tempDir, "memory", "orphan"), { recursive: true });
      });

      it("finds unregistered module directories", async () => {
        const unregistered = await manager.discoverUnregistered();
        expect(unregistered).toContain("orphan");
        expect(unregistered).not.toContain("reflections");
      });
    });

    describe("validate", () => {
      it("returns warnings when no index exists", async () => {
        const result = await manager.validate();

        expect(result.valid).toBe(true);
        expect(result.warnings.some((w) => w.includes("No module index"))).toBe(true);
      });

      it("detects orphaned directories", async () => {
        await manager.initialize();
        await fs.mkdir(path.join(tempDir, "memory", "orphan"), { recursive: true });

        const result = await manager.validate();

        expect(result.warnings.some((w) => w.includes("Unregistered"))).toBe(true);
      });

      it("detects missing module directories", async () => {
        await manager.initialize();
        // Remove the reflections directory
        await fs.rm(path.join(tempDir, "memory", "reflections"), { recursive: true });

        const result = await manager.validate();

        expect(result.warnings.some((w) => w.includes("directory not found"))).toBe(true);
      });
    });

    describe("listFiles / readFile", () => {
      beforeEach(async () => {
        await manager.initialize();
        const reflectionsDir = path.join(tempDir, "memory", "reflections");
        await fs.writeFile(path.join(reflectionsDir, "note1.md"), "Note 1 content");
        await fs.writeFile(path.join(reflectionsDir, "note2.md"), "Note 2 content");
      });

      it("lists module files", async () => {
        const files = await manager.listFiles("reflections");
        expect(files).toEqual(["note1.md", "note2.md"]);
      });

      it("reads module file content", async () => {
        const content = await manager.readFile("reflections", "note1.md");
        expect(content).toBe("Note 1 content");
      });
    });
  });
});
