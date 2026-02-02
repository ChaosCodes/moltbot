import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  createEmptyIndex,
  loadWorkIndex,
  saveWorkIndex,
  loadTask,
  saveTask,
  deleteTask,
  createTask,
  updateTask,
  completeTask,
  formatWorkIndexForPrompt,
  buildWorkMemoryPrompt,
  getBrainDir,
  getTaskPath,
  generateTaskId,
  parseTaskFrontmatter,
  serializeTask,
  createDefaultTaskBody,
  type TaskDetail,
  type WorkIndexV2,
  CURRENT_VERSION,
} from "./work-memory.js";

describe("work-memory", () => {
  let tempDir: string;
  let brainDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "work-memory-test-"));
    brainDir = path.join(tempDir, "brain");
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  describe("generateTaskId", () => {
    it("generates unique IDs", () => {
      const id1 = generateTaskId();
      const id2 = generateTaskId();
      expect(id1).not.toBe(id2);
      expect(id1).toMatch(/^task-[a-z0-9]+-[a-z0-9]+-\d+$/);
    });
  });

  describe("createEmptyIndex", () => {
    it("creates valid empty v2 index", () => {
      const index = createEmptyIndex();
      expect(index.version).toBe(CURRENT_VERSION);
      expect(index.tasks).toEqual([]);
      expect(index.updated).toBeDefined();
    });
  });

  describe("loadWorkIndex", () => {
    it("returns empty index when file does not exist", async () => {
      const index = await loadWorkIndex(brainDir);
      expect(index.version).toBe(CURRENT_VERSION);
      expect(index.tasks).toEqual([]);
    });

    it("loads existing v2 index", async () => {
      await fs.mkdir(brainDir, { recursive: true });
      const content = `version: 2
updated: "2025-01-31T10:00:00Z"
tasks:
  - id: task-001
    summary: "Test task"
    progress: 50
    status: in_progress
    next: "Write tests"
`;
      await fs.writeFile(path.join(brainDir, "_index.yaml"), content);

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks).toHaveLength(1);
      expect(index.tasks[0].id).toBe("task-001");
      expect(index.tasks[0].progress).toBe(50);
      expect(index.tasks[0].status).toBe("in_progress");
      expect(index.tasks[0].next).toBe("Write tests");
    });

    it("migrates from v1 index format", async () => {
      await fs.mkdir(brainDir, { recursive: true });
      const content = `version: 1
lastUpdated: "2025-01-31T10:00:00Z"
current:
  - id: work-1
    summary: "Current task"
    progress: 50
todo:
  high:
    - id: work-2
      summary: "High priority"
  normal:
    - id: work-3
      summary: "Normal priority"
  blocked:
    - id: work-4
      summary: "Blocked task"
attempts: []
archive: []
`;
      await fs.writeFile(path.join(brainDir, "_index.yaml"), content);

      const index = await loadWorkIndex(brainDir);
      expect(index.version).toBe(CURRENT_VERSION);
      expect(index.tasks).toHaveLength(4);
      expect(index.tasks[0].id).toBe("work-1");
      expect(index.tasks[0].status).toBe("in_progress");
      expect(index.tasks[3].status).toBe("blocked");
    });
  });

  describe("saveWorkIndex", () => {
    it("saves index to file", async () => {
      const index = createEmptyIndex();
      index.tasks.push({
        id: "task-001",
        summary: "Test task",
        progress: 25,
        status: "in_progress",
      });

      await saveWorkIndex(brainDir, index);

      const content = await fs.readFile(path.join(brainDir, "_index.yaml"), "utf-8");
      expect(content).toContain("task-001");
      expect(content).toContain("Test task");
      expect(content).toContain("version: 2");
    });

    it("creates directory if not exists", async () => {
      const index = createEmptyIndex();
      await saveWorkIndex(brainDir, index);

      const stat = await fs.stat(brainDir);
      expect(stat.isDirectory()).toBe(true);
    });
  });

  describe("parseTaskFrontmatter", () => {
    it("parses valid frontmatter", () => {
      const content = `---
id: task-001
summary: "Test task"
status: in_progress
progress: 50
created: "2025-01-31T10:00:00Z"
updated: "2025-01-31T10:00:00Z"
---

# Test task
`;
      const task = parseTaskFrontmatter(content);
      expect(task).not.toBeNull();
      expect(task?.id).toBe("task-001");
      expect(task?.summary).toBe("Test task");
      expect(task?.progress).toBe(50);
    });

    it("returns null for invalid frontmatter", () => {
      const content = "No frontmatter here";
      const task = parseTaskFrontmatter(content);
      expect(task).toBeNull();
    });

    it("returns null for missing required fields", () => {
      const content = `---
id: task-001
---

# No summary
`;
      const task = parseTaskFrontmatter(content);
      expect(task).toBeNull();
    });
  });

  describe("serializeTask", () => {
    it("serializes task with frontmatter and body", () => {
      const frontmatter: TaskDetail = {
        id: "task-001",
        summary: "Test task",
        status: "in_progress",
        progress: 50,
        created: "2025-01-31T10:00:00Z",
        updated: "2025-01-31T10:00:00Z",
      };
      const body = "# Test task\n\nSome content";

      const content = serializeTask(frontmatter, body);
      expect(content).toContain("---");
      expect(content).toContain("id: task-001");
      expect(content).toContain("# Test task");
      expect(content).toContain("Some content");
    });
  });

  describe("createDefaultTaskBody", () => {
    it("creates body with sections", () => {
      const body = createDefaultTaskBody({
        summary: "Test task",
        context: "Some context",
        steps: ["Step 1", "Step 2"],
      });

      expect(body).toContain("# Test task");
      expect(body).toContain("## Goal");
      expect(body).toContain("Some context");
      expect(body).toContain("## Completed");
      expect(body).toContain("## In Progress");
      expect(body).toContain("[ ] Step 1");
      expect(body).toContain("[ ] Step 2");
      expect(body).toContain("## Tried");
      expect(body).toContain("## Notes");
    });

    it("creates minimal body without optional fields", () => {
      const body = createDefaultTaskBody({ summary: "Simple task" });

      expect(body).toContain("# Simple task");
      expect(body).toContain("## Completed");
      expect(body).not.toContain("## Goal");
    });
  });

  describe("saveTask and loadTask", () => {
    it("saves and loads task", async () => {
      const frontmatter: TaskDetail = {
        id: "task-001",
        summary: "Test task",
        status: "in_progress",
        progress: 50,
        created: "2025-01-31T10:00:00Z",
        updated: "2025-01-31T10:00:00Z",
      };
      const body = "# Test task\n\nContent here";

      await saveTask(brainDir, frontmatter, body);
      const loaded = await loadTask(brainDir, "task-001");

      expect(loaded).not.toBeNull();
      expect(loaded?.frontmatter.id).toBe("task-001");
      expect(loaded?.frontmatter.summary).toBe("Test task");
      expect(loaded?.body).toContain("Content here");
    });

    it("returns null for non-existent task", async () => {
      const loaded = await loadTask(brainDir, "non-existent");
      expect(loaded).toBeNull();
    });

    it("creates tasks directory", async () => {
      const frontmatter: TaskDetail = {
        id: "task-001",
        summary: "Test",
        status: "in_progress",
        progress: 0,
        created: "2025-01-31T10:00:00Z",
        updated: "2025-01-31T10:00:00Z",
      };

      await saveTask(brainDir, frontmatter, "body");

      const tasksDir = path.join(brainDir, "tasks");
      const stat = await fs.stat(tasksDir);
      expect(stat.isDirectory()).toBe(true);
    });
  });

  describe("deleteTask", () => {
    it("deletes existing task", async () => {
      const frontmatter: TaskDetail = {
        id: "task-001",
        summary: "Test",
        status: "in_progress",
        progress: 0,
        created: "2025-01-31T10:00:00Z",
        updated: "2025-01-31T10:00:00Z",
      };
      await saveTask(brainDir, frontmatter, "body");

      const deleted = await deleteTask(brainDir, "task-001");
      expect(deleted).toBe(true);

      const loaded = await loadTask(brainDir, "task-001");
      expect(loaded).toBeNull();
    });

    it("returns false for non-existent task", async () => {
      const deleted = await deleteTask(brainDir, "non-existent");
      expect(deleted).toBe(false);
    });
  });

  describe("createTask", () => {
    it("creates task and updates index", async () => {
      const task = await createTask(brainDir, {
        summary: "New task",
        context: "Some context",
        source: "test",
      });

      expect(task.id).toMatch(/^task-/);
      expect(task.summary).toBe("New task");
      expect(task.status).toBe("in_progress");
      expect(task.progress).toBe(0);

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks).toHaveLength(1);
      expect(index.tasks[0].id).toBe(task.id);

      // Verify task file exists
      const loaded = await loadTask(brainDir, task.id);
      expect(loaded).not.toBeNull();
      expect(loaded?.body).toContain("Some context");
    });

    it("creates task with steps", async () => {
      const task = await createTask(brainDir, {
        summary: "Task with steps",
        steps: ["Step 1", "Step 2", "Step 3"],
      });

      const loaded = await loadTask(brainDir, task.id);
      expect(loaded?.body).toContain("[ ] Step 1");
      expect(loaded?.body).toContain("[ ] Step 2");
      expect(loaded?.body).toContain("[ ] Step 3");
    });
  });

  describe("updateTask", () => {
    it("updates progress percentage", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      const updated = await updateTask(brainDir, task.id, { progress: 75 });
      expect(updated?.progress).toBe(75);

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].progress).toBe(75);
    });

    it("updates next step", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      const updated = await updateTask(brainDir, task.id, {
        next: "Write tests",
      });
      expect(updated?.next).toBe("Write tests");

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].next).toBe("Write tests");
    });

    it("sets waiting_human status with question", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      const updated = await updateTask(brainDir, task.id, {
        question: "JWT or session?",
      });
      expect(updated?.status).toBe("waiting_human");
      expect(updated?.question).toBe("JWT or session?");

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].status).toBe("waiting_human");
      expect(index.tasks[0].question).toBe("JWT or session?");
    });

    it("clears question when status changes from waiting_human", async () => {
      const task = await createTask(brainDir, { summary: "Task" });
      await updateTask(brainDir, task.id, { question: "Question?" });

      const updated = await updateTask(brainDir, task.id, { status: "in_progress" });
      expect(updated?.status).toBe("in_progress");
      expect(updated?.question).toBeUndefined();

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].question).toBeUndefined();
    });

    it("appends completed items", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      await updateTask(brainDir, task.id, {
        appendCompleted: ["Read docs", "Write code"],
      });

      const loaded = await loadTask(brainDir, task.id);
      expect(loaded?.body).toContain("[x] Read docs");
      expect(loaded?.body).toContain("[x] Write code");
    });

    it("appends tried methods", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      await updateTask(brainDir, task.id, {
        appendTried: {
          method: "fs.watch",
          result: "failed",
          reason: "macOS unstable",
        },
      });

      const loaded = await loadTask(brainDir, task.id);
      expect(loaded?.body).toContain("fs.watch");
      expect(loaded?.body).toContain("FAIL");
      expect(loaded?.body).toContain("macOS unstable");
    });

    it("appends notes", async () => {
      const task = await createTask(brainDir, { summary: "Task" });

      await updateTask(brainDir, task.id, {
        appendNotes: "Peter said to simplify",
      });

      const loaded = await loadTask(brainDir, task.id);
      expect(loaded?.body).toContain("Peter said to simplify");
    });

    it("returns null for non-existent task", async () => {
      const updated = await updateTask(brainDir, "non-existent", {
        progress: 50,
      });
      expect(updated).toBeNull();
    });
  });

  describe("completeTask", () => {
    it("marks task as done", async () => {
      const task = await createTask(brainDir, { summary: "Task to complete" });

      const completed = await completeTask(brainDir, task.id, "All done!");
      expect(completed?.status).toBe("done");
      expect(completed?.progress).toBe(100);

      const index = await loadWorkIndex(brainDir);
      expect(index.tasks[0].status).toBe("done");

      const loaded = await loadTask(brainDir, task.id);
      expect(loaded?.body).toContain("**Result:** All done!");
    });

    it("returns null for non-existent task", async () => {
      const completed = await completeTask(brainDir, "non-existent");
      expect(completed).toBeNull();
    });
  });

  describe("formatWorkIndexForPrompt", () => {
    it("formats empty index as empty string", () => {
      const index = createEmptyIndex();
      const prompt = formatWorkIndexForPrompt(index);
      expect(prompt).toBe("");
    });

    it("formats tasks as table", () => {
      const index = createEmptyIndex();
      index.tasks.push({
        id: "task-001",
        summary: "Implementing feature",
        progress: 60,
        status: "in_progress",
        next: "Write tests",
      });

      const prompt = formatWorkIndexForPrompt(index);
      expect(prompt).toContain("## Work Memory");
      expect(prompt).toContain("| ID | 任务 | 进度 | 状态 | 下一步 |");
      expect(prompt).toContain("task-001");
      expect(prompt).toContain("Implementing feature");
      expect(prompt).toContain("60%");
      expect(prompt).toContain("进行中");
      expect(prompt).toContain("Write tests");
    });

    it("shows question for waiting_human status", () => {
      const index = createEmptyIndex();
      index.tasks.push({
        id: "task-001",
        summary: "Auth module",
        progress: 0,
        status: "waiting_human",
        question: "JWT or session?",
      });

      const prompt = formatWorkIndexForPrompt(index);
      expect(prompt).toContain("等待确认");
      expect(prompt).toContain("(问题: JWT or session?)");
    });

    it("shows all task statuses", () => {
      const index = createEmptyIndex();
      index.tasks.push(
        { id: "t1", summary: "T1", progress: 50, status: "in_progress" },
        { id: "t2", summary: "T2", progress: 0, status: "waiting_human" },
        { id: "t3", summary: "T3", progress: 0, status: "blocked" },
        { id: "t4", summary: "T4", progress: 100, status: "done" },
      );

      const prompt = formatWorkIndexForPrompt(index);
      expect(prompt).toContain("进行中");
      expect(prompt).toContain("等待确认");
      expect(prompt).toContain("阻塞");
      expect(prompt).toContain("完成");
    });
  });

  describe("buildWorkMemoryPrompt", () => {
    it("returns empty string when no brain dir", async () => {
      const prompt = await buildWorkMemoryPrompt(tempDir);
      expect(prompt).toBe("");
    });

    it("builds prompt from workspace", async () => {
      await createTask(brainDir, { summary: "Active task" });

      const prompt = await buildWorkMemoryPrompt(tempDir);
      expect(prompt).toContain("## Work Memory");
      expect(prompt).toContain("Active task");
    });
  });

  describe("getBrainDir", () => {
    it("returns brain subdirectory", () => {
      const result = getBrainDir("/workspace");
      expect(result).toBe("/workspace/brain");
    });
  });

  describe("getTaskPath", () => {
    it("returns task file path", () => {
      const result = getTaskPath("/workspace/brain", "task-001");
      expect(result).toBe("/workspace/brain/tasks/task-001.md");
    });
  });
});
