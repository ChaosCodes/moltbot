/**
 * Work Memory Tools (v2)
 *
 * Simplified tools for agents to track work progress:
 * - work_read: Read full task details (lazy load)
 * - work_update: Update task status/progress
 * - work_create: Create a new task
 *
 * The task index is injected into the system prompt automatically.
 */

import { Type } from "@sinclair/typebox";
import type { OpenClawConfig } from "../../config/config.js";
import type { AnyAgentTool } from "./common.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import {
  getBrainDir,
  loadTask,
  createTask,
  updateTask,
  type TaskStatus,
  type TriedResult,
} from "../../memory/work-memory.js";
import { resolveAgentWorkspaceDir, resolveSessionAgentId } from "../agent-scope.js";
import { jsonResult, readStringParam, readNumberParam, readStringArrayParam } from "./common.js";

const log = createSubsystemLogger("work-tool");

// ============================================================================
// Tool Options
// ============================================================================

export interface WorkToolOptions {
  config?: OpenClawConfig;
  agentSessionKey?: string;
}

// ============================================================================
// Schemas
// ============================================================================

const WorkReadSchema = Type.Object({
  id: Type.String({ description: "Task ID to read (e.g., task-xxx)" }),
});

const WorkUpdateSchema = Type.Object({
  id: Type.String({ description: "Task ID to update" }),
  progress: Type.Optional(Type.Number({ description: "Progress percentage (0-100)" })),
  status: Type.Optional(
    Type.String({
      description: "Task status: 'in_progress', 'waiting_human', 'blocked', or 'done'",
    }),
  ),
  next: Type.Optional(Type.String({ description: "Next step to do" })),
  question: Type.Optional(
    Type.String({ description: "Question for human (sets status to waiting_human)" }),
  ),
  append_completed: Type.Optional(
    Type.Array(Type.String(), { description: "Steps that were completed" }),
  ),
  append_tried: Type.Optional(
    Type.Object({
      method: Type.String({ description: "What was attempted" }),
      result: Type.String({ description: "Result: 'success', 'failed', or 'partial'" }),
      reason: Type.Optional(Type.String({ description: "Why it succeeded/failed" })),
    }),
  ),
  append_notes: Type.Optional(Type.String({ description: "Note to add" })),
});

const WorkCreateSchema = Type.Object({
  summary: Type.String({ description: "Brief summary of the task (one line)" }),
  source: Type.Optional(
    Type.String({ description: "Where this task came from (e.g., 'Peter', 'self')" }),
  ),
  context: Type.Optional(Type.String({ description: "Goal or background context for the task" })),
  steps: Type.Optional(Type.Array(Type.String(), { description: "Initial steps to complete" })),
});

// ============================================================================
// Tool Implementations
// ============================================================================

function createWorkReadTool(options: WorkToolOptions): AnyAgentTool | null {
  const { config, agentSessionKey } = options;
  if (!config) return null;

  const agentId = resolveSessionAgentId({ sessionKey: agentSessionKey, config });
  const workspaceDir = resolveAgentWorkspaceDir(config, agentId);

  return {
    label: "Work Read",
    name: "work_read",
    description:
      "Read full details of a task by ID. Use to get context before continuing work. " +
      "Returns the complete task including goal, completed steps, tried methods, and notes.",
    parameters: WorkReadSchema,
    execute: async (_toolCallId, params) => {
      const id = readStringParam(params, "id", { required: true });
      const brainDir = getBrainDir(workspaceDir);
      log.info(`work_read called: id=${id}`);

      try {
        const task = await loadTask(brainDir, id);
        if (!task) {
          return jsonResult({
            error: `Task not found: ${id}`,
            hint: "Check the Work Memory table for valid task IDs",
          });
        }

        log.info(`work_read success: id=${id}`);
        return jsonResult({
          id: task.frontmatter.id,
          summary: task.frontmatter.summary,
          status: task.frontmatter.status,
          progress: task.frontmatter.progress,
          source: task.frontmatter.source,
          created: task.frontmatter.created,
          updated: task.frontmatter.updated,
          next: task.frontmatter.next,
          question: task.frontmatter.question,
          body: task.body,
        });
      } catch (error) {
        log.error(`work_read error: ${error instanceof Error ? error.message : String(error)}`);
        return jsonResult({ error: error instanceof Error ? error.message : String(error) });
      }
    },
  };
}

function createWorkUpdateTool(options: WorkToolOptions): AnyAgentTool | null {
  const { config, agentSessionKey } = options;
  if (!config) return null;

  const agentId = resolveSessionAgentId({ sessionKey: agentSessionKey, config });
  const workspaceDir = resolveAgentWorkspaceDir(config, agentId);

  return {
    label: "Work Update",
    name: "work_update",
    description:
      "Update a task's status, progress, or content. Use to track progress, record tried methods, " +
      "mark completion, or ask the human a question. Set question to pause and wait for human input.",
    parameters: WorkUpdateSchema,
    execute: async (_toolCallId, params) => {
      const id = readStringParam(params, "id", { required: true });
      const progress = readNumberParam(params, "progress");
      const statusRaw = readStringParam(params, "status");
      const next = readStringParam(params, "next");
      const question = readStringParam(params, "question");
      const appendCompleted = readStringArrayParam(params, "append_completed");
      const appendNotes = readStringParam(params, "append_notes");

      // Parse append_tried if present
      let appendTried: { method: string; result: TriedResult; reason?: string } | undefined;
      const triedRaw =
        params && typeof params === "object"
          ? (params as Record<string, unknown>).append_tried
          : undefined;
      if (triedRaw && typeof triedRaw === "object") {
        const tried = triedRaw as Record<string, unknown>;
        const method = typeof tried.method === "string" ? tried.method : "";
        const resultRaw = typeof tried.result === "string" ? tried.result : "partial";
        const reason = typeof tried.reason === "string" ? tried.reason : undefined;
        const validResults: TriedResult[] = ["success", "failed", "partial"];
        appendTried = {
          method,
          result: validResults.includes(resultRaw as TriedResult)
            ? (resultRaw as TriedResult)
            : "partial",
          reason,
        };
      }

      // Validate status
      const validStatuses: TaskStatus[] = ["in_progress", "waiting_human", "blocked", "done"];
      const status =
        statusRaw && validStatuses.includes(statusRaw as TaskStatus)
          ? (statusRaw as TaskStatus)
          : undefined;

      const brainDir = getBrainDir(workspaceDir);
      log.info(`work_update called: id=${id} progress=${progress} status=${status}`);

      try {
        const updated = await updateTask(brainDir, id, {
          progress,
          status,
          next,
          question,
          appendCompleted,
          appendTried,
          appendNotes,
        });

        if (!updated) {
          return jsonResult({
            success: false,
            error: `Task not found: ${id}`,
          });
        }

        log.info(
          `work_update success: id=${id} progress=${updated.progress} status=${updated.status}`,
        );
        return jsonResult({
          success: true,
          task: {
            id: updated.id,
            summary: updated.summary,
            status: updated.status,
            progress: updated.progress,
            next: updated.next,
            question: updated.question,
          },
          message: `Updated: ${updated.summary} (${updated.progress}%, ${updated.status})`,
        });
      } catch (error) {
        log.error(`work_update error: ${error instanceof Error ? error.message : String(error)}`);
        return jsonResult({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

function createWorkCreateTool(options: WorkToolOptions): AnyAgentTool | null {
  const { config, agentSessionKey } = options;
  if (!config) return null;

  const agentId = resolveSessionAgentId({ sessionKey: agentSessionKey, config });
  const workspaceDir = resolveAgentWorkspaceDir(config, agentId);

  return {
    label: "Work Create",
    name: "work_create",
    description:
      "Create a new task to track. Use when starting work that spans multiple steps or sessions. " +
      "Don't create tasks for simple questions or quick fixes.",
    parameters: WorkCreateSchema,
    execute: async (_toolCallId, params) => {
      const summary = readStringParam(params, "summary", { required: true });
      const source = readStringParam(params, "source");
      const context = readStringParam(params, "context");
      const steps = readStringArrayParam(params, "steps");

      const brainDir = getBrainDir(workspaceDir);
      log.info(`work_create called: summary="${summary}" source=${source}`);

      try {
        const task = await createTask(brainDir, { summary, source, context, steps });
        log.info(`work_create success: id=${task.id}`);

        return jsonResult({
          success: true,
          task: {
            id: task.id,
            summary: task.summary,
            status: task.status,
            progress: task.progress,
            created: task.created,
          },
          message: `Created task: ${task.summary}`,
        });
      } catch (error) {
        log.error(`work_create error: ${error instanceof Error ? error.message : String(error)}`);
        return jsonResult({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

// ============================================================================
// Export All Tools
// ============================================================================

export function createWorkTools(options: WorkToolOptions): AnyAgentTool[] {
  const tools: AnyAgentTool[] = [];

  const readTool = createWorkReadTool(options);
  const updateTool = createWorkUpdateTool(options);
  const createTool = createWorkCreateTool(options);

  if (readTool) tools.push(readTool);
  if (updateTool) tools.push(updateTool);
  if (createTool) tools.push(createTool);

  return tools;
}
