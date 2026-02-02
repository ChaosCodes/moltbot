/**
 * Memory Module Tools
 *
 * Provides tools for agents to interact with hierarchical memory modules.
 * Designed to work with the skill-like memory module system where modules
 * have summaries and can be accessed on-demand.
 */

import { Type } from "@sinclair/typebox";
import fs from "node:fs/promises";
import path from "node:path";
import type { OpenClawConfig } from "../../config/config.js";
import type { AnyAgentTool } from "./common.js";
import {
  buildCompactModulesPrompt,
  loadModules,
  loadModuleSummary,
  listModuleFiles,
  type MemoryModule,
} from "../../memory/modules.js";
import { resolveAgentWorkspaceDir, resolveSessionAgentId } from "../agent-scope.js";
import { jsonResult, readStringParam } from "./common.js";

// ============================================================================
// Schemas
// ============================================================================

const MemoryModulesSchema = Type.Object({
  // No parameters - lists all modules
});

const MemoryReadSchema = Type.Object({
  module: Type.String({
    description: "The module ID to read from (e.g., 'reflections', 'projects')",
  }),
  file: Type.Optional(
    Type.String({
      description: "Specific file to read within the module. Omit to get module summary.",
    }),
  ),
});

// ============================================================================
// Tool Implementations
// ============================================================================

/**
 * Creates the memory_modules tool for listing available memory modules
 */
export function createMemoryModulesTool(options: {
  config?: OpenClawConfig;
  agentSessionKey?: string;
}): AnyAgentTool | null {
  const cfg = options.config;
  if (!cfg) return null;

  const agentId = resolveSessionAgentId({
    sessionKey: options.agentSessionKey,
    config: cfg,
  });

  return {
    label: "Memory Modules",
    name: "memory_modules",
    description:
      "List available memory modules with their summaries. Use this to discover what knowledge areas are available before diving into specific modules with memory_read.",
    parameters: MemoryModulesSchema,
    execute: async () => {
      const workspaceDir = resolveAgentWorkspaceDir(cfg, agentId);

      try {
        const modules = await loadModules(workspaceDir, { promptOnly: true, includeFiles: true });

        if (modules.length === 0) {
          return jsonResult({
            modules: [],
            message:
              "No memory modules configured. Create modules in memory/ directory with _index.yaml.",
          });
        }

        const moduleList = modules.map((m: MemoryModule) => ({
          id: m.config.id,
          name: m.config.name,
          description: m.config.description,
          fileCount: m.files.length,
          hasSummary: !!m.summary,
          summaryPreview: m.summary?.content?.slice(0, 200) ?? null,
          keyPoints: m.summary?.keyPoints ?? [],
        }));

        return jsonResult({
          modules: moduleList,
          total: modules.length,
          hint: "Use memory_read to access module content, or lazy_memory_search to search conversation history.",
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return jsonResult({ modules: [], error: message });
      }
    },
  };
}

/**
 * Creates the memory_read tool for reading module content
 */
export function createMemoryReadTool(options: {
  config?: OpenClawConfig;
  agentSessionKey?: string;
}): AnyAgentTool | null {
  const cfg = options.config;
  if (!cfg) return null;

  const agentId = resolveSessionAgentId({
    sessionKey: options.agentSessionKey,
    config: cfg,
  });

  return {
    label: "Memory Read",
    name: "memory_read",
    description:
      "Read content from a memory module. Without a file parameter, returns the module summary and file list. With a file parameter, returns that specific file's content.",
    parameters: MemoryReadSchema,
    execute: async (_toolCallId, params) => {
      const moduleId = readStringParam(params, "module", { required: true });
      const filename = readStringParam(params, "file");
      const workspaceDir = resolveAgentWorkspaceDir(cfg, agentId);

      try {
        // If no specific file requested, return module summary + file list
        if (!filename) {
          const summary = await loadModuleSummary(workspaceDir, moduleId);
          const files = await listModuleFiles(workspaceDir, moduleId);

          if (!summary && files.length === 0) {
            return jsonResult({
              module: moduleId,
              error: `Module '${moduleId}' not found or empty`,
              hint: "Use memory_modules to list available modules.",
            });
          }

          return jsonResult({
            module: moduleId,
            summary: summary
              ? {
                  title: summary.title,
                  content: summary.content,
                  keyPoints: summary.keyPoints,
                  lastUpdated: summary.lastUpdated?.toISOString(),
                  itemCount: summary.itemCount,
                }
              : null,
            files,
            hint:
              files.length > 0
                ? "Use memory_read with a file parameter to read specific content."
                : undefined,
          });
        }

        // Read specific file
        const filePath = path.join(workspaceDir, "memory", moduleId, filename);

        // Security: ensure path stays within module directory
        const normalizedPath = path.normalize(filePath);
        const moduleDir = path.join(workspaceDir, "memory", moduleId);
        if (!normalizedPath.startsWith(moduleDir)) {
          return jsonResult({
            module: moduleId,
            file: filename,
            error: "Invalid file path: path traversal not allowed",
          });
        }

        try {
          const content = await fs.readFile(filePath, "utf-8");
          return jsonResult({
            module: moduleId,
            file: filename,
            content,
            lines: content.split("\n").length,
          });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") {
            const files = await listModuleFiles(workspaceDir, moduleId);
            return jsonResult({
              module: moduleId,
              file: filename,
              error: `File '${filename}' not found in module '${moduleId}'`,
              availableFiles: files,
            });
          }
          throw err;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return jsonResult({
          module: moduleId,
          file: filename ?? undefined,
          error: message,
        });
      }
    },
  };
}

/**
 * Build memory modules context for system prompt.
 *
 * Modes:
 * - "full" (default): Include summaries and key points - original behavior
 * - "brief": Lazy-loading style - only descriptions, agent uses memory_read for details
 * - compact: true (deprecated) - one-liner format for backwards compatibility
 */
export async function buildMemoryModulesContext(options: {
  config: OpenClawConfig;
  agentId: string;
  /** "brief" = descriptions only, "full" = include summaries (default) */
  mode?: "brief" | "full";
  /** @deprecated Use mode: "brief" instead. Produces compact one-liner format. */
  compact?: boolean;
}): Promise<string> {
  const workspaceDir = resolveAgentWorkspaceDir(options.config, options.agentId);

  try {
    const modules = await loadModules(workspaceDir, { promptOnly: true, includeFiles: true });

    if (modules.length === 0) {
      return "";
    }

    // Legacy compact mode - use original one-liner format for backward compat
    if (options.compact) {
      return buildCompactModulesPrompt(modules);
    }

    // Brief mode: like Claude Code skills - just descriptions + intern personality
    if (options.mode === "brief") {
      return buildBriefMemoryPrompt(modules);
    }

    // Full mode: include summaries (default)
    return buildFullMemoryPrompt(modules);
  } catch {
    return "";
  }
}

/**
 * Build brief memory prompt (lazy-loading style)
 * Only module names, item counts, and top themes - no full content
 */
function buildBriefMemoryPrompt(modules: MemoryModule[]): string {
  const lines: string[] = [];

  lines.push("## Your Memory");
  lines.push("");
  lines.push("You have persistent memory across conversations. Available modules:");
  lines.push("");

  for (const mod of modules) {
    const itemCount = mod.summary?.itemCount ?? mod.files.length;
    const themes = mod.summary?.keyPoints?.slice(0, 2).join(", ") ?? "";

    let line = `- **${mod.config.name}**`;
    if (itemCount > 0) {
      line += ` (${itemCount} items)`;
    }
    if (mod.config.description) {
      line += `: ${mod.config.description}`;
    }
    if (themes) {
      line += ` [${themes}]`;
    }
    lines.push(line);
  }

  lines.push("");
  lines.push("Use `memory_read(module)` to access module summaries and content.");
  lines.push("Use `lazy_memory_search(query)` to search conversation history.");
  lines.push("");

  // Intern personality prompt
  lines.push("**Memory behavior**: When the user mentions past discussions, previous decisions,");
  lines.push("or topics that might have relevant context, proactively check your memory.");
  lines.push("Don't wait to be asked - a good assistant remembers important context.");

  return lines.join("\n");
}

/**
 * Build full memory prompt (includes summaries)
 */
function buildFullMemoryPrompt(modules: MemoryModule[]): string {
  const lines: string[] = [];
  lines.push("## Your Memory");
  lines.push("");
  lines.push("You have access to the following memory modules:");
  lines.push("");

  for (const mod of modules) {
    lines.push(`### ${mod.config.name}`);
    if (mod.config.description) {
      lines.push(`*${mod.config.description}*`);
    }

    if (mod.summary?.content) {
      lines.push("");
      const preview =
        mod.summary.content.length > 300
          ? mod.summary.content.slice(0, 300) + "..."
          : mod.summary.content;
      lines.push(preview);
    }

    if (mod.summary?.keyPoints && mod.summary.keyPoints.length > 0) {
      lines.push("");
      lines.push("**Key insights:**");
      for (const point of mod.summary.keyPoints.slice(0, 3)) {
        lines.push(`- ${point}`);
      }
    }

    if (mod.files.length > 0) {
      lines.push("");
      lines.push(`*${mod.files.length} file(s) available. Use \`memory_read\` to access.*`);
    }

    lines.push("");
  }

  return lines.join("\n");
}
