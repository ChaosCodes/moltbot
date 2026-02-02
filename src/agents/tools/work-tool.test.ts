import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { OpenClawConfig } from "../../config/config.js";
import { loadWorkIndex, loadTask } from "../../memory/work-memory.js";
import { createWorkTools } from "./work-tool.js";

// Mock the agent-scope module
vi.mock("../agent-scope.js", () => ({
  resolveSessionAgentId: () => "test-agent",
  resolveAgentWorkspaceDir: (_config: unknown, _agentId: string) => testWorkspaceDir,
}));

let testWorkspaceDir: string;

function createMockConfig(): OpenClawConfig {
  return {
    agents: {
      list: [{ id: "test-agent", default: true }],
    },
  } as unknown as OpenClawConfig;
}

type WorkTool = ReturnType<typeof createWorkTools>[number];

async function executeTool(
  tool: WorkTool | undefined,
  params: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (!tool) throw new Error("Tool is null");
  const result = await tool.execute("test-call-id", params);
  const text = result.content.find((c) => c.type === "text")?.text ?? "";
  return JSON.parse(text);
}

function findTool(tools: WorkTool[], name: string): WorkTool | undefined {
  return tools.find((t) => t.name === name);
}

describe("work-tool", () => {
  beforeEach(async () => {
    testWorkspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "work-tool-test-"));
  });

  afterEach(async () => {
    await fs.rm(testWorkspaceDir, { recursive: true, force: true });
  });

  describe("createWorkTools", () => {
    it("creates 3 tools (work_read, work_update, work_create)", () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });

      expect(tools).toHaveLength(3);
      const names = tools.map((t) => t.name);
      expect(names).toContain("work_read");
      expect(names).toContain("work_update");
      expect(names).toContain("work_create");
    });

    it("returns empty array without config", () => {
      const tools = createWorkTools({});
      expect(tools).toHaveLength(0);
    });
  });

  describe("work_create", () => {
    it("creates new task", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");

      const result = await executeTool(createTool, {
        summary: "New feature",
        context: "Background info",
        source: "Peter",
      });

      expect(result.success).toBe(true);
      expect((result.task as Record<string, unknown>).summary).toBe("New feature");
      expect((result.task as Record<string, unknown>).status).toBe("in_progress");
      expect((result.task as Record<string, unknown>).id).toMatch(/^task-/);
    });

    it("creates task with steps", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");

      const result = await executeTool(createTool, {
        summary: "Task with steps",
        steps: ["Step 1", "Step 2"],
      });

      expect(result.success).toBe(true);

      // Verify the task file contains steps
      const taskId = (result.task as Record<string, unknown>).id as string;
      const brainDir = path.join(testWorkspaceDir, "brain");
      const task = await loadTask(brainDir, taskId);
      expect(task?.body).toContain("Step 1");
      expect(task?.body).toContain("Step 2");
    });

    it("requires summary", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");

      await expect(executeTool(createTool, {})).rejects.toThrow("summary required");
    });

    it("updates index when task is created", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");

      const result = await executeTool(createTool, { summary: "Test task" });
      const taskId = (result.task as Record<string, unknown>).id as string;

      const brainDir = path.join(testWorkspaceDir, "brain");
      const index = await loadWorkIndex(brainDir);
      expect(index.tasks).toHaveLength(1);
      expect(index.tasks[0].id).toBe(taskId);
      expect(index.tasks[0].summary).toBe("Test task");
    });
  });

  describe("work_read", () => {
    it("reads existing task", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const readTool = findTool(tools, "work_read");

      const created = await executeTool(createTool, {
        summary: "Test task",
        context: "Some context",
      });
      const taskId = (created.task as Record<string, unknown>).id as string;

      const result = await executeTool(readTool, { id: taskId });

      expect(result.id).toBe(taskId);
      expect(result.summary).toBe("Test task");
      expect(result.body).toContain("Some context");
    });

    it("returns error for non-existent task", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const readTool = findTool(tools, "work_read");

      const result = await executeTool(readTool, { id: "non-existent" });

      expect(result.error).toContain("not found");
    });
  });

  describe("work_update", () => {
    it("updates progress percentage", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      const result = await executeTool(updateTool, {
        id: taskId,
        progress: 75,
      });

      expect(result.success).toBe(true);
      expect((result.task as Record<string, unknown>).progress).toBe(75);

      // Verify index is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].progress).toBe(75);
    });

    it("updates next step", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      const result = await executeTool(updateTool, {
        id: taskId,
        next: "Write documentation",
      });

      expect(result.success).toBe(true);
      expect((result.task as Record<string, unknown>).next).toBe("Write documentation");
    });

    it("marks task as done", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task to complete" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      const result = await executeTool(updateTool, {
        id: taskId,
        status: "done",
        progress: 100,
      });

      expect(result.success).toBe(true);
      expect((result.task as Record<string, unknown>).status).toBe("done");
      expect((result.task as Record<string, unknown>).progress).toBe(100);

      // Verify index is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].status).toBe("done");
    });

    it("sets waiting_human status with question", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      const result = await executeTool(updateTool, {
        id: taskId,
        question: "JWT or session-based auth?",
      });

      expect(result.success).toBe(true);
      expect((result.task as Record<string, unknown>).status).toBe("waiting_human");
      expect((result.task as Record<string, unknown>).question).toBe("JWT or session-based auth?");

      // Verify index is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].status).toBe("waiting_human");
      expect(index.tasks[0].question).toBe("JWT or session-based auth?");
    });

    it("appends completed steps", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      await executeTool(updateTool, {
        id: taskId,
        append_completed: ["Read the docs", "Wrote tests"],
      });

      // Verify task body is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const task = await loadTask(brainDir, taskId);
      expect(task?.body).toContain("[x] Read the docs");
      expect(task?.body).toContain("[x] Wrote tests");
    });

    it("appends tried methods", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      await executeTool(updateTool, {
        id: taskId,
        append_tried: {
          method: "fs.watch",
          result: "failed",
          reason: "macOS unstable",
        },
      });

      // Verify task body is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const task = await loadTask(brainDir, taskId);
      expect(task?.body).toContain("fs.watch");
      expect(task?.body).toContain("FAIL");
      expect(task?.body).toContain("macOS unstable");
    });

    it("appends notes", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      await executeTool(updateTool, {
        id: taskId,
        append_notes: "Peter said to simplify",
      });

      // Verify task body is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const task = await loadTask(brainDir, taskId);
      expect(task?.body).toContain("Peter said to simplify");
    });

    it("returns error for non-existent task", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const updateTool = findTool(tools, "work_update");

      const result = await executeTool(updateTool, {
        id: "non-existent",
        progress: 50,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("not found");
    });

    it("clears question when status changes from waiting_human", async () => {
      const config = createMockConfig();
      const tools = createWorkTools({ config });
      const createTool = findTool(tools, "work_create");
      const updateTool = findTool(tools, "work_update");

      const created = await executeTool(createTool, { summary: "Task" });
      const taskId = (created.task as Record<string, unknown>).id as string;

      // Set waiting_human with question
      await executeTool(updateTool, {
        id: taskId,
        question: "Which approach?",
      });

      // Resume work
      const result = await executeTool(updateTool, {
        id: taskId,
        status: "in_progress",
      });

      expect((result.task as Record<string, unknown>).status).toBe("in_progress");
      expect((result.task as Record<string, unknown>).question).toBeUndefined();

      // Verify index is updated
      const brainDir = path.join(testWorkspaceDir, "brain");
      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].question).toBeUndefined();
    });
  });
});
