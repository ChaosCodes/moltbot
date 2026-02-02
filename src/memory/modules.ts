/**
 * Hierarchical Memory Module System
 *
 * Implements a skill-like pattern for memory organization where each module
 * has a summary that can be shown in the system prompt, allowing the model
 * to decide when to dive deeper into specific modules.
 *
 * Directory structure:
 * memory/
 *   _index.yaml          # Global module registry
 *   reflections/
 *     _summary.md        # Auto-generated summary of reflections
 *     2025-01-30-task-auth.md
 *     2025-01-30-daily.md
 *   projects/
 *     _summary.md
 *     project-alpha.md
 *   knowledge/
 *     _summary.md
 *     typescript-patterns.md
 */

import fs from "node:fs/promises";
import path from "node:path";
import yaml from "yaml";

// ============================================================================
// Types
// ============================================================================

/**
 * Configuration for a memory module from _index.yaml
 */
export interface ModuleConfig {
  /** Module identifier (directory name) */
  id: string;
  /** Human-readable name */
  name: string;
  /** Brief description of what this module contains */
  description: string;
  /** Whether to include summary in system prompt (default: true) */
  includeInPrompt?: boolean;
  /** Priority for ordering in system prompt (higher = first) */
  priority?: number;
  /** Tags for categorization */
  tags?: string[];
  /** Whether this module is auto-managed (e.g., reflections) */
  autoManaged?: boolean;
}

/**
 * Root index file structure (_index.yaml)
 */
export interface ModuleIndex {
  /** Schema version for future compatibility */
  version: number;
  /** List of registered modules */
  modules: ModuleConfig[];
  /** Global settings */
  settings?: {
    /** Max modules to show in prompt (default: 10) */
    maxPromptModules?: number;
    /** Whether to auto-discover modules without explicit config */
    autoDiscover?: boolean;
  };
}

/**
 * Parsed summary from a module's _summary.md
 */
export interface ModuleSummary {
  /** Module this summary belongs to */
  moduleId: string;
  /** Title extracted from first heading or module name */
  title: string;
  /** Main summary content */
  content: string;
  /** Key points extracted from the summary */
  keyPoints?: string[];
  /** When the summary was last updated */
  lastUpdated?: Date;
  /** Number of items/files in this module */
  itemCount?: number;
}

/**
 * A fully loaded memory module with config and summary
 */
export interface MemoryModule {
  /** Module configuration from index */
  config: ModuleConfig;
  /** Parsed summary (if exists) */
  summary?: ModuleSummary;
  /** Full path to module directory */
  path: string;
  /** List of content files (excluding _summary.md and _index.yaml) */
  files: string[];
}

/**
 * Options for loading modules
 */
export interface LoadModulesOptions {
  /** Only load modules with these IDs */
  moduleIds?: string[];
  /** Only load modules with includeInPrompt=true */
  promptOnly?: boolean;
  /** Include file listings */
  includeFiles?: boolean;
}

// ============================================================================
// Constants
// ============================================================================

export const INDEX_FILENAME = "_index.yaml";
export const SUMMARY_FILENAME = "_summary.md";
export const DEFAULT_INDEX_VERSION = 1;

// ============================================================================
// Index Parsing
// ============================================================================

/**
 * Parse _index.yaml content into ModuleIndex
 */
export function parseModuleIndex(content: string): ModuleIndex {
  const parsed = yaml.parse(content);

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid module index: expected object");
  }

  const index: ModuleIndex = {
    version: typeof parsed.version === "number" ? parsed.version : DEFAULT_INDEX_VERSION,
    modules: [],
    settings: parsed.settings,
  };

  if (Array.isArray(parsed.modules)) {
    for (const mod of parsed.modules) {
      if (typeof mod === "object" && mod !== null && typeof mod.id === "string") {
        index.modules.push({
          id: mod.id,
          name: typeof mod.name === "string" ? mod.name : mod.id,
          description: typeof mod.description === "string" ? mod.description : "",
          includeInPrompt: mod.includeInPrompt !== false,
          priority: typeof mod.priority === "number" ? mod.priority : 0,
          tags: Array.isArray(mod.tags)
            ? mod.tags.filter((t: unknown) => typeof t === "string")
            : undefined,
          autoManaged: mod.autoManaged === true,
        });
      }
    }
  }

  return index;
}

/**
 * Serialize ModuleIndex to YAML string
 */
export function serializeModuleIndex(index: ModuleIndex): string {
  return yaml.stringify(index, { indent: 2 });
}

/**
 * Create a default module index
 */
export function createDefaultIndex(): ModuleIndex {
  return {
    version: DEFAULT_INDEX_VERSION,
    modules: [
      {
        id: "reflections",
        name: "Reflections",
        description: "Task reflections, daily summaries, and insights from past experiences",
        includeInPrompt: true,
        priority: 10,
        autoManaged: true,
      },
    ],
    settings: {
      maxPromptModules: 10,
      autoDiscover: true,
    },
  };
}

// ============================================================================
// Summary Parsing
// ============================================================================

/**
 * Parse _summary.md content into ModuleSummary
 */
export function parseModuleSummary(moduleId: string, content: string): ModuleSummary {
  const lines = content.split("\n");
  let title = moduleId;
  const contentLines: string[] = [];
  const keyPoints: string[] = [];
  let lastUpdated: Date | undefined;
  let itemCount: number | undefined;
  let inKeyPoints = false;

  for (const line of lines) {
    // Extract title from first heading
    if (title === moduleId) {
      const headingMatch = line.match(/^#+\s+(.+)/);
      if (headingMatch) {
        title = headingMatch[1].trim();
        continue;
      }
    }

    // Extract metadata from HTML comments or frontmatter-style
    const updatedMatch = line.match(/(?:last[_-]?updated|updated):\s*(.+)/i);
    if (updatedMatch) {
      const date = new Date(updatedMatch[1].trim());
      if (!isNaN(date.getTime())) {
        lastUpdated = date;
      }
      continue;
    }

    const countMatch = line.match(/(?:item[_-]?count|count|items):\s*(\d+)/i);
    if (countMatch) {
      itemCount = parseInt(countMatch[1], 10);
      continue;
    }

    // Detect key points section
    if (/^##?\s*key\s*points?/i.test(line)) {
      inKeyPoints = true;
      continue;
    }

    // Collect key points (bullet items after Key Points heading)
    if (inKeyPoints) {
      const bulletMatch = line.match(/^[-*]\s+(.+)/);
      if (bulletMatch) {
        keyPoints.push(bulletMatch[1].trim());
        continue;
      }
      // End key points section on next heading or empty section
      if (line.startsWith("#") || (line.trim() === "" && keyPoints.length > 0)) {
        inKeyPoints = false;
      }
    }

    // Collect content (skip empty lines at start)
    if (contentLines.length > 0 || line.trim() !== "") {
      contentLines.push(line);
    }
  }

  return {
    moduleId,
    title,
    content: contentLines.join("\n").trim(),
    keyPoints: keyPoints.length > 0 ? keyPoints : undefined,
    lastUpdated,
    itemCount,
  };
}

/**
 * Generate a _summary.md content from ModuleSummary
 */
export function serializeModuleSummary(summary: ModuleSummary): string {
  const lines: string[] = [];

  lines.push(`# ${summary.title}`);
  lines.push("");

  if (summary.lastUpdated || summary.itemCount !== undefined) {
    lines.push("<!--");
    if (summary.lastUpdated) {
      lines.push(`last_updated: ${summary.lastUpdated.toISOString()}`);
    }
    if (summary.itemCount !== undefined) {
      lines.push(`item_count: ${summary.itemCount}`);
    }
    lines.push("-->");
    lines.push("");
  }

  if (summary.content) {
    lines.push(summary.content);
    lines.push("");
  }

  if (summary.keyPoints && summary.keyPoints.length > 0) {
    lines.push("## Key Points");
    lines.push("");
    for (const point of summary.keyPoints) {
      lines.push(`- ${point}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================================
// File System Operations
// ============================================================================

/**
 * Load the module index from a workspace directory
 */
export async function loadModuleIndex(workspaceDir: string): Promise<ModuleIndex | null> {
  const memoryDir = path.join(workspaceDir, "memory");
  const indexPath = path.join(memoryDir, INDEX_FILENAME);

  try {
    const content = await fs.readFile(indexPath, "utf-8");
    return parseModuleIndex(content);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/**
 * Save the module index to a workspace directory
 */
export async function saveModuleIndex(workspaceDir: string, index: ModuleIndex): Promise<string> {
  const memoryDir = path.join(workspaceDir, "memory");
  await fs.mkdir(memoryDir, { recursive: true });

  const indexPath = path.join(memoryDir, INDEX_FILENAME);
  const content = serializeModuleIndex(index);
  await fs.writeFile(indexPath, content, "utf-8");

  return indexPath;
}

/**
 * Load a module's summary
 */
export async function loadModuleSummary(
  workspaceDir: string,
  moduleId: string,
): Promise<ModuleSummary | null> {
  const summaryPath = path.join(workspaceDir, "memory", moduleId, SUMMARY_FILENAME);

  try {
    const content = await fs.readFile(summaryPath, "utf-8");
    return parseModuleSummary(moduleId, content);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/**
 * Save a module's summary
 */
export async function saveModuleSummary(
  workspaceDir: string,
  summary: ModuleSummary,
): Promise<string> {
  const moduleDir = path.join(workspaceDir, "memory", summary.moduleId);
  await fs.mkdir(moduleDir, { recursive: true });

  const summaryPath = path.join(moduleDir, SUMMARY_FILENAME);
  const content = serializeModuleSummary(summary);
  await fs.writeFile(summaryPath, content, "utf-8");

  return summaryPath;
}

/**
 * List content files in a module (excluding _summary.md)
 */
export async function listModuleFiles(workspaceDir: string, moduleId: string): Promise<string[]> {
  const moduleDir = path.join(workspaceDir, "memory", moduleId);

  try {
    const entries = await fs.readdir(moduleDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && !e.name.startsWith("_"))
      .map((e) => e.name)
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

/**
 * Discover modules by scanning the memory directory
 */
export async function discoverModules(workspaceDir: string): Promise<string[]> {
  const memoryDir = path.join(workspaceDir, "memory");

  try {
    const entries = await fs.readdir(memoryDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

// ============================================================================
// Module Loading
// ============================================================================

/**
 * Load a single memory module with its config and summary
 */
export async function loadModule(
  workspaceDir: string,
  config: ModuleConfig,
  options: LoadModulesOptions = {},
): Promise<MemoryModule> {
  const modulePath = path.join(workspaceDir, "memory", config.id);
  const summary = await loadModuleSummary(workspaceDir, config.id);
  const files = options.includeFiles ? await listModuleFiles(workspaceDir, config.id) : [];

  return {
    config,
    summary: summary ?? undefined,
    path: modulePath,
    files,
  };
}

/**
 * Load all memory modules from a workspace
 */
export async function loadModules(
  workspaceDir: string,
  options: LoadModulesOptions = {},
): Promise<MemoryModule[]> {
  // Load or create index
  let index = await loadModuleIndex(workspaceDir);

  // If no index and autoDiscover, scan for modules
  if (!index) {
    const discovered = await discoverModules(workspaceDir);
    if (discovered.length === 0) {
      return [];
    }

    // Create implicit configs for discovered modules
    index = {
      version: DEFAULT_INDEX_VERSION,
      modules: discovered.map((id) => ({
        id,
        name: id.charAt(0).toUpperCase() + id.slice(1),
        description: `Memory module: ${id}`,
        includeInPrompt: true,
        priority: 0,
      })),
      settings: { autoDiscover: true },
    };
  }

  // Filter modules
  let modules = index.modules;

  if (options.moduleIds) {
    const idSet = new Set(options.moduleIds);
    modules = modules.filter((m) => idSet.has(m.id));
  }

  if (options.promptOnly) {
    modules = modules.filter((m) => m.includeInPrompt !== false);
  }

  // Sort by priority (descending)
  modules = [...modules].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

  // Apply max limit
  if (options.promptOnly && index.settings?.maxPromptModules) {
    modules = modules.slice(0, index.settings.maxPromptModules);
  }

  // Load each module
  const loaded: MemoryModule[] = [];
  for (const config of modules) {
    loaded.push(await loadModule(workspaceDir, config, options));
  }

  return loaded;
}

// ============================================================================
// System Prompt Integration
// ============================================================================

/**
 * Build a system prompt section showing memory module summaries
 */
export function buildMemoryModulesPrompt(modules: MemoryModule[]): string {
  if (modules.length === 0) {
    return "";
  }

  const lines: string[] = [];
  lines.push("## Available Memory Modules");
  lines.push("");
  lines.push("The following memory modules contain knowledge and reflections you can access:");
  lines.push("");

  for (const mod of modules) {
    lines.push(`### ${mod.config.name}`);
    if (mod.config.description) {
      lines.push(`*${mod.config.description}*`);
    }
    lines.push("");

    if (mod.summary?.content) {
      // Include summary content (truncate if too long)
      const summaryContent =
        mod.summary.content.length > 500
          ? mod.summary.content.slice(0, 500) + "..."
          : mod.summary.content;
      lines.push(summaryContent);
      lines.push("");
    }

    if (mod.summary?.keyPoints && mod.summary.keyPoints.length > 0) {
      lines.push("**Key Points:**");
      for (const point of mod.summary.keyPoints.slice(0, 5)) {
        lines.push(`- ${point}`);
      }
      lines.push("");
    }

    if (mod.files.length > 0) {
      lines.push(`*${mod.files.length} file(s) available. Use \`memory_read\` tool to access.*`);
      lines.push("");
    }
  }

  lines.push(
    "Use `lazy_memory_search` to search conversation history, or `memory_read` to access a module's full content.",
  );
  lines.push("");

  return lines.join("\n");
}

/**
 * Build a compact summary for token-constrained contexts
 */
export function buildCompactModulesPrompt(modules: MemoryModule[]): string {
  if (modules.length === 0) {
    return "";
  }

  const lines: string[] = [];
  lines.push("**Memory Modules:**");

  for (const mod of modules) {
    const fileCount = mod.files.length > 0 ? ` (${mod.files.length} files)` : "";
    const summary = mod.summary?.content
      ? ` - ${mod.summary.content.slice(0, 100)}${mod.summary.content.length > 100 ? "..." : ""}`
      : "";
    lines.push(`- **${mod.config.name}**${fileCount}${summary}`);
  }

  return lines.join("\n");
}

// ============================================================================
// Validation
// ============================================================================

/**
 * Validation result for a module
 */
export interface ModuleValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate a module ID format
 */
export function validateModuleId(id: string): ModuleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!id || typeof id !== "string") {
    errors.push("Module ID must be a non-empty string");
    return { valid: false, errors, warnings };
  }

  if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(id)) {
    errors.push(
      "Module ID must be lowercase alphanumeric with hyphens, not starting/ending with hyphen",
    );
  }

  if (id.length > 50) {
    errors.push("Module ID must be 50 characters or less");
  }

  if (id.startsWith("_") || id.startsWith(".")) {
    errors.push("Module ID cannot start with _ or .");
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Validate a module configuration
 */
export function validateModuleConfig(config: ModuleConfig): ModuleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Validate ID
  const idResult = validateModuleId(config.id);
  errors.push(...idResult.errors);
  warnings.push(...idResult.warnings);

  // Check name
  if (!config.name || typeof config.name !== "string") {
    warnings.push("Module name should be provided");
  }

  // Check description
  if (!config.description) {
    warnings.push("Module description is recommended for better system prompt context");
  }

  // Check priority bounds
  if (config.priority !== undefined && (config.priority < -100 || config.priority > 100)) {
    warnings.push("Priority should be between -100 and 100");
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Validate an entire module index
 */
export function validateModuleIndex(index: ModuleIndex): ModuleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Check version
  if (index.version < 1) {
    errors.push("Index version must be at least 1");
  }

  // Check for duplicate IDs
  const seenIds = new Set<string>();
  for (const mod of index.modules) {
    if (seenIds.has(mod.id)) {
      errors.push(`Duplicate module ID: ${mod.id}`);
    }
    seenIds.add(mod.id);

    // Validate each module
    const modResult = validateModuleConfig(mod);
    errors.push(...modResult.errors.map((e) => `[${mod.id}] ${e}`));
    warnings.push(...modResult.warnings.map((w) => `[${mod.id}] ${w}`));
  }

  // Check settings
  if (index.settings?.maxPromptModules !== undefined) {
    if (index.settings.maxPromptModules < 1) {
      errors.push("maxPromptModules must be at least 1");
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

// ============================================================================
// Module Manager
// ============================================================================

/**
 * High-level manager for memory modules
 */
export class ModuleManager {
  constructor(private readonly workspaceDir: string) {}

  /**
   * Initialize the memory modules system with default configuration
   */
  async initialize(): Promise<ModuleIndex> {
    const existing = await loadModuleIndex(this.workspaceDir);
    if (existing) {
      return existing;
    }

    const defaultIndex = createDefaultIndex();
    await saveModuleIndex(this.workspaceDir, defaultIndex);

    // Create reflections directory
    const reflectionsDir = path.join(this.workspaceDir, "memory", "reflections");
    await fs.mkdir(reflectionsDir, { recursive: true });

    return defaultIndex;
  }

  /**
   * Get the current module index, or null if not initialized
   */
  async getIndex(): Promise<ModuleIndex | null> {
    return loadModuleIndex(this.workspaceDir);
  }

  /**
   * Get all modules
   */
  async getModules(options?: LoadModulesOptions): Promise<MemoryModule[]> {
    return loadModules(this.workspaceDir, options);
  }

  /**
   * Get modules for system prompt injection
   */
  async getPromptModules(): Promise<MemoryModule[]> {
    return loadModules(this.workspaceDir, { promptOnly: true, includeFiles: true });
  }

  /**
   * Get a specific module by ID
   */
  async getModule(moduleId: string): Promise<MemoryModule | null> {
    const modules = await loadModules(this.workspaceDir, {
      moduleIds: [moduleId],
      includeFiles: true,
    });
    return modules[0] ?? null;
  }

  /**
   * Register a new module
   */
  async registerModule(config: ModuleConfig): Promise<void> {
    // Validate first
    const validation = validateModuleConfig(config);
    if (!validation.valid) {
      throw new Error(`Invalid module config: ${validation.errors.join(", ")}`);
    }

    let index = await loadModuleIndex(this.workspaceDir);
    if (!index) {
      index = createDefaultIndex();
    }

    // Check for duplicates
    const existing = index.modules.find((m) => m.id === config.id);
    if (existing) {
      throw new Error(`Module ${config.id} already exists`);
    }

    index.modules.push(config);
    await saveModuleIndex(this.workspaceDir, index);

    // Create module directory
    const moduleDir = path.join(this.workspaceDir, "memory", config.id);
    await fs.mkdir(moduleDir, { recursive: true });
  }

  /**
   * Update a module's configuration
   */
  async updateModule(moduleId: string, updates: Partial<Omit<ModuleConfig, "id">>): Promise<void> {
    const index = await loadModuleIndex(this.workspaceDir);
    if (!index) {
      throw new Error("Module index not initialized");
    }

    const modIndex = index.modules.findIndex((m) => m.id === moduleId);
    if (modIndex === -1) {
      throw new Error(`Module ${moduleId} not found`);
    }

    index.modules[modIndex] = { ...index.modules[modIndex], ...updates };
    await saveModuleIndex(this.workspaceDir, index);
  }

  /**
   * Update or create a module's summary
   */
  async updateSummary(summary: ModuleSummary): Promise<void> {
    await saveModuleSummary(this.workspaceDir, summary);
  }

  /**
   * Get a module's summary
   */
  async getSummary(moduleId: string): Promise<ModuleSummary | null> {
    return loadModuleSummary(this.workspaceDir, moduleId);
  }

  /**
   * List all files in a module
   */
  async listFiles(moduleId: string): Promise<string[]> {
    return listModuleFiles(this.workspaceDir, moduleId);
  }

  /**
   * Read a file from a module
   */
  async readFile(moduleId: string, filename: string): Promise<string> {
    const filePath = path.join(this.workspaceDir, "memory", moduleId, filename);
    return fs.readFile(filePath, "utf-8");
  }

  /**
   * Build system prompt content from all prompt-enabled modules
   */
  async buildPrompt(compact = false): Promise<string> {
    const modules = await this.getPromptModules();
    return compact ? buildCompactModulesPrompt(modules) : buildMemoryModulesPrompt(modules);
  }

  /**
   * Discover modules not in index
   */
  async discoverUnregistered(): Promise<string[]> {
    const discovered = await discoverModules(this.workspaceDir);
    const index = await loadModuleIndex(this.workspaceDir);
    const registered = new Set(index?.modules.map((m) => m.id) ?? []);

    return discovered.filter((id) => !registered.has(id));
  }

  /**
   * Validate the current module setup
   */
  async validate(): Promise<ModuleValidationResult> {
    const index = await loadModuleIndex(this.workspaceDir);
    if (!index) {
      return { valid: true, errors: [], warnings: ["No module index found"] };
    }

    const indexValidation = validateModuleIndex(index);
    const warnings = [...indexValidation.warnings];

    // Check for orphaned directories
    const discovered = await discoverModules(this.workspaceDir);
    const registered = new Set(index.modules.map((m) => m.id));
    for (const dir of discovered) {
      if (!registered.has(dir)) {
        warnings.push(`Unregistered module directory found: ${dir}`);
      }
    }

    // Check for missing directories
    for (const mod of index.modules) {
      const exists = discovered.includes(mod.id);
      if (!exists) {
        warnings.push(`Module ${mod.id} registered but directory not found`);
      }
    }

    return {
      valid: indexValidation.valid,
      errors: indexValidation.errors,
      warnings,
    };
  }
}
