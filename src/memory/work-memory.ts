/**
 * Work Memory Module (v2)
 *
 * Implements skill-like lazy loading for work tracking:
 * - System prompt shows task index (summaries only)
 * - Full task content loaded on demand via work_read
 * - Agent can continuously update tasks via work_update
 *
 * Directory structure:
 * brain/
 *   _index.yaml        # Task summaries (injected into system prompt)
 *   tasks/             # Full task details (lazy loaded)
 *     <task-id>.md
 */

import fs from "node:fs/promises";
import path from "node:path";
import yaml from "yaml";

// ============================================================================
// Types
// ============================================================================

/** Task status */
export type TaskStatus = "in_progress" | "waiting_human" | "blocked" | "done";

/** Result of an attempted method */
export type TriedResult = "success" | "failed" | "partial";

/** A method that was tried */
export interface TriedMethod {
  method: string;
  result: TriedResult;
  reason?: string;
  date?: string;
}

/** Task summary in _index.yaml (always visible in system prompt) */
export interface TaskIndexItem {
  id: string;
  summary: string;
  progress: number;
  status: TaskStatus;
  next?: string;
  question?: string; // When status=waiting_human
}

/** The _index.yaml structure (v2) */
export interface WorkIndexV2 {
  version: 2;
  updated: string;
  tasks: TaskIndexItem[];
}

/** Full task detail stored in tasks/<id>.md */
export interface TaskDetail {
  // Frontmatter fields
  id: string;
  summary: string;
  status: TaskStatus;
  progress: number;
  created: string;
  updated: string;
  source?: string;
  next?: string;
  question?: string;
}

/** Parsed task file with frontmatter and body */
export interface TaskFile {
  frontmatter: TaskDetail;
  body: string;
}

/** Task body sections (parsed from markdown) */
export interface TaskBody {
  goal?: string;
  completed: string[];
  inProgress: string[];
  tried: TriedMethod[];
  notes: string[];
}

// ============================================================================
// Constants
// ============================================================================

export const BRAIN_DIR = "brain";
export const TASKS_DIR = "tasks";
export const INDEX_FILE = "_index.yaml";
export const CURRENT_VERSION = 2;

// ============================================================================
// ID Generation
// ============================================================================

let taskCounter = 0;

export function generateTaskId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 6);
  taskCounter++;
  return `task-${timestamp}-${random}-${taskCounter}`;
}

// ============================================================================
// Path Helpers
// ============================================================================

export function getBrainDir(workspaceDir: string): string {
  return path.join(workspaceDir, BRAIN_DIR);
}

export function getTasksDir(brainDir: string): string {
  return path.join(brainDir, TASKS_DIR);
}

export function getIndexPath(brainDir: string): string {
  return path.join(brainDir, INDEX_FILE);
}

export function getTaskPath(brainDir: string, taskId: string): string {
  return path.join(getTasksDir(brainDir), `${taskId}.md`);
}

// ============================================================================
// Index Operations
// ============================================================================

export function createEmptyIndex(): WorkIndexV2 {
  return {
    version: CURRENT_VERSION,
    updated: new Date().toISOString(),
    tasks: [],
  };
}

export async function loadWorkIndex(brainDir: string): Promise<WorkIndexV2> {
  const indexPath = getIndexPath(brainDir);
  try {
    const content = await fs.readFile(indexPath, "utf-8");
    const parsed = yaml.parse(content);
    return normalizeIndex(parsed);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return createEmptyIndex();
    }
    throw err;
  }
}

function normalizeIndex(parsed: unknown): WorkIndexV2 {
  if (!parsed || typeof parsed !== "object") {
    return createEmptyIndex();
  }

  const raw = parsed as Record<string, unknown>;

  // Check version and migrate if needed
  const version = typeof raw.version === "number" ? raw.version : 1;

  if (version === 1) {
    // Migrate from v1 format
    return migrateFromV1(raw);
  }

  // Parse v2 format
  const index = createEmptyIndex();
  index.updated = typeof raw.updated === "string" ? raw.updated : new Date().toISOString();

  if (Array.isArray(raw.tasks)) {
    index.tasks = raw.tasks.filter(isValidTaskItem).map(normalizeTaskItem);
  }

  return index;
}

function isValidTaskItem(item: unknown): boolean {
  if (!item || typeof item !== "object") return false;
  const i = item as Record<string, unknown>;
  return typeof i.id === "string" && typeof i.summary === "string";
}

function normalizeTaskItem(item: unknown): TaskIndexItem {
  const i = item as Record<string, unknown>;
  return {
    id: i.id as string,
    summary: i.summary as string,
    progress: typeof i.progress === "number" ? i.progress : 0,
    status: isValidStatus(i.status) ? (i.status as TaskStatus) : "in_progress",
    next: typeof i.next === "string" ? i.next : undefined,
    question: typeof i.question === "string" ? i.question : undefined,
  };
}

function isValidStatus(status: unknown): boolean {
  return (
    status === "in_progress" ||
    status === "waiting_human" ||
    status === "blocked" ||
    status === "done"
  );
}

/**
 * Migrate from v1 index format to v2
 */
function migrateFromV1(raw: Record<string, unknown>): WorkIndexV2 {
  const index = createEmptyIndex();

  // Migrate current tasks
  if (Array.isArray(raw.current)) {
    for (const item of raw.current) {
      if (isValidTaskItem(item)) {
        const i = item as Record<string, unknown>;
        index.tasks.push({
          id: i.id as string,
          summary: i.summary as string,
          progress: typeof i.progress === "number" ? i.progress : 0,
          status: "in_progress",
          next: typeof i.next === "string" ? i.next : undefined,
        });
      }
    }
  }

  // Migrate todo tasks
  const todo = raw.todo as Record<string, unknown> | undefined;
  if (todo && typeof todo === "object") {
    for (const priority of ["high", "normal", "blocked"]) {
      const items = (todo as Record<string, unknown>)[priority];
      if (Array.isArray(items)) {
        for (const item of items) {
          if (isValidTaskItem(item)) {
            const i = item as Record<string, unknown>;
            index.tasks.push({
              id: i.id as string,
              summary: i.summary as string,
              progress: 0,
              status: priority === "blocked" ? "blocked" : "in_progress",
              next: typeof i.next === "string" ? i.next : undefined,
            });
          }
        }
      }
    }
  }

  return index;
}

export async function saveWorkIndex(brainDir: string, index: WorkIndexV2): Promise<void> {
  await fs.mkdir(brainDir, { recursive: true });

  index.updated = new Date().toISOString();
  const content = yaml.stringify(index, { indent: 2 });
  await fs.writeFile(getIndexPath(brainDir), content, "utf-8");
}

// ============================================================================
// Task File Operations
// ============================================================================

/**
 * Parse task frontmatter from markdown content
 */
export function parseTaskFrontmatter(content: string): TaskDetail | null {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;

  try {
    const frontmatter = yaml.parse(match[1]);
    if (!frontmatter || typeof frontmatter !== "object") return null;
    if (!frontmatter.id || !frontmatter.summary) return null;
    return frontmatter as TaskDetail;
  } catch {
    return null;
  }
}

/**
 * Extract body content after frontmatter
 */
export function extractTaskBody(content: string): string {
  const match = content.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return match ? match[1].trim() : "";
}

/**
 * Serialize task to markdown format
 */
export function serializeTask(frontmatter: TaskDetail, body: string): string {
  const lines: string[] = [];
  lines.push("---");
  lines.push(yaml.stringify(frontmatter).trim());
  lines.push("---");
  lines.push("");
  lines.push(body);
  return lines.join("\n");
}

/**
 * Create default task body
 */
export function createDefaultTaskBody(params: {
  summary: string;
  context?: string;
  steps?: string[];
}): string {
  const lines: string[] = [];

  lines.push(`# ${params.summary}`);
  lines.push("");

  if (params.context) {
    lines.push("## Goal");
    lines.push(params.context);
    lines.push("");
  }

  lines.push("## Completed");
  lines.push("");

  lines.push("## In Progress");
  if (params.steps && params.steps.length > 0) {
    for (const step of params.steps) {
      lines.push(`- [ ] ${step}`);
    }
  }
  lines.push("");

  lines.push("## Tried");
  lines.push("");

  lines.push("## Notes");
  lines.push("");

  return lines.join("\n");
}

/**
 * Load a task file
 */
export async function loadTask(brainDir: string, taskId: string): Promise<TaskFile | null> {
  const filePath = getTaskPath(brainDir, taskId);
  try {
    const content = await fs.readFile(filePath, "utf-8");
    const frontmatter = parseTaskFrontmatter(content);
    if (!frontmatter) return null;

    const body = extractTaskBody(content);
    return { frontmatter, body };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/**
 * Save a task file
 */
export async function saveTask(
  brainDir: string,
  frontmatter: TaskDetail,
  body: string,
): Promise<string> {
  const tasksDir = getTasksDir(brainDir);
  await fs.mkdir(tasksDir, { recursive: true });

  frontmatter.updated = new Date().toISOString();
  const filePath = getTaskPath(brainDir, frontmatter.id);
  const content = serializeTask(frontmatter, body);
  await fs.writeFile(filePath, content, "utf-8");
  return filePath;
}

/**
 * Delete a task file
 */
export async function deleteTask(brainDir: string, taskId: string): Promise<boolean> {
  const filePath = getTaskPath(brainDir, taskId);
  try {
    await fs.unlink(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw err;
  }
}

// ============================================================================
// High-Level Operations
// ============================================================================

/**
 * Create a new task
 */
export async function createTask(
  brainDir: string,
  params: {
    summary: string;
    source?: string;
    context?: string;
    steps?: string[];
  },
): Promise<TaskDetail> {
  const now = new Date().toISOString();
  const id = generateTaskId();

  const frontmatter: TaskDetail = {
    id,
    summary: params.summary,
    status: "in_progress",
    progress: 0,
    created: now,
    updated: now,
    source: params.source,
  };

  const body = createDefaultTaskBody({
    summary: params.summary,
    context: params.context,
    steps: params.steps,
  });

  await saveTask(brainDir, frontmatter, body);

  // Update index
  const index = await loadWorkIndex(brainDir);
  index.tasks.push({
    id,
    summary: params.summary,
    progress: 0,
    status: "in_progress",
  });
  await saveWorkIndex(brainDir, index);

  return frontmatter;
}

/**
 * Update a task
 */
export async function updateTask(
  brainDir: string,
  taskId: string,
  updates: {
    progress?: number;
    status?: TaskStatus;
    next?: string;
    question?: string;
    appendCompleted?: string[];
    appendTried?: TriedMethod;
    appendNotes?: string;
  },
): Promise<TaskDetail | null> {
  // Load task file
  const task = await loadTask(brainDir, taskId);
  if (!task) return null;

  const { frontmatter, body } = task;

  // Update frontmatter
  if (updates.progress !== undefined) {
    frontmatter.progress = updates.progress;
  }
  if (updates.status !== undefined) {
    frontmatter.status = updates.status;
    // Clear question if not waiting_human
    if (updates.status !== "waiting_human") {
      frontmatter.question = undefined;
    }
  }
  if (updates.next !== undefined) {
    frontmatter.next = updates.next;
  }
  if (updates.question !== undefined) {
    frontmatter.question = updates.question;
    frontmatter.status = "waiting_human";
  }

  // Update body
  let newBody = body;

  if (updates.appendCompleted && updates.appendCompleted.length > 0) {
    newBody = appendToSection(
      newBody,
      "## Completed",
      updates.appendCompleted.map((c) => `- [x] ${c}`),
    );
  }

  if (updates.appendTried) {
    const { method, result, reason } = updates.appendTried;
    const emoji = result === "success" ? "OK" : result === "failed" ? "FAIL" : "PARTIAL";
    const line = `- ${method} → ${emoji}${reason ? `: ${reason}` : ""}`;
    newBody = appendToSection(newBody, "## Tried", [line]);
  }

  if (updates.appendNotes) {
    newBody = appendToSection(newBody, "## Notes", [updates.appendNotes]);
  }

  // Save task file
  await saveTask(brainDir, frontmatter, newBody);

  // Update index
  const index = await loadWorkIndex(brainDir);
  const indexItem = index.tasks.find((t) => t.id === taskId);
  if (indexItem) {
    if (updates.progress !== undefined) indexItem.progress = updates.progress;
    if (updates.status !== undefined) indexItem.status = updates.status;
    if (updates.next !== undefined) indexItem.next = updates.next;
    if (updates.question !== undefined) {
      indexItem.question = updates.question;
      indexItem.status = "waiting_human";
    }
    // Clear question if status changed and not waiting_human
    if (updates.status !== undefined && updates.status !== "waiting_human") {
      indexItem.question = undefined;
    }
    await saveWorkIndex(brainDir, index);
  }

  return frontmatter;
}

/**
 * Append content to a markdown section
 */
function appendToSection(body: string, sectionHeader: string, lines: string[]): string {
  const sectionRegex = new RegExp(`(${escapeRegex(sectionHeader)}\\n)([\\s\\S]*?)(?=\\n## |$)`);
  const match = body.match(sectionRegex);

  if (match) {
    const existingContent = match[2].trim();
    const newContent = existingContent
      ? `${existingContent}\n${lines.join("\n")}`
      : lines.join("\n");
    return body.replace(sectionRegex, `$1${newContent}\n\n`);
  }

  // Section not found, append at end
  return `${body.trim()}\n\n${sectionHeader}\n${lines.join("\n")}\n`;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Complete a task (mark as done, optionally remove from index)
 */
export async function completeTask(
  brainDir: string,
  taskId: string,
  result?: string,
): Promise<TaskDetail | null> {
  const updated = await updateTask(brainDir, taskId, {
    progress: 100,
    status: "done",
  });

  if (updated && result) {
    // Append result to notes
    await updateTask(brainDir, taskId, {
      appendNotes: `**Result:** ${result}`,
    });
  }

  return updated;
}

// ============================================================================
// System Prompt Generation
// ============================================================================

/**
 * Format index for system prompt injection
 */
export function formatWorkIndexForPrompt(index: WorkIndexV2): string {
  if (index.tasks.length === 0) {
    return "";
  }

  const lines: string[] = [];
  lines.push("## Work Memory");
  lines.push("");
  lines.push("你有以下正在进行的工作：");
  lines.push("");
  lines.push("| ID | 任务 | 进度 | 状态 | 下一步 |");
  lines.push("|-----|------|------|------|--------|");

  for (const task of index.tasks) {
    const statusText = formatStatus(task.status, task.question);
    const nextText = task.question ? `(问题: ${task.question})` : task.next || "-";
    lines.push(
      `| ${task.id} | ${task.summary} | ${task.progress}% | ${statusText} | ${nextText} |`,
    );
  }

  lines.push("");
  lines.push(
    "用 `work_read(id)` 查看详情，`work_update(id, ...)` 更新状态，`work_create(...)` 创建新任务。",
  );
  lines.push("");

  // Add guidance for active tasks
  const hasActiveTasks = index.tasks.some((t) => t.status !== "done");
  if (hasActiveTasks) {
    lines.push("### 工作流程");
    lines.push("");
    lines.push("每次唤醒时：");
    lines.push("1. 看 Work Memory 表格，了解当前工作状态");
    lines.push("2. 选择一个任务继续，或响应用户消息");
    lines.push("3. 用 `work_read(id)` 查看任务详情和上下文");
    lines.push("4. 干活，有进展就 `work_update` 记录");
    lines.push('5. 遇到问题需要人类确认，用 `work_update(id, { question: "..." })`');
    lines.push("");
    lines.push("注意：");
    lines.push("- 不要为简单问答创建任务");
    lines.push("- `waiting_human` 的任务等人类回应，先跳过");
    lines.push("");
  }

  return lines.join("\n");
}

function formatStatus(status: TaskStatus, question?: string): string {
  switch (status) {
    case "in_progress":
      return "进行中";
    case "waiting_human":
      return "等待确认";
    case "blocked":
      return "阻塞";
    case "done":
      return "完成";
    default:
      return status;
  }
}

/**
 * Build work memory prompt for system prompt injection
 */
export async function buildWorkMemoryPrompt(workspaceDir: string): Promise<string> {
  const brainDir = getBrainDir(workspaceDir);
  try {
    const index = await loadWorkIndex(brainDir);
    return formatWorkIndexForPrompt(index);
  } catch {
    return "";
  }
}

// ============================================================================
// Backward Compatibility Exports (deprecated, will be removed)
// ============================================================================

/** @deprecated Use TaskStatus instead */
export type WorkStatus = "current" | "todo" | "blocked" | "done";

/** @deprecated Use TriedResult instead */
export type AttemptResult = "success" | "failed" | "partial";

/** @deprecated Use generateTaskId instead */
export const generateWorkId = generateTaskId;

/** @deprecated Use WorkIndexV2 instead */
export type WorkIndex = WorkIndexV2;
